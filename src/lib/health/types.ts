export type SleepNight = {
  endDate: string // yyyy-MM-dd the user woke up, in UTC
  startTime: string // bedtime, ISO
  endTime: string // wake time, ISO
  minutesAsleep: number
  minutesAwake: number
  minutesToFallAsleep: number
  // Bedtime to wake time; efficiency is minutesAsleep / minutesInSleepPeriod.
  minutesInSleepPeriod: number
  // Minutes per stage. Classic (non-staged) nights have no DEEP/REM/LIGHT.
  stages: Partial<Record<string, number>>
}

// Sleep and vitals. These define "connected".
export const GOOGLE_HEALTH_CORE_SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
] as const

// Calories burned for the food page. Added later, so accounts connected before it lack it until
// they reconnect; the food page asks for that instead of treating them as disconnected.
export const GOOGLE_HEALTH_ACTIVITY_SCOPE =
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly'

// Requested only from the Sleep and Food pages, never at login: login asks for name and email.
export const GOOGLE_HEALTH_SCOPES = [...GOOGLE_HEALTH_CORE_SCOPES, GOOGLE_HEALTH_ACTIVITY_SCOPE]

// Where the vitals came from. Sample data is a labeled demo fallback, never mixed with real data.
export type HealthSource = 'google_health' | 'sample'
