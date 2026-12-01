import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { computeTotals, invariantHolds, totalCommitmentAmount } from './math'

const ledger = fc
  .record({
    dailyStakeAmount: fc.integer({ min: 1, max: 1_000_000_000_000 }),
    totalDays: fc.integer({ min: 1, max: 365 }),
  })
  .chain((plan) =>
    fc
      .integer({ min: 0, max: plan.totalDays })
      .chain((completed) =>
        fc
          .integer({ min: 0, max: plan.totalDays - completed })
          .map((forfeited) => ({ plan, completed, forfeited })),
      ),
  )

describe('ledger math properties', () => {
  it('always balances money and days for any reachable ledger', () => {
    fc.assert(
      fc.property(ledger, ({ plan, completed, forfeited }) => {
        const totals = computeTotals(
          { ...plan, totalCommitmentAmount: totalCommitmentAmount(plan) },
          { completed, forfeited },
        )
        expect(invariantHolds(totals)).toBe(true)
        expect(totals.wonBackBalance).toBe(completed * plan.dailyStakeAmount)
        expect(totals.forfeitedBalance).toBe(forfeited * plan.dailyStakeAmount)
      }),
      { numRuns: 500 },
    )
  })
})
