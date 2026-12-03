import { describe, expect, it } from 'vitest'
import { baselineOf, readingOf, recoveryOf } from './recovery'
import type { DailyVitals } from './illness'

function history(today: Partial<DailyVitals>): DailyVitals[] {
  const days: DailyVitals[] = Array.from({ length: 14 }, (_, index) => ({
    date: `2026-12-${String(index + 1).padStart(2, '0')}`,
    restingHeartRateBpm: 60,
    skinTemperatureDeltaCelsius: 0,
    hrvMilliseconds: 50,
    spo2Percent: 96,
    breathsPerMinute: 14,
  }))
  days.push({
    date: '2026-12-15',
    restingHeartRateBpm: null,
    skinTemperatureDeltaCelsius: null,
    ...today,
  })
  return days
}

describe('recovery', () => {
  it('is good when HRV holds and resting heart rate stays near baseline', () => {
    expect(recoveryOf(history({ hrvMilliseconds: 52, restingHeartRateBpm: 61 }), '2026-12-15')).toBe(
      'good',
    )
  })

  it('is low when HRV drops more than 15% below baseline', () => {
    expect(recoveryOf(history({ hrvMilliseconds: 40, restingHeartRateBpm: 60 }), '2026-12-15')).toBe(
      'low',
    )
  })

  it('is low when resting heart rate is 5+ bpm above baseline', () => {
    expect(recoveryOf(history({ hrvMilliseconds: 50, restingHeartRateBpm: 66 }), '2026-12-15')).toBe(
      'low',
    )
  })

  it('is fair in between, and unknown without data', () => {
    expect(recoveryOf(history({ hrvMilliseconds: 45, restingHeartRateBpm: 63 }), '2026-12-15')).toBe(
      'fair',
    )
    expect(recoveryOf(history({}), '2026-12-15')).toBe('unknown')
  })

  it('builds baselines only from days before the date, and needs 5 of them', () => {
    expect(baselineOf(history({}), '2026-12-15', 'spo2Percent')).toBe(96)
    expect(baselineOf(history({}).slice(0, 3), '2026-12-04', 'spo2Percent')).toBeNull()
    expect(readingOf(history({ breathsPerMinute: 16 }), '2026-12-15', 'breathsPerMinute')).toEqual({
      value: 16,
      baseline: 14,
    })
  })
})
