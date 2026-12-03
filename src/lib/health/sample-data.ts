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
    })
  }
  return days
}

export function sampleSleepNights(endDate: string, nights: number, sickDate: string): SleepNight[] {
  return Array.from({ length: nights }, (_, index) => {
    const date = addDays(endDate, -index)
    const sick = date === sickDate
    const asleep = Math.round((sick ? 330 : 440) + wobble(date, 25))
    const end = new Date(`${date}T07:10:00Z`)
    const start = new Date(end.getTime() - (asleep + 35) * 60_000)
    return {
      endDate: date,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      minutesAsleep: asleep,
      minutesAwake: sick ? 70 : 35,
      stages: {
        DEEP: Math.round(asleep * (sick ? 0.1 : 0.17)),
        REM: Math.round(asleep * 0.22),
        LIGHT: Math.round(asleep * (sick ? 0.68 : 0.61)),
        AWAKE: sick ? 70 : 35,
      },
    }
  })
}
