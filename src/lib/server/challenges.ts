import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { isValidTimeZone } from '#/lib/challenge'
import type { DayStatus, ExerciseType, RoutineExercise } from '#/lib/challenge'
import * as server from './challenges.server'

export const routineExerciseSchema = z.object({
  exerciseType: z.enum(['squat', 'push_up', 'jumping_jack', 'custom_gesture', 'leg_raise']),
  customGesture: z.enum(['pinch', 'fist', 'open_hand']).nullable().optional(),
  targetSets: z.number().int().min(1).max(50),
  targetReps: z.number().int().min(1).max(500),
})

// Base58 Solana address: 32 bytes encode to 32–44 characters.
const walletAddressSchema = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Connect a valid Solana wallet.')

const createChallengeSchema = z.object({
  exercises: z.array(routineExerciseSchema).min(1),
  dailyStakeSol: z.number().min(0.01).max(1_000),
  totalDays: z.number().int().min(1).max(365),
  startDayOffset: z.union([z.literal(0), z.literal(1)]),
  timezone: z.string().min(1).max(64).refine(isValidTimeZone, 'Choose a valid IANA timezone.'),
  walletAddress: walletAddressSchema,
})

export type CreateChallengeInput = z.infer<typeof createChallengeSchema>

export type EscrowView = {
  cluster: string
  escrowAddress: string
  depositSignature: string | null
  totalLamports: number
  claimedLamports: number
  claimableLamports: number
  forfeitedLamports: number
  heldLamports: number
  claimableDays: number
  closable: boolean
}

export type DashboardView = {
  challenge: {
    id: string
    exerciseType: ExerciseType
    customGesture: 'pinch' | 'fist' | 'open_hand' | null
    targetReps: number
    targetSets: number
    dailyStakeLamports: number
    totalDays: number
    totalStakeLamports: number
    status: string
    timezone: string | null
    activatedAt: string | null
    startDayOffset: number | null
    walletAddress: string | null
    routine: RoutineExercise[]
  } | null
  escrow: EscrowView | null
  days: Array<{
    dayNumber: number
    localDate: string
    status: DayStatus
    windowStartUtc: string
    windowEndUtc: string
    completedAt: string | null
  }>
  // Lamports, derived from day statuses. On-chain amounts live in `escrow`.
  totals: {
    totalCommitment: number
    dailyStake: number
    totalDays: number
    completedDays: number
    forfeitedDays: number
    remainingDays: number
    wonBackBalance: number
    forfeitedBalance: number
    remainingAmount: number
  }
}

export const createChallenge = createServerFn({ method: 'POST' })
  .validator((data: CreateChallengeInput) => createChallengeSchema.parse(data))
  .handler(async ({ data }) => server.createChallengeImpl(data))

// Rebuilds the deposit transaction for a saved challenge (expired blockhash or a closed tab).
export const prepareDeposit = createServerFn({ method: 'POST' })
  .validator((data: { walletAddress: string }) =>
    z.object({ walletAddress: walletAddressSchema }).parse(data),
  )
  .handler(async ({ data }) => server.prepareDepositImpl(data.walletAddress))

export const submitDeposit = createServerFn({ method: 'POST' })
  .validator((data: { challengeId: string; signedTransaction: string }) =>
    z
      .object({ challengeId: z.string().uuid(), signedTransaction: z.string().min(1).max(4_000) })
      .parse(data),
  )
  .handler(async ({ data }) => server.submitDepositImpl(data))

export const prepareEscrowAction = createServerFn({ method: 'POST' })
  .validator((data: { kind: 'claim' | 'close' }) =>
    z.object({ kind: z.enum(['claim', 'close']) }).parse(data),
  )
  .handler(async ({ data }) => server.prepareEscrowActionImpl(data.kind))

export const confirmEscrowAction = createServerFn({ method: 'POST' })
  .validator((data: { signature: string }) =>
    z.object({ signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/) }).parse(data),
  )
  .handler(async ({ data }) => server.confirmEscrowActionImpl(data.signature))

export const getDashboard = createServerFn({ method: 'GET' }).handler(async () =>
  server.getDashboardImpl(),
)

const startWorkoutSchema = z.object({
  dayNumber: z.number().int().min(1),
})

export const startWorkout = createServerFn({ method: 'POST' })
  .validator((data: { dayNumber: number }) => startWorkoutSchema.parse(data))
  .handler(async ({ data }) => server.startWorkoutImpl(data))

const completeDaySchema = z.object({
  dayNumber: z.number().int().min(1),
  setsCompleted: z.number().int().min(1),
  totalReps: z.number().int().min(1),
  confidence: z.number().min(0).max(1),
  sessionToken: z.string().min(1),
})

export const completeDay = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      dayNumber: number
      setsCompleted: number
      totalReps: number
      confidence: number
      sessionToken: string
    }) => completeDaySchema.parse(data),
  )
  .handler(async ({ data }) => server.completeDayImpl(data))

const updateRoutineSchema = z.object({
  routine: z.array(routineExerciseSchema).min(1),
})

export const updateRoutine = createServerFn({ method: 'POST' })
  .validator((data: { routine: RoutineExercise[] }) => updateRoutineSchema.parse(data))
  .handler(async ({ data }) => server.updateRoutineImpl(data.routine))
