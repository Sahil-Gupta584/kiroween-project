import { and, desc, eq } from 'drizzle-orm'
import { challenge, db } from '#/db.server'
import { ensureSession } from '#/lib/auth.functions'
import {
  fetchSleepNights,
  GoogleHealthError,
  isGoogleHealthConnected,
} from '#/lib/health/google-health.server'
import {
  checkChallengeHealth,
  healthSourceFor,
  loadVitals,
  localDateIn,
} from '#/lib/health/health-check.server'
import { BASELINE_DAYS, assessIllness } from '#/lib/health/illness'
import { sampleSleepNights } from '#/lib/health/sample-data'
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
  const live = await activeChallengeOf(userId)
  const timezone = live?.timezone ?? 'UTC'
  const today = localDateIn(timezone, new Date())

  if (!source) {
    return { connected, source: null, nights: [], days: [], error: null }
  }

  try {
    const sampleSickDate = live?.day1LocalDate ?? today
    const from = addDays(today, -(NIGHTS_SHOWN + BASELINE_DAYS))
    const [vitals, nights] = await Promise.all([
      loadVitals(userId, source, from, addDays(today, 1), sampleSickDate),
      source === 'google_health'
        ? fetchSleepNights(userId, new Date(`${addDays(today, -NIGHTS_SHOWN)}T00:00:00Z`))
        : Promise.resolve(sampleSleepNights(today, NIGHTS_SHOWN, sampleSickDate)),
    ])
    const days = Array.from({ length: NIGHTS_SHOWN }, (_, index) =>
      assessIllness(addDays(today, -index), vitals),
    )
    return { connected, source, nights, days, error: null }
  } catch (error) {
    console.error('[sleep] loading health data failed:', error)
    const message =
      error instanceof GoogleHealthError
        ? error.message
        : `Health data could not be loaded: ${(error as Error).message}`
    return { connected, source, nights: [], days: [], error: message }
  }
}

export async function checkHealthNowImpl() {
  const session = await ensureSession()
  const live = await activeChallengeOf(session.user.id)
  if (!live) throw new Error('You have no active challenge to check.')
  try {
    const { results } = await checkChallengeHealth(live.id)
    return {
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
