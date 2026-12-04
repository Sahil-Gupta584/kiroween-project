import type { DailyVitals } from './illness'
import type { SleepNight } from './types'

// Demo data for accounts without a Fitbit or Pixel Watch, enabled only by
// HEALTH_SAMPLE_DATA=true and always labeled "Sample data" in the UI. Google Health doesn't let
// apps write heart rate or skin temperature, so this can't go through the real API.
//
// Fourteen ordinary days, then elevated vitals on `sickDate`, so the demo shows one sick day.

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

// Small, repeatable day-to-day variation so the chart doesn't look flat.
function wobble(date: string, spread: number): number {
  const seed = [...date].reduce((sum, char) => sum + char.charCodeAt(0) * 31, 7)
  return (((seed % 100) / 100) * 2 - 1) * spread
}

export function sampleDailyVitals(fromDate: string, toDate: string, sickDate: string): DailyVitals[] {
  const days: DailyVitals[] = []
  for (let date = fromDate; date < toDate; date = addDays(date, 1)) {
    const sick = date === sickDate
    days.push({
      date,
      restingHeartRateBpm: Math.round((sick ? 68 : 59) + wobble(date, 1.5)),
      skinTemperatureDeltaCelsius: Number(((sick ? 1.3 : 0.05) + wobble(date, 0.15)).toFixed(2)),
      hrvMilliseconds: Math.round((sick ? 31 : 46) + wobble(`${date}h`, 4)),
      spo2Percent: Number(((sick ? 94.6 : 96.4) + wobble(`${date}o`, 0.5)).toFixed(1)),
      breathsPerMinute: Number(((sick ? 16.8 : 14.2) + wobble(`${date}b`, 0.4)).toFixed(1)),
    })
  }
  return days
}

// Total calories burned per day (basal + active), about 2,000–2,300 kcal.
export function sampleCaloriesBurned(dates: string[]): Map<string, number> {
  return new Map(dates.map((date) => [date, Math.round(2_150 + wobble(`${date}k`, 160))]))
}

export function sampleSleepNights(endDate: string, nights: number, sickDate: string): SleepNight[] {
  return Array.from({ length: nights }, (_, index) => {
    const date = addDays(endDate, -index)
    const sick = date === sickDate
    const asleep = Math.round((sick ? 330 : 440) + wobble(date, 25))
    const awake = sick ? 70 : 35
    const toFallAsleep = sick ? 32 : Math.round(12 + wobble(date, 5))
    // Wake around 07:10 local-ish (UTC here; the demo only needs plausible, varied times).
    const end = new Date(new Date(`${date}T01:40:00Z`).getTime() + wobble(`${date}w`, 20) * 60_000)
    const period = asleep + awake + toFallAsleep
    const start = new Date(end.getTime() - period * 60_000)
    return {
      endDate: date,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      minutesAsleep: asleep,
      minutesAwake: awake,
      minutesToFallAsleep: toFallAsleep,
      minutesInSleepPeriod: period,
      stages: {
        DEEP: Math.round(asleep * ((sick ? 0.1 : 0.17) + wobble(`${date}d`, 0.025))),
        REM: Math.round(asleep * (0.22 + wobble(`${date}r`, 0.03))),
        LIGHT: Math.round(asleep * ((sick ? 0.68 : 0.61) - wobble(`${date}d`, 0.025))),
        AWAKE: sick ? 70 : 35,
      },
    }
  })
}
