import { and, asc, count, eq, gte } from 'drizzle-orm'
import { db, meal, mealEstimate } from '#/db.server'
import { ensureSession } from '#/lib/auth.functions'
import { resolveGeminiKey } from '#/lib/ai/gemini-key.server'
import { MealEstimateError, estimateMealWithGemini } from '#/lib/food/gemini.server'
import type { MealEstimateInput } from '#/lib/food/gemini.server'
import { mealTotals } from '#/lib/food/meal'
import type { MealItem, MealType } from '#/lib/food/meal'
import {
  GoogleHealthError,
  fetchCaloriesBurned,
  hasActivityAccess,
} from '#/lib/health/google-health.server'
import { healthSourceFor, localDateIn } from '#/lib/health/health-check.server'
import { sampleCaloriesBurned } from '#/lib/health/sample-data'
import type { FoodPageView } from './food'

const DAYS_SHOWN = 7
// Each estimate is a paid AI call; this caps one account's spend per day.
export const MAX_ESTIMATES_PER_DAY = 30

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export async function getFoodPageImpl(timezone: string): Promise<FoodPageView> {
  const session = await ensureSession()
  const userId = session.user.id
  const today = localDateIn(timezone, new Date())
  const firstDay = addDays(today, -(DAYS_SHOWN - 1))
  const dates = Array.from({ length: DAYS_SHOWN }, (_, index) => addDays(firstDay, index))

  const rows = await db
    .select()
    .from(meal)
    .where(and(eq(meal.userId, userId), gte(meal.localDate, firstDay)))
    .orderBy(asc(meal.eatenAt))

  const eatenByDate = new Map<string, number>()
  for (const row of rows) {
    eatenByDate.set(row.localDate, (eatenByDate.get(row.localDate) ?? 0) + mealTotals(row.items).kcal)
  }

  let burned = new Map<string, number>()
  let burnedStatus: FoodPageView['burnedStatus'] = 'not-connected'
  let burnedError: string | null = null
  const source = await healthSourceFor(userId)
  if (source === 'sample') {
    burned = sampleCaloriesBurned(dates)
    burnedStatus = 'sample'
  } else if (source === 'google_health') {
    if (!(await hasActivityAccess(userId))) {
      burnedStatus = 'needs-activity-permission'
    } else {
      try {
        burned = await fetchCaloriesBurned(userId, firstDay, addDays(today, 1))
        burnedStatus = 'google_health'
      } catch (error) {
        console.error('[food] loading calories burned failed:', error)
        burnedStatus = 'error'
        burnedError =
          error instanceof GoogleHealthError
            ? error.message
            : `Calories burned could not be loaded: ${(error as Error).message}`
      }
    }
  }

  return {
    today,
    meals: rows
      .filter((row) => row.localDate === today)
      .map((row) => ({
        id: row.id,
        mealType: row.mealType,
        source: row.source,
        items: row.items,
        eatenAt: row.eatenAt.toISOString(),
      })),
    days: dates.map((date) => ({
      date,
      eatenKcal: eatenByDate.get(date) ?? 0,
      burnedKcal: burned.get(date) ?? null,
    })),
    burnedStatus,
    burnedError,
    aiKeySource: (await resolveGeminiKey(userId))?.source ?? null,
  }
}

export async function estimateMealImpl(input: MealEstimateInput) {
  const session = await ensureSession()
  const userId = session.user.id
  const key = await resolveGeminiKey(userId)
  if (!key) {
    throw new Error('Add your Google AI Studio key first: open Settings, or use the form on this tab.')
  }

  // The daily cap protects the operator's shared key; a user's own key is their own quota.
  if (key.source === 'server') {
    const [{ used }] = await db
      .select({ used: count() })
      .from(mealEstimate)
      .where(
        and(
          eq(mealEstimate.userId, userId),
          gte(mealEstimate.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        ),
      )
    if (used >= MAX_ESTIMATES_PER_DAY) {
      throw new Error(
        `You've used all ${MAX_ESTIMATES_PER_DAY} shared AI estimates for the last 24 hours. Add your own key in Settings, or enter calories directly.`,
      )
    }
  }
  // Counted before the call: a failed estimate still cost an API request.
  await db.insert(mealEstimate).values({ userId, kind: input.kind })

  try {
    return { items: await estimateMealWithGemini(input, key.apiKey) }
  } catch (error) {
    if (error instanceof MealEstimateError) throw new Error(error.message)
    console.error('[food] meal estimate failed:', error)
    throw new Error('The AI estimate failed. Try again or enter calories directly.')
  }
}

export async function saveMealImpl(data: {
  mealType: MealType
  source: 'photo' | 'text' | 'manual'
  items: MealItem[]
  timezone: string
}) {
  const session = await ensureSession()
  const now = new Date()
  const [row] = await db
    .insert(meal)
    .values({
      userId: session.user.id,
      localDate: localDateIn(data.timezone, now),
      mealType: data.mealType,
      source: data.source,
      items: data.items,
      eatenAt: now,
    })
    .returning({ id: meal.id })
  return { id: row.id }
}

export async function deleteMealImpl(mealId: string) {
  const session = await ensureSession()
  const deleted = await db
    .delete(meal)
    .where(and(eq(meal.id, mealId), eq(meal.userId, session.user.id)))
    .returning({ id: meal.id })
  if (deleted.length === 0) throw new Error('That meal was not found.')
  return { ok: true as const }
}
