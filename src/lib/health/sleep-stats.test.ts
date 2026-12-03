import { describe, expect, it } from 'vitest'
import {
  averageSleep,
  formatClock,
  formatDuration,
  sleepDebtMinutes,
  sleepEfficiency,
  stageShare,
} from './sleep-stats'
import type { SleepNight } from './types'

// Local times, so the test holds in any timezone.
function night(bed: [number, number, number], wake: [number, number, number], asleep: number): SleepNight {
  const start = new Date(2026, 11, bed[0], bed[1], bed[2])
  const end = new Date(2026, 11, wake[0], wake[1], wake[2])
  const period = Math.round((end.getTime() - start.getTime()) / 60_000)
  return {
    endDate: '2026-12-01',
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    minutesAsleep: asleep,
    minutesAwake: period - asleep,
    minutesToFallAsleep: 10,
    minutesInSleepPeriod: period,
    stages: {},
  }
}

describe('sleep stats', () => {
  it('averages bedtimes across midnight instead of to midday', () => {
    const averages = averageSleep([
      night([1, 23, 30], [2, 7, 0], 420),
      night([3, 0, 30], [3, 8, 0], 420),
    ])
    expect(averages?.bedtime).toEqual({ hours: 0, minutes: 0 })
    expect(averages?.bedtimeSpreadMinutes).toBe(30)
  })

  it('counts nights with at least 7 hours asleep', () => {
    const averages = averageSleep([
      night([1, 23, 0], [2, 7, 0], 450),
      night([2, 23, 0], [3, 5, 0], 340),
    ])
    expect(averages?.nightsMeetingGoal).toBe(1)
    expect(averages?.minutesAsleep).toBe(395)
  })

  it('computes efficiency as time asleep over time in bed', () => {
    expect(sleepEfficiency(night([1, 23, 0], [2, 7, 0], 432))).toBeCloseTo(0.9)
  })

  it('formats durations and clock times', () => {
    expect(formatDuration(445)).toBe('7h 25m')
    expect(formatClock({ hours: 0, minutes: 5 })).toBe('12:05 AM')
    expect(formatClock({ hours: 23, minutes: 40 })).toBe('11:40 PM')
  })

  it('returns null for no nights', () => {
    expect(averageSleep([])).toBeNull()
  })

  it('sums sleep debt below 7 hours without paying it back with long nights', () => {
    expect(
      sleepDebtMinutes([
        night([1, 23, 0], [2, 7, 0], 360),
        night([2, 23, 0], [3, 8, 0], 540),
        night([3, 23, 0], [4, 6, 0], 400),
      ]),
    ).toBe(80)
  })

  it('computes stage shares of time asleep', () => {
    const withStages = { ...night([1, 23, 0], [2, 7, 0], 400), stages: { DEEP: 80, REM: 100, LIGHT: 220, AWAKE: 40 } }
    expect(stageShare(withStages, 'DEEP')).toBeCloseTo(0.2)
    expect(stageShare(withStages, 'REM')).toBeCloseTo(0.25)
    expect(stageShare(night([1, 23, 0], [2, 7, 0], 400), 'DEEP')).toBeNull()
  })
})
