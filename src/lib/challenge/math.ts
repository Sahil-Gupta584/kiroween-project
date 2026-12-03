import type { ChallengeConfig } from './types'

export function totalCommitmentAmount(
  config: Pick<ChallengeConfig, 'dailyStakeAmount' | 'totalDays'>,
): number {
  return config.dailyStakeAmount * config.totalDays
}

export type LedgerTotals = {
  totalCommitment: number
  dailyStake: number
  totalDays: number
  completedDays: number
  excusedDays: number
  forfeitedDays: number
  remainingDays: number
  // Completed and excused (sick) days both return the stake.
  wonBackBalance: number
  forfeitedBalance: number
  remainingAmount: number
}

export function computeTotals(
  plan: { dailyStakeAmount: number; totalDays: number; totalCommitmentAmount: number },
  counts: { completed: number; excused?: number; forfeited: number },
): LedgerTotals {
  const { dailyStakeAmount: dailyStake, totalDays } = plan
  const completed = counts.completed
  const excused = counts.excused ?? 0
  const forfeited = counts.forfeited
  const remaining = Math.max(0, totalDays - completed - excused - forfeited)

  return {
    totalCommitment: plan.totalCommitmentAmount,
    dailyStake,
    totalDays,
    completedDays: completed,
    excusedDays: excused,
    forfeitedDays: forfeited,
    remainingDays: remaining,
    wonBackBalance: (completed + excused) * dailyStake,
    forfeitedBalance: forfeited * dailyStake,
    remainingAmount: remaining * dailyStake,
  }
}

// The two invariants the ledger must always satisfy:
//   money:   wonBack + forfeited + remaining == totalCommitment
//   days:    completed + excused + forfeited + remaining == totalDays
export function invariantHolds(totals: LedgerTotals): boolean {
  const moneyBalanced =
    totals.wonBackBalance + totals.forfeitedBalance + totals.remainingAmount ===
    totals.totalCommitment
  const daysBalanced =
    totals.completedDays + totals.excusedDays + totals.forfeitedDays + totals.remainingDays ===
    totals.totalDays
  return moneyBalanced && daysBalanced
}
