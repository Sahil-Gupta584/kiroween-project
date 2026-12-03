import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { challenge, day, db } from '#/db.server'
import { env } from '#/lib/env'
import { maxExcusedDays, summarizeEscrow } from '#/lib/escrow/codec'
import { excuseDayOnChain, readChallengeAccount } from '#/lib/escrow/escrow.server'
import { fetchDailyVitals, isGoogleHealthConnected } from './google-health.server'
import { BASELINE_DAYS, assessIllness } from './illness'
import type { IllnessAssessment } from './illness'
import { sampleDailyVitals } from './sample-data'
import type { HealthSource } from './types'

// Looks at wearable vitals for a challenge's unchecked days and excuses sick ones on-chain.
// Run by the daily cron (/api/cron/health-check) and by "Check now" on /dashboard/sleep.

// Vitals for a day can sync late (the watch syncs when the phone is nearby). After this long
// past the deadline a day with no data is marked checked, so the missed-day sweep can proceed.
export const HEALTH_DATA_WAIT_MS = 48 * 60 * 60 * 1000

type DayRow = typeof day.$inferSelect

// HEALTH_SAMPLE_DATA wins over a connected account: a demo account can have Google Health
// connected but no watch, and would otherwise show empty nights.
export async function healthSourceFor(userId: string): Promise<HealthSource | null> {
  if (env.HEALTH_SAMPLE_DATA) return 'sample'
  return (await isGoogleHealthConnected(userId)) ? 'google_health' : null
}

export function localDateIn(timezone: string, at: Date): string {
  // en-CA formats as yyyy-MM-dd.
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(at)
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

// `sampleSickDate` only applies to sample data: the challenge's Day 1, so a demo challenge
// shows exactly one sick day instead of a new one every day.
export async function loadVitals(
  userId: string,
  source: HealthSource,
  fromDate: string,
  toDate: string,
  sampleSickDate: string,
) {
  return source === 'google_health'
    ? fetchDailyVitals(userId, fromDate, toDate)
    : sampleDailyVitals(fromDate, toDate, sampleSickDate)
}

export type DayHealthResult = {
  dayNumber: number
  localDate: string
  assessment: IllnessAssessment
  outcome: 'excused' | 'healthy' | 'no-data' | 'waiting' | 'no-sick-days-left' | 'already-settled'
}

export async function checkChallengeHealth(challengeId: string, now = new Date()) {
  const row = await db.query.challenge.findFirst({
    where: and(eq(challenge.id, challengeId), eq(challenge.status, 'active')),
    with: { days: { orderBy: asc(day.dayNumber) } },
  })
  if (!row?.escrowAddress || !row.timezone) return { source: null, results: [] }

  const source = await healthSourceFor(row.userId)
  if (!source) return { source: null, results: [] }

  const candidates = row.days.filter(
    (d) =>
      (d.status === 'locked' || d.status === 'pending') &&
      d.healthCheckedAt === null &&
      d.windowStartUtc <= now,
  )
  if (candidates.length === 0) return { source, results: [] }

  const vitals = await loadVitals(
    row.userId,
    source,
    addDays(candidates[0].localDate, -(BASELINE_DAYS + 1)),
    addDays(candidates[candidates.length - 1].localDate, 1),
    row.day1LocalDate ?? candidates[0].localDate,
  )

  const results: DayHealthResult[] = []
  for (const candidate of candidates) {
    const assessment = assessIllness(candidate.localDate, vitals)
    const outcome = await settleDay(row.escrowAddress, row.totalDays, candidate, assessment, source, now)
    results.push({ dayNumber: candidate.dayNumber, localDate: candidate.localDate, assessment, outcome })
  }
  return { source, results }
}

async function settleDay(
  escrowAddress: string,
  totalDays: number,
  candidate: DayRow,
  assessment: IllnessAssessment,
  source: HealthSource,
  now: Date,
): Promise<DayHealthResult['outcome']> {
  const markChecked = () =>
    db
      .update(day)
      .set({ healthCheckedAt: now })
      .where(and(eq(day.id, candidate.id), isNull(day.healthCheckedAt)))

  if (assessment.status !== 'sick') {
    const ended = now >= candidate.windowEndUtc
    const gaveUp = now.getTime() >= candidate.windowEndUtc.getTime() + HEALTH_DATA_WAIT_MS
    // A healthy reading mid-day can still change once the day's data finishes syncing.
    if ((assessment.status === 'healthy' && ended) || gaveUp) {
      await markChecked()
      return assessment.status
    }
    return 'waiting'
  }

  const account = await readChallengeAccount(escrowAddress)
  if (!account) return 'already-settled'
  const index = candidate.dayNumber - 1
  if (account.completed[index] || account.forfeited[index]) {
    await markChecked()
    return 'already-settled'
  }
  if (!account.excused[index] && summarizeEscrow(account).excusedDays >= maxExcusedDays(totalDays)) {
    await markChecked()
    return 'no-sick-days-left'
  }

  // Chain first, like completeDay: a retry after a failed database write gets "already excused".
  await excuseDayOnChain(escrowAddress, candidate.dayNumber)
  await db
    .update(day)
    .set({
      status: 'excused',
      excusedAt: now,
      healthCheckedAt: now,
      excuseReason: {
        source,
        restingHeartRateBpm: assessment.restingHeartRateBpm,
        restingHeartRateBaselineBpm: assessment.restingHeartRateBaselineBpm,
        skinTemperatureDeltaCelsius: assessment.skinTemperatureDeltaCelsius,
        signals: assessment.signals,
      },
    })
    .where(and(eq(day.id, candidate.id), inArray(day.status, ['locked', 'pending'])))
  return 'excused'
}

// Every active, funded challenge whose user has a health source. Used by the cron.
export async function checkAllActiveChallenges(now = new Date()) {
  const rows = await db
    .select({ id: challenge.id, userId: challenge.userId })
    .from(challenge)
    .where(eq(challenge.status, 'active'))

  const summary = { checked: 0, excused: 0, failed: 0 }
  for (const row of rows) {
    try {
      const { results } = await checkChallengeHealth(row.id, now)
      summary.checked += 1
      summary.excused += results.filter((r) => r.outcome === 'excused').length
    } catch (error) {
      // One user's expired token or API error must not stop everyone else's check.
      summary.failed += 1
      console.error(`[health-check] challenge ${row.id} failed:`, error)
    }
  }
  return summary
}
