import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  CHALLENGE_ACCOUNT_SIZE,
  DEADLINE_GRACE_SECONDS,
  SECONDS_PER_DAY,
  decodeChallengeAccount,
  encodeChallengeAccount,
  encodeCreateChallengeArgs,
  encodeDayArg,
  escrowErrorCode,
  instructionDiscriminator,
  isFullyResolved,
  lapsedUnresolvedDays,
  maxExcusedDays,
  dollarsToUnits,
  summarizeEscrow,
  uuidToBytes,
} from './codec'
import type { EscrowChallengeAccount } from './codec'

function account(overrides: Partial<EscrowChallengeAccount> = {}): EscrowChallengeAccount {
  const totalDays = overrides.totalDays ?? 3
  return {
    user: new Uint8Array(32).fill(7),
    challengeId: uuidToBytes('0f8fad5b-d9cb-469f-a165-70867728950e'),
    mint: new Uint8Array(32).fill(3),
    rentPayer: new Uint8Array(32).fill(9),
    dailyStakeUnits: 5_000_000n,
    totalDays,
    day1DeadlineUnix: 1_000_000n,
    completed: Array(totalDays).fill(false),
    claimed: Array(totalDays).fill(false),
    forfeited: Array(totalDays).fill(false),
    excused: Array(totalDays).fill(false),
    bump: 254,
    vaultBump: 253,
    ...overrides,
  }
}

describe('escrow codec', () => {
  it('derives Anchor instruction discriminators from sha256("global:<name>")', async () => {
    const expected = createHash('sha256').update('global:create_challenge').digest().subarray(0, 8)
    expect(Buffer.from(await instructionDiscriminator('create_challenge'))).toEqual(expected)
  })

  it('encodes create_challenge args little-endian in declaration order', () => {
    const bytes = encodeCreateChallengeArgs({
      challengeId: new Uint8Array(16).fill(1),
      dailyStakeUnits: 0x0102n,
      totalDays: 30,
      day1DeadlineUnix: 5n,
    })
    expect(bytes.length).toBe(16 + 8 + 2 + 8)
    expect(Array.from(bytes.slice(16, 18))).toEqual([0x02, 0x01])
    expect(Array.from(bytes.slice(24, 26))).toEqual([30, 0])
    expect(bytes[26]).toBe(5)
  })

  it('rejects out-of-range day counts and days', () => {
    expect(() =>
      encodeCreateChallengeArgs({
        challengeId: new Uint8Array(16),
        dailyStakeUnits: 1n,
        totalDays: 366,
        day1DeadlineUnix: 0n,
      }),
    ).toThrow()
    expect(() => encodeDayArg(0)).toThrow()
  })

  it('round-trips a challenge account through its byte layout', async () => {
    const original = account({ completed: [true, false, true], claimed: [true, false, false] })
    const bytes = await encodeChallengeAccount(original)
    expect(bytes.length).toBe(CHALLENGE_ACCOUNT_SIZE)
    expect(await decodeChallengeAccount(bytes)).toEqual(original)
  })

  it('refuses to decode data with the wrong discriminator', async () => {
    const bytes = await encodeChallengeAccount(account())
    bytes[0] ^= 0xff
    await expect(decodeChallengeAccount(bytes)).rejects.toThrow()
  })
})

describe('escrow ledger rules', () => {
  it('summarises claimed, claimable, forfeited and held units', () => {
    const summary = summarizeEscrow(
      account({
        totalDays: 4,
        completed: [true, true, false, false],
        claimed: [true, false, false, false],
        forfeited: [false, false, true, false],
      }),
    )
    expect(summary).toMatchObject({
      totalUnits: 20_000_000,
      claimedUnits: 5_000_000,
      claimableUnits: 5_000_000,
      forfeitedUnits: 5_000_000,
      heldUnits: 10_000_000,
    })
  })

  it('only lists days past their deadline plus grace that are not completed or forfeited', () => {
    const state = account({ completed: [true, false, false], forfeited: [false, false, false] })
    const day2Lapses = 1_000_000n + BigInt(SECONDS_PER_DAY + DEADLINE_GRACE_SECONDS)
    expect(lapsedUnresolvedDays(state, day2Lapses)).toEqual([])
    expect(lapsedUnresolvedDays(state, day2Lapses + 1n)).toEqual([2])
  })

  it('is closable only when every day is claimed or forfeited', () => {
    expect(isFullyResolved(account({ completed: [true, true, false], claimed: [true, false, false], forfeited: [false, false, true] }))).toBe(false)
    expect(isFullyResolved(account({ completed: [true, true, false], claimed: [true, true, false], forfeited: [false, false, true] }))).toBe(true)
  })

  it('pays sick (excused) days back like completed days, and never lists them as lapsed', () => {
    const state = account({ completed: [true, false, false], excused: [false, true, false] })
    expect(summarizeEscrow(state)).toMatchObject({ claimableDays: 2, excusedDays: 1 })
    const afterAllDeadlines = 1_000_000n + BigInt(3 * SECONDS_PER_DAY + DEADLINE_GRACE_SECONDS)
    expect(lapsedUnresolvedDays(state, afterAllDeadlines)).toEqual([3])
  })

  it('is closable once excused days are claimed too', () => {
    const base = { completed: [true, false, false], excused: [false, true, false], forfeited: [false, false, true] }
    expect(isFullyResolved(account({ ...base, claimed: [true, false, false] }))).toBe(false)
    expect(isFullyResolved(account({ ...base, claimed: [true, true, false] }))).toBe(true)
  })

  it('caps sick days at one per started week plus one, like the program', () => {
    expect([1, 7, 30, 365].map(maxExcusedDays)).toEqual([1, 2, 5, 53])
  })

  it('reads custom program error codes from RPC errors', () => {
    expect(escrowErrorCode(new Error('failed: custom program error: 0x1775'))).toBe(6005)
    expect(escrowErrorCode(new Error('blockhash not found'))).toBeNull()
  })

  it('converts whole dollars to USDC base units', () => {
    expect(dollarsToUnits(5)).toBe(5_000_000)
    expect(() => dollarsToUnits(0)).toThrow()
    expect(() => dollarsToUnits(0.5)).toThrow()
  })
})
