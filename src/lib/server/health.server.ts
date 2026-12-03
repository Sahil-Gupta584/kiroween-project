import { and, desc, eq } from 'drizzle-orm'
import { challenge, db } from '#/db.server'
import { ensureSession } from '#/lib/auth.functions'
import {
  fetchDailyVitals,
  fetchSleepNights,
  GoogleHealthError,
  isGoogleHealthConnected,
} from '#/lib/health/google-health.server'
import { checkChallengeHealth, healthSourceFor, localDateIn } from '#/lib/health/health-check.server'
import { sampleDailyVitals, sampleSleepNights } from '#/lib/health/sample-data'
import { RECOVERY_BASELINE_DAYS } from '#/lib/health/recovery'
import type { SleepPageView } from './health'

const NIGHTS_SHOWN = 7

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

async function activeChallengeOf(userId: string) {
  return db.query.challenge.findFirst({
    where: and(eq(challenge.userId, userId), eq(challenge.status, 'active')),
    orderBy: desc(challenge.createdAt),
  })
}

export async function getSleepPageImpl(): Promise<SleepPageView> {
  const session = await ensureSession()
  const userId = session.user.id
  const connected = await isGoogleHealthConnected(userId)
  const source = await healthSourceFor(userId)
  if (!source) {
    return { connected, source: null, nights: [], vitals: [], today: null, error: null }
  }

  const live = await activeChallengeOf(userId)
  const today = localDateIn(live?.timezone ?? 'UTC', new Date())
  const sampleSickDate = live?.day1LocalDate ?? today
  // Enough history for a 14-day baseline behind each of the nights shown.
  const vitalsFrom = addDays(today, -(NIGHTS_SHOWN + RECOVERY_BASELINE_DAYS))
  try {
    const [nights, vitals] =
      source === 'google_health'
        ? await Promise.all([
            fetchSleepNights(userId, new Date(`${addDays(today, -NIGHTS_SHOWN)}T00:00:00Z`)),
            fetchDailyVitals(userId, vitalsFrom, addDays(today, 1), { overnightExtras: true }),
          ])
        : [
            sampleSleepNights(today, NIGHTS_SHOWN, sampleSickDate),
            sampleDailyVitals(vitalsFrom, addDays(today, 1), sampleSickDate),
          ]
    return { connected, source, nights, vitals, today, error: null }
  } catch (error) {
    console.error('[sleep] loading sleep data failed:', error)
    const message =
      error instanceof GoogleHealthError
        ? error.message
        : `Sleep data could not be loaded: ${(error as Error).message}`
    return { connected, source, nights: [], vitals: [], today, error: message }
  }
}

export async function checkHealthNowImpl() {
  const session = await ensureSession()
  const live = await activeChallengeOf(session.user.id)
  if (!live) throw new Error('You have no active challenge to check.')
  try {
    const { source, results } = await checkChallengeHealth(live.id)
    return {
      source,
      excused: results.filter((r) => r.outcome === 'excused').map((r) => r.dayNumber),
      checked: results.length,
    }
  } catch (error) {
    console.error('[sleep] manual health check failed:', error)
    throw new Error(
      error instanceof GoogleHealthError
        ? error.message
        : `The health check failed: ${(error as Error).message}`,
    )
  }
}
