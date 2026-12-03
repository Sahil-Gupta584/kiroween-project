import type { SleepNight } from './types'

// Adults need 7–9 hours (AASM/SRS consensus); 8 hours is the chart's goal line.
export const SLEEP_GOAL_MINUTES = 8 * 60
export const SLEEP_MIN_HEALTHY_MINUTES = 7 * 60

export function sleepEfficiency(night: SleepNight): number | null {
  return night.minutesInSleepPeriod > 0 ? night.minutesAsleep / night.minutesInSleepPeriod : null
}

// Bedtimes straddle midnight (23:30 and 00:30 are an hour apart, not 23 hours), so clock times
// are measured from 18:00 before averaging.
const DAY_MINUTES = 24 * 60
const EVENING_OFFSET = 18 * 60

function minutesSinceEvening(at: Date): number {
  return (at.getHours() * 60 + at.getMinutes() - EVENING_OFFSET + DAY_MINUTES) % DAY_MINUTES
}

function clockFromEveningMinutes(minutes: number): { hours: number; minutes: number } {
  const total = (Math.round(minutes) + EVENING_OFFSET) % DAY_MINUTES
  return { hours: Math.floor(total / 60), minutes: total % 60 }
}

export type SleepAverages = {
  nights: number
  minutesAsleep: number
  efficiency: number | null
  bedtime: { hours: number; minutes: number }
  wakeTime: { hours: number; minutes: number }
  // Mean absolute difference from the average bedtime. Under 30 minutes counts as consistent.
  bedtimeSpreadMinutes: number
  nightsMeetingGoal: number
}

// Local clock times come from the runtime's timezone, so call this in the browser.
export function averageSleep(nights: SleepNight[]): SleepAverages | null {
  if (nights.length === 0) return null
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const bedtimes = nights.map((night) => minutesSinceEvening(new Date(night.startTime)))
  const wakeTimes = nights.map((night) => minutesSinceEvening(new Date(night.endTime)))
  const averageBedtime = mean(bedtimes)
  const efficiencies = nights
    .map(sleepEfficiency)
    .filter((value): value is number => value !== null)
  return {
    nights: nights.length,
    minutesAsleep: Math.round(mean(nights.map((night) => night.minutesAsleep))),
    efficiency: efficiencies.length > 0 ? mean(efficiencies) : null,
    bedtime: clockFromEveningMinutes(averageBedtime),
    wakeTime: clockFromEveningMinutes(mean(wakeTimes)),
    bedtimeSpreadMinutes: Math.round(mean(bedtimes.map((value) => Math.abs(value - averageBedtime)))),
    nightsMeetingGoal: nights.filter((night) => night.minutesAsleep >= SLEEP_MIN_HEALTHY_MINUTES)
      .length,
  }
}

// Minutes below 7 hours, summed over the nights. Nights over 7 hours don't pay debt back: one
// long night doesn't make up for a short week.
export function sleepDebtMinutes(nights: SleepNight[]): number {
  return nights.reduce(
    (debt, night) => debt + Math.max(0, SLEEP_MIN_HEALTHY_MINUTES - night.minutesAsleep),
    0,
  )
}

// Share of time asleep spent in a stage (0–1), or null when the night has no stage data.
export function stageShare(night: SleepNight, stage: 'DEEP' | 'REM'): number | null {
  const asleep = (night.stages.DEEP ?? 0) + (night.stages.REM ?? 0) + (night.stages.LIGHT ?? 0)
  return asleep > 0 ? (night.stages[stage] ?? 0) / asleep : null
}

export function formatDuration(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${String(Math.round(minutes % 60)).padStart(2, '0')}m`
}

export function formatClock(time: { hours: number; minutes: number }): string {
  const suffix = time.hours >= 12 ? 'PM' : 'AM'
  const hours = time.hours % 12 === 0 ? 12 : time.hours % 12
  return `${hours}:${String(time.minutes).padStart(2, '0')} ${suffix}`
}
