// Decides whether a day was a sick day from wearable vitals. Pure, so the cron, the manual check
// and the tests share one rule.
//
// Rule: both signals must be elevated against the user's own baseline, which keeps one noisy
// night (a late meal, a warm room) from excusing a workout:
//   - resting heart rate at least RESTING_HR_RISE_BPM above the median of the previous 14 days
//   - nightly skin temperature at least SKIN_TEMP_RISE_CELSIUS above the device's 30-day baseline
// These are screening thresholds for a workout habit app, not a diagnosis.

export const RESTING_HR_RISE_BPM = 5
export const SKIN_TEMP_RISE_CELSIUS = 0.8
export const BASELINE_DAYS = 14
// Fewer days than this and the baseline isn't meaningful yet.
export const MIN_BASELINE_DAYS = 7

export type DailyVitals = {
  date: string // yyyy-MM-dd in the user's timezone
  restingHeartRateBpm: number | null
  // Nightly skin temperature minus the device's baseline, from daily-sleep-temperature-derivations.
  skinTemperatureDeltaCelsius: number | null
  // Overnight extras for the sleep page; the sick-day rule doesn't use them.
  hrvMilliseconds?: number | null
  spo2Percent?: number | null
  breathsPerMinute?: number | null
}

export type IllnessAssessment = {
  date: string
  status: 'sick' | 'healthy' | 'no-data'
  restingHeartRateBpm: number | null
  restingHeartRateBaselineBpm: number | null
  skinTemperatureDeltaCelsius: number | null
  // Human-readable reasons shown on the calendar, e.g. "Resting heart rate +7 bpm".
  signals: string[]
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

function signed(value: number, digits: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`
}

// `history` may contain any days; only the BASELINE_DAYS before `date` form the baseline.
export function assessIllness(date: string, history: DailyVitals[]): IllnessAssessment {
  const today = history.find((entry) => entry.date === date)
  const baselineValues = history
    .filter((entry) => entry.date < date && entry.restingHeartRateBpm !== null)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, BASELINE_DAYS)
    .map((entry) => entry.restingHeartRateBpm as number)
  const baseline = baselineValues.length >= MIN_BASELINE_DAYS ? median(baselineValues) : null

  const restingHeartRateBpm = today?.restingHeartRateBpm ?? null
  const skinTemperatureDeltaCelsius = today?.skinTemperatureDeltaCelsius ?? null
  const base = {
    date,
    restingHeartRateBpm,
    restingHeartRateBaselineBpm: baseline,
    skinTemperatureDeltaCelsius,
  }

  if (restingHeartRateBpm === null || baseline === null || skinTemperatureDeltaCelsius === null) {
    return { ...base, status: 'no-data', signals: [] }
  }

  const heartRateRise = restingHeartRateBpm - baseline
  const signals: string[] = []
  if (heartRateRise >= RESTING_HR_RISE_BPM) {
    signals.push(`Resting heart rate ${signed(heartRateRise, 0)} bpm above your baseline`)
  }
  if (skinTemperatureDeltaCelsius >= SKIN_TEMP_RISE_CELSIUS) {
    signals.push(`Skin temperature ${signed(skinTemperatureDeltaCelsius, 1)} °C above your baseline`)
  }
  return { ...base, status: signals.length === 2 ? 'sick' : 'healthy', signals }
}
