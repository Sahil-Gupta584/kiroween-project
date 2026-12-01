import { z } from 'zod'

// Onboarding choices survive a reload or a closed tab in localStorage. The server never reads
// this; createChallenge re-validates everything when the deposit is prepared.
// v3: whole USDC dollars. A v2 draft held SOL amounts like 0.1.
const SETUP_DRAFT_KEY = 'stakefit:setup-draft:v3'

export const exerciseItemSchema = z.object({
  enabled: z.boolean(),
  exerciseType: z.enum(['squat', 'push_up', 'jumping_jack', 'custom_gesture', 'leg_raise']),
  customGesture: z.enum(['pinch', 'fist', 'open_hand']).nullable().optional(),
  targetSets: z.number().int().min(1).max(20),
  targetReps: z.number().int().min(1).max(500),
})

const setupDraftSchema = z.object({
  totalDays: z.number().int().min(1).max(365),
  dailyStakeDollars: z.number().int().min(1).max(100),
  exercises: z.array(exerciseItemSchema),
  startDayOffset: z.enum(['0', '1']),
})

export type SetupDraft = z.infer<typeof setupDraftSchema>

export function readSetupDraft(): SetupDraft | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(SETUP_DRAFT_KEY)
  } catch (error) {
    console.error('[setup-draft] could not read draft:', error)
    return null
  }
  if (!raw) return null
  try {
    const parsed = setupDraftSchema.safeParse(JSON.parse(raw))
    if (parsed.success) return parsed.data
    console.error('[setup-draft] discarding invalid draft:', parsed.error.issues)
  } catch (error) {
    console.error('[setup-draft] discarding unreadable draft:', error)
  }
  clearSetupDraft()
  return null
}

export function saveSetupDraft(draft: SetupDraft): void {
  try {
    localStorage.setItem(SETUP_DRAFT_KEY, JSON.stringify(draft))
  } catch (error) {
    // Storage can be full or disabled (private mode). Onboarding still works in one sitting.
    console.error('[setup-draft] could not save draft:', error)
  }
}

export function clearSetupDraft(): void {
  try {
    localStorage.removeItem(SETUP_DRAFT_KEY)
  } catch (error) {
    console.error('[setup-draft] could not clear draft:', error)
  }
}
