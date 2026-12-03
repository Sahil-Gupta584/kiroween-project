import { and, eq } from 'drizzle-orm'
import { account, db } from '#/db.server'
import { auth } from '#/lib/auth.server'
import type { DailyVitals } from './illness'
import { GOOGLE_HEALTH_SCOPES } from './types'
import type { SleepNight } from './types'

// Server-only client for the Google Health API (the successor to the Fitbit Web API).
// Reference: https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints

const API = 'https://health.googleapis.com/v4/users/me'

export class GoogleHealthError extends Error {
  constructor(
    message: string,
    readonly reason: 'not-connected' | 'account-not-linked' | 'api-error',
  ) {
    super(message)
  }
}

async function googleAccount(userId: string) {
  return db.query.account.findFirst({
    where: and(eq(account.userId, userId), eq(account.providerId, 'google')),
  })
}

export async function isGoogleHealthConnected(userId: string): Promise<boolean> {
  const row = await googleAccount(userId)
  const granted = new Set((row?.scope ?? '').split(/[\s,]+/))
  return GOOGLE_HEALTH_SCOPES.every((scope) => granted.has(scope))
}

// Refreshes the token when needed. Called without a session (from the cron), which Better Auth
// allows for trusted server-side calls that name the user.
async function accessToken(userId: string): Promise<string> {
  const row = await googleAccount(userId)
  if (!row || !(await isGoogleHealthConnected(userId))) {
    throw new GoogleHealthError('Google Health is not connected.', 'not-connected')
  }
  const token = await auth.api.getAccessToken({ body: { accountId: row.id, userId } })
  if (!token?.accessToken) {
    throw new GoogleHealthError('Google did not return an access token.', 'not-connected')
  }
  return token.accessToken
}

type ApiDate = { year: number; month: number; day: number }

type DataPoint = {
  dailyRestingHeartRate?: { date: ApiDate; beatsPerMinute: string }
  dailySleepTemperatureDerivations?: {
    date: ApiDate
    nightlyTemperatureCelsius: number
    baselineTemperatureCelsius?: number
  }
  sleep?: {
    interval: { startTime: string; endTime: string }
    metadata?: { mainSleep?: boolean }
    summary?: {
      minutesAsleep?: string
      minutesAwake?: string
      minutesToFallAsleep?: string
      minutesInSleepPeriod?: string
      stagesSummary?: Array<{ type: string; minutes: string }>
    }
  }
}

function isoDate(date: ApiDate): string {
  return `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`
}

// Filter strings name the data type with underscores (daily_resting_heart_rate); the URL path
// uses hyphens (daily-resting-heart-rate). Anything else is a 400.
// See https://developers.google.com/health/filters
async function listDataPoints(
  userId: string,
  dataType: string,
  filter: string,
  pageSize: number,
  method: 'list' | 'reconcile' = 'list',
): Promise<DataPoint[]> {
  const url = new URL(
    `${API}/dataTypes/${dataType}/dataPoints${method === 'reconcile' ? ':reconcile' : ''}`,
  )
  url.searchParams.set('filter', filter)
  url.searchParams.set('pageSize', String(pageSize))
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${await accessToken(userId)}`, Accept: 'application/json' },
  })
  if (response.ok) {
    const body = (await response.json()) as { dataPoints?: DataPoint[] }
    return body.dataPoints ?? []
  }
  const text = await response.text()
  if (response.status === 400 && text.includes('ACCOUNT_NOT_LINKED')) {
    throw new GoogleHealthError(
      'Your Google account is not linked to Google Health yet. Sign in to the Google Health ' +
        'mobile app with this Google account once, then try again.',
      'account-not-linked',
    )
  }
  throw new GoogleHealthError(
    `Google Health ${dataType} request failed (${response.status}): ${text.slice(0, 300)}`,
    'api-error',
  )
}

// Daily vitals for [fromDate, toDate), both yyyy-MM-dd in the user's timezone.
export async function fetchDailyVitals(
  userId: string,
  fromDate: string,
  toDate: string,
): Promise<DailyVitals[]> {
  const [restingHeartRate, temperature] = await Promise.all([
    listDataPoints(
      userId,
      'daily-resting-heart-rate',
      `daily_resting_heart_rate.date >= "${fromDate}" AND daily_resting_heart_rate.date < "${toDate}"`,
      100,
    ),
    listDataPoints(
      userId,
      'daily-sleep-temperature-derivations',
      `daily_sleep_temperature_derivations.date >= "${fromDate}" AND daily_sleep_temperature_derivations.date < "${toDate}"`,
      100,
    ),
  ])

  const byDate = new Map<string, DailyVitals>()
  const entry = (date: string) => {
    let vitals = byDate.get(date)
    if (!vitals) {
      vitals = { date, restingHeartRateBpm: null, skinTemperatureDeltaCelsius: null }
      byDate.set(date, vitals)
    }
    return vitals
  }
  for (const point of restingHeartRate) {
    const value = point.dailyRestingHeartRate
    if (value) entry(isoDate(value.date)).restingHeartRateBpm = Number(value.beatsPerMinute)
  }
  for (const point of temperature) {
    const value = point.dailySleepTemperatureDerivations
    if (value && value.baselineTemperatureCelsius !== undefined) {
      entry(isoDate(value.date)).skinTemperatureDeltaCelsius =
        value.nightlyTemperatureCelsius - value.baselineTemperatureCelsius
    }
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
}

export async function fetchSleepNights(userId: string, sinceUtc: Date): Promise<SleepNight[]> {
  // reconcile, not list: list returns overlapping nights from every source (watch, Health
  // Connect), and only reconcile marks each day's main sleep. 25 is the maximum page size.
  const points = await listDataPoints(
    userId,
    'sleep',
    `sleep.interval.end_time >= "${sinceUtc.toISOString()}"`,
    25,
    'reconcile',
  )
  return points
    .map((point) => point.sleep)
    .filter((sleep): sleep is NonNullable<DataPoint['sleep']> => Boolean(sleep))
    .filter((sleep) => sleep.metadata?.mainSleep !== false)
    .map((sleep) => ({
      endDate: sleep.interval.endTime.slice(0, 10),
      startTime: sleep.interval.startTime,
      endTime: sleep.interval.endTime,
      minutesAsleep: Number(sleep.summary?.minutesAsleep ?? 0),
      minutesAwake: Number(sleep.summary?.minutesAwake ?? 0),
      minutesToFallAsleep: Number(sleep.summary?.minutesToFallAsleep ?? 0),
      minutesInSleepPeriod: Number(
        sleep.summary?.minutesInSleepPeriod ??
          Math.round(
            (Date.parse(sleep.interval.endTime) - Date.parse(sleep.interval.startTime)) / 60_000,
          ),
      ),
      stages: Object.fromEntries(
        (sleep.summary?.stagesSummary ?? []).map((stage) => [stage.type, Number(stage.minutes)]),
      ),
    }))
}
