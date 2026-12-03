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

// Requested only from /dashboard/sleep, never at login: login asks for name and email only.
export const GOOGLE_HEALTH_SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
] as const

// Where the vitals came from. Sample data is a labeled demo fallback, never mixed with real data.
export type HealthSource = 'google_health' | 'sample'
