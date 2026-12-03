import { describe, expect, it } from 'vitest'
import { assessIllness } from './illness'
import type { DailyVitals } from './illness'

// Fourteen normal days at 60 bpm before 2026-12-15.
function normalHistory(): DailyVitals[] {
  return Array.from({ length: 14 }, (_, index) => ({
    date: `2026-12-${String(index + 1).padStart(2, '0')}`,
    restingHeartRateBpm: 60,
    skinTemperatureDeltaCelsius: 0.1,
  }))
}

describe('assessIllness', () => {
  it('marks a day sick when resting heart rate and skin temperature are both elevated', () => {
    const history = [
      ...normalHistory(),
      { date: '2026-12-15', restingHeartRateBpm: 67, skinTemperatureDeltaCelsius: 1.2 },
    ]
    const result = assessIllness('2026-12-15', history)
    expect(result.status).toBe('sick')
    expect(result.restingHeartRateBaselineBpm).toBe(60)
    expect(result.signals).toHaveLength(2)
  })

  it('needs both signals: an elevated heart rate alone is not a sick day', () => {
    const history = [
      ...normalHistory(),
      { date: '2026-12-15', restingHeartRateBpm: 70, skinTemperatureDeltaCelsius: 0.2 },
    ]
    expect(assessIllness('2026-12-15', history).status).toBe('healthy')
  })

  it('needs both signals: a warm night alone is not a sick day', () => {
    const history = [
      ...normalHistory(),
      { date: '2026-12-15', restingHeartRateBpm: 61, skinTemperatureDeltaCelsius: 1.5 },
    ]
    expect(assessIllness('2026-12-15', history).status).toBe('healthy')
  })

  it('reports no data when the day or the baseline is missing', () => {
    expect(assessIllness('2026-12-15', normalHistory()).status).toBe('no-data')
    const shortHistory = [
      ...normalHistory().slice(0, 3),
      { date: '2026-12-15', restingHeartRateBpm: 80, skinTemperatureDeltaCelsius: 2 },
    ]
    expect(assessIllness('2026-12-15', shortHistory).status).toBe('no-data')
  })

  it('ignores days after the assessed date when building the baseline', () => {
    const history = [
      ...normalHistory(),
      { date: '2026-12-15', restingHeartRateBpm: 66, skinTemperatureDeltaCelsius: 1 },
      { date: '2026-12-16', restingHeartRateBpm: 90, skinTemperatureDeltaCelsius: 2 },
      { date: '2026-12-17', restingHeartRateBpm: 90, skinTemperatureDeltaCelsius: 2 },
    ]
    expect(assessIllness('2026-12-15', history).restingHeartRateBaselineBpm).toBe(60)
  })
})
