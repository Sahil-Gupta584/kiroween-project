import type { DailyVitals } from './illness'

// Overnight vitals against the user's own baseline, for the sleep page. Informational only: it
// never changes a stake (sick days use the stricter rule in illness.ts).

export const RECOVERY_BASELINE_DAYS = 14
const MIN_BASELINE_DAYS = 5

export type VitalKey = 'restingHeartRateBpm' | 'hrvMilliseconds' | 'spo2Percent' | 'breathsPerMinute'

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

function valueOf(entry: DailyVitals | undefined, key: VitalKey): number | null {
  const value = entry?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

// Median of the RECOVERY_BASELINE_DAYS days before `date`, or null with too little history.
export function baselineOf(history: DailyVitals[], date: string, key: VitalKey): number | null {
  const values = history
    .filter((entry) => entry.date < date)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, RECOVERY_BASELINE_DAYS)
    .map((entry) => valueOf(entry, key))
    .filter((value): value is number => value !== null)
  return values.length >= MIN_BASELINE_DAYS ? median(values) : null
}

export type VitalReading = { value: number | null; baseline: number | null }

export function readingOf(history: DailyVitals[], date: string, key: VitalKey): VitalReading {
  return {
    value: valueOf(
      history.find((entry) => entry.date === date),
      key,
    ),
    baseline: baselineOf(history, date, key),
  }
}

export type Recovery = 'good' | 'fair' | 'low' | 'unknown'

// From HRV (higher is better) and resting heart rate (lower is better), the two signals Fitbit
// and most recovery scores lean on.
export function recoveryOf(history: DailyVitals[], date: string): Recovery {
  const hrv = readingOf(history, date, 'hrvMilliseconds')
  const restingHeartRate = readingOf(history, date, 'restingHeartRateBpm')
  if (
    hrv.value === null ||
    hrv.baseline === null ||
    restingHeartRate.value === null ||
    restingHeartRate.baseline === null
  ) {
    return 'unknown'
  }
  const hrvRatio = hrv.value / hrv.baseline
  const heartRateRise = restingHeartRate.value - restingHeartRate.baseline
  if (hrvRatio < 0.85 || heartRateRise >= 5) return 'low'
  if (hrvRatio >= 0.95 && heartRateRise <= 2) return 'good'
  return 'fair'
}
