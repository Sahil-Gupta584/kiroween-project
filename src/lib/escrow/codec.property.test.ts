import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  DEADLINE_GRACE_SECONDS,
  MAX_DAYS,
  dayDeadlineUnix,
  decodeChallengeAccount,
  encodeChallengeAccount,
  isFullyResolved,
  lapsedUnresolvedDays,
  summarizeEscrow,
} from './codec'
import type { EscrowChallengeAccount } from './codec'

// A day is in exactly one state, matching what the program allows: untouched, completed,
// completed + claimed, excused (sick), excused + claimed, or forfeited.
const dayState = fc.constantFrom(
  'open',
  'completed',
  'claimed',
  'excused',
  'excused-claimed',
  'forfeited',
)

const challengeAccount: fc.Arbitrary<EscrowChallengeAccount> = fc
  .record({
    user: fc.uint8Array({ minLength: 32, maxLength: 32 }),
    challengeId: fc.uint8Array({ minLength: 16, maxLength: 16 }),
    mint: fc.uint8Array({ minLength: 32, maxLength: 32 }),
    rentPayer: fc.uint8Array({ minLength: 32, maxLength: 32 }),
    // Beyond the $100/day form limit, to cover any amount the program accepts.
    dailyStakeUnits: fc.bigInt({ min: 1n, max: 1_000_000_000_000n }),
    day1DeadlineUnix: fc.bigInt({ min: 1_600_000_000n, max: 2_100_000_000n }),
    states: fc.array(dayState, { minLength: 1, maxLength: MAX_DAYS }),
    bump: fc.integer({ min: 0, max: 255 }),
    vaultBump: fc.integer({ min: 0, max: 255 }),
  })
  .map(({ states, ...rest }) => ({
    ...rest,
    totalDays: states.length,
    completed: states.map((s) => s === 'completed' || s === 'claimed'),
    claimed: states.map((s) => s === 'claimed' || s === 'excused-claimed'),
    forfeited: states.map((s) => s === 'forfeited'),
    excused: states.map((s) => s === 'excused' || s === 'excused-claimed'),
  }))

describe('escrow codec properties', () => {
  it('decodes exactly what it encodes, for any valid account', async () => {
    await fc.assert(
      fc.asyncProperty(challengeAccount, async (account) => {
        expect(await decodeChallengeAccount(await encodeChallengeAccount(account))).toEqual(
          account,
        )
      }),
      { numRuns: 200 },
    )
  })

  it('accounts for every unit: claimed + forfeited + held equals the deposit', () => {
    fc.assert(
      fc.property(
        challengeAccount.filter((a) => a.dailyStakeUnits * BigInt(a.totalDays) < 2n ** 53n),
        (account) => {
          const s = summarizeEscrow(account)
          expect(s.claimedUnits + s.forfeitedUnits + s.heldUnits).toBe(s.totalUnits)
          expect(s.claimableUnits).toBeLessThanOrEqual(s.heldUnits)
          expect(s.heldUnits).toBeGreaterThanOrEqual(0)
        },
      ),
      { numRuns: 300 },
    )
  })

  it('never lists a day as forfeitable before its deadline plus grace, or if it was completed or excused', () => {
    fc.assert(
      fc.property(challengeAccount, fc.bigInt({ min: 0n, max: 400n * 86_400n }), (account, dt) => {
        const now = account.day1DeadlineUnix - 86_400n + dt
        for (const day of lapsedUnresolvedDays(account, now)) {
          expect(account.completed[day - 1]).toBe(false)
          expect(account.excused[day - 1]).toBe(false)
          expect(account.forfeited[day - 1]).toBe(false)
          expect(now).toBeGreaterThan(dayDeadlineUnix(account, day) + BigInt(DEADLINE_GRACE_SECONDS))
        }
      }),
      { numRuns: 300 },
    )
  })

  it('only grows the forfeitable set as time passes', () => {
    fc.assert(
      fc.property(
        challengeAccount,
        fc.bigInt({ min: 0n, max: 400n * 86_400n }),
        fc.bigInt({ min: 0n, max: 30n * 86_400n }),
        (account, t, later) => {
          const before = lapsedUnresolvedDays(account, account.day1DeadlineUnix + t)
          const after = new Set(lapsedUnresolvedDays(account, account.day1DeadlineUnix + t + later))
          for (const day of before) expect(after.has(day)).toBe(true)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('is closable exactly when every day is paid out or forfeited', () => {
    fc.assert(
      fc.property(challengeAccount, (account) => {
        const expected = account.completed.every(
          (done, i) => ((done || account.excused[i]) && account.claimed[i]) || account.forfeited[i],
        )
        expect(isFullyResolved(account)).toBe(expected)
      }),
      { numRuns: 300 },
    )
  })
})
