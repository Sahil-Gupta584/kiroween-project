import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DEADLINE_GRACE_SECONDS, SECONDS_PER_DAY } from '#/lib/escrow/codec'
import { computeDayWindows, derivePendingStatus } from './windows'

// Zones that stress the calendar math: DST in both hemispheres, a 30-minute DST shift
// (Lord Howe), a +13:45 offset (Chatham), a half-hour offset without DST (Kolkata) and UTC.
const TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'America/Santiago',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Australia/Lord_Howe',
  'Pacific/Auckland',
  'Pacific/Chatham',
]

const HOUR_MS = 3_600_000

const input = fc.record({
  timezone: fc.constantFrom(...TIMEZONES),
  activatedAtUtc: fc.date({
    min: new Date('2024-01-01T00:00:00Z'),
    max: new Date('2032-12-31T00:00:00Z'),
    noInvalidDate: true,
  }),
  startDayOffset: fc.constantFrom(0 as const, 1 as const),
  totalDays: fc.integer({ min: 1, max: 120 }),
})

describe('day window properties', () => {
  it('produces back-to-back windows on consecutive local dates', () => {
    fc.assert(
      fc.property(input, (args) => {
        const windows = computeDayWindows(args)
        expect(windows).toHaveLength(args.totalDays)
        windows.forEach((w, i) => {
          expect(w.dayNumber).toBe(i + 1)
          expect(w.windowEndUtc.getTime()).toBeGreaterThan(w.windowStartUtc.getTime())
          if (i > 0) {
            expect(w.windowStartUtc.getTime()).toBe(windows[i - 1].windowEndUtc.getTime())
            const gapDays =
              (Date.parse(`${w.localDate}T00:00:00Z`) -
                Date.parse(`${windows[i - 1].localDate}T00:00:00Z`)) /
              (24 * HOUR_MS)
            expect(gapDays).toBe(1)
          }
        })
      }),
      { numRuns: 150 },
    )
  })

  it('keeps every full local day between 23 and 25 hours long', () => {
    fc.assert(
      fc.property(input, (args) => {
        const windows = computeDayWindows(args)
        windows.forEach((w, i) => {
          const isPartialToday = i === 0 && args.startDayOffset === 0
          const hours = (w.windowEndUtc.getTime() - w.windowStartUtc.getTime()) / HOUR_MS
          if (isPartialToday) expect(hours).toBeLessThanOrEqual(25)
          else {
            expect(hours).toBeGreaterThanOrEqual(23)
            expect(hours).toBeLessThanOrEqual(25)
          }
        })
      }),
      { numRuns: 150 },
    )
  })

  it('opens Day 1 at activation (today) or later (tomorrow), never before', () => {
    fc.assert(
      fc.property(input, (args) => {
        const [day1] = computeDayWindows(args)
        expect(derivePendingStatus(day1, args.activatedAtUtc)).toBe(
          args.startDayOffset === 0 ? 'pending' : 'locked',
        )
        expect(day1.windowEndUtc.getTime()).toBeGreaterThan(args.activatedAtUtc.getTime())
      }),
      { numRuns: 200 },
    )
  })

  // The escrow program only knows Day 1's deadline and adds whole days. This is the guarantee
  // its 2-hour grace rests on: the program's "too late" moment is never before the user's real
  // local midnight, so it can't forfeit a day that is still open.
  it('never lets the on-chain deadline plus grace end before the real local deadline', () => {
    fc.assert(
      fc.property(input, (args) => {
        const windows = computeDayWindows(args)
        const day1DeadlineSec = Math.floor(windows[0].windowEndUtc.getTime() / 1000)
        windows.forEach((w, i) => {
          const onChainLatestSec = day1DeadlineSec + i * SECONDS_PER_DAY + DEADLINE_GRACE_SECONDS
          const realDeadlineSec = Math.floor(w.windowEndUtc.getTime() / 1000)
          expect(onChainLatestSec).toBeGreaterThanOrEqual(realDeadlineSec)
        })
      }),
      { numRuns: 200 },
    )
  })
})
