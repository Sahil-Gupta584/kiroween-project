import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { PublicKey } from '@solana/web3.js'
import { db, challenge, day, workoutVerification } from '#/db.server'
import { ensureSession } from '#/lib/auth.functions'
import { env } from '#/lib/env'
import { isUniqueViolation } from '#/lib/server/db-errors'
import {
  canCompleteDay,
  computeDayWindows,
  computeTotals,
  currentDayStatus,
  derivePendingStatus,
  resolveStartDayOffset,
  totalCommitmentAmount,
} from '#/lib/challenge'
import {
  createWorkoutSessionToken,
  verifyWorkoutSessionToken,
  WORKOUT_SESSION_MAX_MS,
} from '#/lib/challenge/session-token'
import type { DayWindow, RoutineExercise } from '#/lib/challenge'
import {
  isFullyResolved,
  lapsedUnresolvedDays,
  maxExcusedDays,
  dollarsToUnits,
  summarizeEscrow,
} from '#/lib/escrow/codec'
import type { EscrowChallengeAccount } from '#/lib/escrow/codec'
import {
  forfeitDaysOnChain,
  prepareDepositTransaction,
  prepareUserTransaction,
  readChallengeAccount,
  recordCompletionOnChain,
  submitDepositTransaction,
  submitUserTransaction,
} from '#/lib/escrow/escrow.server'
import { HEALTH_DATA_WAIT_MS, healthSourceFor } from '#/lib/health/health-check.server'
import type { CreateChallengeInput, DashboardView, EscrowView } from './challenges'

const LIVE_STATES = ['pending_charge', 'active'] as const
const MIN_SECONDS_PER_REP = 0.6

type ChallengeRow = typeof challenge.$inferSelect

function routineOf(row: ChallengeRow): RoutineExercise[] {
  if (row.routine && row.routine.length > 0) return row.routine
  return [
    {
      exerciseType: row.exerciseType,
      customGesture: row.customGesture ?? null,
      targetSets: row.targetSets,
      targetReps: row.targetReps,
    },
  ]
}

function toDayWindow(row: {
  dayNumber: number
  localDate: string
  windowStartUtc: Date
  windowEndUtc: Date
}): DayWindow {
  return {
    dayNumber: row.dayNumber,
    localDate: row.localDate,
    windowStartUtc: row.windowStartUtc,
    windowEndUtc: row.windowEndUtc,
  }
}

function windowsFor(row: ChallengeRow, activatedAt: Date, startDayOffset: 0 | 1): DayWindow[] {
  if (!row.timezone) throw new Error(`Challenge ${row.id} has no pinned timezone.`)
  const windows = computeDayWindows({
    activatedAtUtc: activatedAt,
    timezone: row.timezone,
    startDayOffset,
    totalDays: row.totalDays,
  })
  if (windows.length !== row.totalDays) {
    throw new Error(`Challenge ${row.id} produced ${windows.length} day windows.`)
  }
  return windows
}

function storedStartDayOffset(row: ChallengeRow): 0 | 1 {
  if (row.startDayOffset !== 0 && row.startDayOffset !== 1) {
    throw new Error(`Challenge ${row.id} has an invalid startDayOffset.`)
  }
  return row.startDayOffset
}

// Fixes Day 1 for this attempt and builds the deposit transaction whose on-chain Day 1 deadline
// matches it. Called again if the user retries after the blockhash expires.
async function prepareDepositFor(row: ChallengeRow, walletAddress: string) {
  const preparedAt = new Date()
  if (!row.timezone) throw new Error('This challenge has no pinned timezone.')
  const resolution = resolveStartDayOffset({
    chosenOffset: storedStartDayOffset(row),
    setupAtUtc: row.createdAt,
    activatedAtUtc: preparedAt,
    timezone: row.timezone,
  })
  const windows = windowsFor(row, preparedAt, resolution.startDayOffset)

  const prepared = await prepareDepositTransaction({
    walletAddress,
    challengeId: row.id,
    dailyStakeUnits: row.dailyStakeUnits,
    totalDays: row.totalDays,
    day1Deadline: windows[0].windowEndUtc,
  })

  await db
    .update(challenge)
    .set({
      walletAddress,
      escrowAddress: prepared.escrowAddress,
      // Holds the hash of the deposit's escrow instructions (cosign-policy.ts), not of the
      // whole message: Phantom may add instructions while signing.
      depositMessageHash: prepared.instructionsHash,
      activatedAt: preparedAt,
      startDayOffset: resolution.startDayOffset,
      day1LocalDate: windows[0].localDate,
    })
    .where(and(eq(challenge.id, row.id), eq(challenge.status, 'pending_charge')))

  return {
    challengeId: row.id,
    transaction: prepared.transactionBase64,
    escrowAddress: prepared.escrowAddress,
  }
}

// Activates a pending challenge once its escrow account exists on-chain and matches the row.
async function activateFromChain(row: ChallengeRow, depositSignature: string | null) {
  if (!row.escrowAddress || !row.walletAddress || !row.activatedAt) {
    throw new Error(`Challenge ${row.id} has no prepared deposit.`)
  }
  const account = await readChallengeAccount(row.escrowAddress)
  if (!account) return false

  const windows = windowsFor(row, row.activatedAt, storedStartDayOffset(row))
  const expectedDeadline = BigInt(Math.floor(windows[0].windowEndUtc.getTime() / 1000))
  const matches =
    new PublicKey(account.user).toBase58() === row.walletAddress &&
    account.dailyStakeUnits === BigInt(row.dailyStakeUnits) &&
    account.totalDays === row.totalDays &&
    account.day1DeadlineUnix === expectedDeadline
  if (!matches) {
    throw new Error(`Escrow account ${row.escrowAddress} does not match challenge ${row.id}.`)
  }

  const now = new Date()
  await db.transaction(async (tx) => {
    const activated = await tx
      .update(challenge)
      .set({ status: 'active', ...(depositSignature ? { depositSignature } : {}) })
      .where(and(eq(challenge.id, row.id), eq(challenge.status, 'pending_charge')))
      .returning({ id: challenge.id })
    if (activated.length === 0) return
    await tx.insert(day).values(
      windows.map((window) => ({
        challengeId: row.id,
        dayNumber: window.dayNumber,
        localDate: window.localDate,
        windowStartUtc: window.windowStartUtc,
        windowEndUtc: window.windowEndUtc,
        status: derivePendingStatus(window, now),
      })),
    )
  })
  return true
}

export async function createChallengeImpl(data: CreateChallengeInput) {
  const session = await ensureSession()
  const userId = session.user.id

  const exercises = data.exercises
  const primary = exercises[0]
  const totalSets = exercises.reduce((sum, e) => sum + e.targetSets, 0)
  const totalReps = exercises.reduce((sum, e) => sum + e.targetSets * e.targetReps, 0)
  const dailyStakeUnits = dollarsToUnits(data.dailyStakeDollars)
  const values = {
    exerciseType: primary.exerciseType,
    customGesture: primary.customGesture ?? null,
    targetReps: Math.ceil(totalReps / Math.max(1, totalSets)),
    targetSets: totalSets,
    routine: exercises,
    dailyStakeUnits,
    totalDays: data.totalDays,
    totalStakeUnits: totalCommitmentAmount({
      dailyStakeAmount: dailyStakeUnits,
      totalDays: data.totalDays,
    }),
    startDayOffset: data.startDayOffset,
    timezone: data.timezone,
  }

  const existing = await db.query.challenge.findFirst({
    where: and(eq(challenge.userId, userId), inArray(challenge.status, [...LIVE_STATES])),
    orderBy: desc(challenge.createdAt),
  })
  if (existing?.status === 'active') {
    throw new Error('You already have an active challenge. Finish it first.')
  }

  let row: ChallengeRow
  if (existing) {
    // An unfunded challenge is replaced by the new terms.
    ;[row] = await db
      .update(challenge)
      .set({ ...values, createdAt: new Date() })
      .where(and(eq(challenge.id, existing.id), eq(challenge.status, 'pending_charge')))
      .returning()
  } else {
    try {
      ;[row] = await db
        .insert(challenge)
        .values({ userId, status: 'pending_charge', ...values })
        .returning()
    } catch (error) {
      if (isUniqueViolation(error, 'challenge_one_live_per_user')) {
        throw new Error('You already have a live challenge. Open the dashboard to continue it.')
      }
      throw error
    }
  }

  try {
    return await prepareDepositFor(row, data.walletAddress)
  } catch (error) {
    console.error('[challenge] could not prepare the deposit:', error)
    throw new Error(`The deposit could not be prepared: ${(error as Error).message}`)
  }
}

export async function prepareDepositImpl(walletAddress: string) {
  const session = await ensureSession()
  const row = await db.query.challenge.findFirst({
    where: and(eq(challenge.userId, session.user.id), eq(challenge.status, 'pending_charge')),
    orderBy: desc(challenge.createdAt),
  })
  if (!row) throw new Error('There is no challenge waiting for a deposit.')

  if (row.escrowAddress && (await activateFromChain(row, null))) {
    return { challengeId: row.id, transaction: null, escrowAddress: row.escrowAddress }
  }
  return prepareDepositFor(row, walletAddress)
}

export async function submitDepositImpl(data: { challengeId: string; signedTransaction: string }) {
  const session = await ensureSession()
  const row = await db.query.challenge.findFirst({
    where: and(eq(challenge.id, data.challengeId), eq(challenge.userId, session.user.id)),
  })
  if (!row) throw new Error('Challenge not found.')
  if (row.status !== 'pending_charge') return { ok: true as const, alreadyActive: true }
  if (!row.depositMessageHash) throw new Error('Prepare the deposit before submitting it.')

  let signature: string
  try {
    signature = await submitDepositTransaction(data.signedTransaction, row.depositMessageHash)
  } catch (error) {
    console.error('[challenge] deposit submission failed:', error)
    throw new Error(
      `The deposit did not go through: ${(error as Error).message}. Prepare a fresh deposit and try again.`,
    )
  }

  const activated = await activateFromChain(row, signature)
  if (!activated) {
    throw new Error('The deposit confirmed but the escrow account was not found yet. Reload shortly.')
  }
  return { ok: true as const, alreadyActive: false, signature }
}

async function liveChallengeWithEscrow(userId: string) {
  const row = await db.query.challenge.findFirst({
    where: and(eq(challenge.userId, userId), eq(challenge.status, 'active')),
    orderBy: desc(challenge.createdAt),
  })
  if (!row?.escrowAddress || !row.walletAddress) throw new Error('No funded challenge found.')
  return { row, escrowAddress: row.escrowAddress, walletAddress: row.walletAddress }
}

export async function prepareEscrowActionImpl(kind: 'claim' | 'close') {
  const session = await ensureSession()
  const { escrowAddress, walletAddress } = await liveChallengeWithEscrow(session.user.id)
  const account = await readChallengeAccount(escrowAddress)
  if (!account) throw new Error('The escrow account is already closed.')
  if (kind === 'claim' && summarizeEscrow(account).claimableDays === 0) {
    throw new Error('Nothing to claim yet. Complete a day first.')
  }
  if (kind === 'close' && !isFullyResolved(account)) {
    throw new Error('Every day must be claimed or forfeited before the escrow can be closed.')
  }
  const prepared = await prepareUserTransaction(kind, walletAddress, escrowAddress)
  return { transaction: prepared.transactionBase64, actionToken: prepared.actionToken, walletAddress }
}

// The verifier pays the fee, so the server co-signs and submits the wallet-signed transaction.
export async function submitEscrowActionImpl(data: {
  kind: 'claim' | 'close'
  signedTransaction: string
  actionToken: string
}) {
  const session = await ensureSession()
  let signature: string
  try {
    signature = await submitUserTransaction(data.signedTransaction, data.actionToken)
  } catch (error) {
    console.error(`[escrow] ${data.kind} submission failed:`, error)
    throw new Error(`The ${data.kind} did not go through: ${(error as Error).message}`)
  }
  if (data.kind === 'close') {
    // Only mark the challenge finished once its account is really gone on-chain.
    const { row, escrowAddress } = await liveChallengeWithEscrow(session.user.id)
    if (!(await readChallengeAccount(escrowAddress))) {
      await db
        .update(challenge)
        .set({ status: 'settled', settledAt: new Date() })
        .where(and(eq(challenge.id, row.id), eq(challenge.status, 'active')))
    }
  }
  return { ok: true as const, signature }
}

// Sends lapsed, uncompleted days to the treasury. There is no cron: the dashboard calls this in
// the background when it sees lapsed days, so the page itself never waits on a transaction.
export async function sweepLapsedDaysImpl() {
  const session = await ensureSession()
  const { row, escrowAddress } = await liveChallengeWithEscrow(session.user.id)
  const account = await readChallengeAccount(escrowAddress)
  if (!account) return { forfeited: 0 }
  const now = new Date()
  let lapsed = lapsedUnresolvedDays(account, BigInt(Math.floor(now.getTime() / 1000)))

  // A day may still turn out to be a sick day: wait for the health check (cron or "Check now")
  // to look at it, but no longer than HEALTH_DATA_WAIT_MS past its deadline.
  if (lapsed.length > 0 && (await healthSourceFor(session.user.id))) {
    const days = await db.query.day.findMany({ where: eq(day.challengeId, row.id) })
    const awaitingCheck = new Set(
      days
        .filter(
          (d) =>
            d.healthCheckedAt === null &&
            now.getTime() < d.windowEndUtc.getTime() + HEALTH_DATA_WAIT_MS,
        )
        .map((d) => d.dayNumber),
    )
    lapsed = lapsed.filter((dayNumber) => !awaitingCheck.has(dayNumber))
  }

  if (lapsed.length === 0) return { forfeited: 0 }
  await forfeitDaysOnChain(escrowAddress, lapsed)
  await db
    .update(day)
    .set({ status: 'forfeited' })
    .where(
      and(
        eq(day.challengeId, row.id),
        inArray(day.dayNumber, lapsed),
        inArray(day.status, ['locked', 'pending']),
      ),
    )
  return { forfeited: lapsed.length }
}

function escrowViewOf(row: ChallengeRow, account: EscrowChallengeAccount | null): EscrowView | null {
  if (!row.escrowAddress || !account) return null
  const summary = summarizeEscrow(account)
  return {
    cluster: env.SOLANA_CLUSTER,
    escrowAddress: row.escrowAddress,
    depositSignature: row.depositSignature,
    totalUnits: summary.totalUnits,
    claimedUnits: summary.claimedUnits,
    claimableUnits: summary.claimableUnits,
    forfeitedUnits: summary.forfeitedUnits,
    heldUnits: summary.heldUnits,
    claimableDays: summary.claimableDays,
    excusedDays: summary.excusedDays,
    sickDaysLeft: Math.max(0, maxExcusedDays(account.totalDays) - summary.excusedDays),
    lapsedDays: lapsedUnresolvedDays(account, BigInt(Math.floor(Date.now() / 1000))).length,
    closable: isFullyResolved(account),
  }
}

export async function getDashboardImpl(): Promise<DashboardView> {
  const session = await ensureSession()

  // Read-only, like the main app: one query, statuses derived in memory, one RPC read. Anything
  // that writes or sends a transaction happens in its own server function (prepareDeposit
  // recovers a landed deposit, sweepLapsedDays forfeits, confirmEscrowAction closes).
  const challengeRow = await db.query.challenge.findFirst({
    where: eq(challenge.userId, session.user.id),
    orderBy: desc(challenge.createdAt),
    with: { days: { orderBy: asc(day.dayNumber) } },
  })
  if (!challengeRow) {
    return { challenge: null, escrow: null, days: [], totals: zeroTotals() }
  }

  const challengeView: NonNullable<DashboardView['challenge']> = {
    id: challengeRow.id,
    exerciseType: challengeRow.exerciseType,
    customGesture: challengeRow.customGesture ?? null,
    targetReps: challengeRow.targetReps,
    targetSets: challengeRow.targetSets,
    dailyStakeUnits: challengeRow.dailyStakeUnits,
    totalDays: challengeRow.totalDays,
    totalStakeUnits: challengeRow.totalStakeUnits,
    status: challengeRow.status,
    timezone: challengeRow.timezone,
    activatedAt: challengeRow.activatedAt ? challengeRow.activatedAt.toISOString() : null,
    startDayOffset: challengeRow.startDayOffset,
    walletAddress: challengeRow.walletAddress,
    routine: routineOf(challengeRow),
  }
  const plan = {
    dailyStakeAmount: challengeRow.dailyStakeUnits,
    totalDays: challengeRow.totalDays,
    totalCommitmentAmount: challengeRow.totalStakeUnits,
  }

  if (challengeRow.status === 'pending_charge') {
    return {
      challenge: challengeView,
      escrow: null,
      days: [],
      totals: computeTotals(plan, { completed: 0, forfeited: 0 }),
    }
  }

  // Stored terminal states win; locked/pending/forfeited are derived from the windows, so nothing
  // needs persisting here. completeDay writes the only state that can't be derived.
  const now = new Date()
  const derived = challengeRow.days.map((d) => ({
    row: d,
    status: currentDayStatus(d.status, toDayWindow(d), now),
  }))

  let account: EscrowChallengeAccount | null = null
  if (challengeRow.status === 'active' && challengeRow.escrowAddress) {
    try {
      account = await readChallengeAccount(challengeRow.escrowAddress)
    } catch (error) {
      // The ledger still renders from the database; only on-chain amounts are missing.
      console.error('[dashboard] reading the escrow account failed:', error)
    }
  }

  const statuses = derived.map((d) => d.status)
  const totals = computeTotals(plan, {
    completed: statuses.filter((s) => s === 'completed').length,
    excused: statuses.filter((s) => s === 'excused').length,
    forfeited: statuses.filter((s) => s === 'forfeited').length,
  })

  return {
    challenge: challengeView,
    escrow: escrowViewOf(challengeRow, account),
    days: derived.map((d) => ({
      dayNumber: d.row.dayNumber,
      localDate: d.row.localDate,
      status: d.status,
      windowStartUtc: d.row.windowStartUtc.toISOString(),
      windowEndUtc: d.row.windowEndUtc.toISOString(),
      completedAt: d.row.completedAt ? d.row.completedAt.toISOString() : null,
      excuseReason: d.row.excuseReason ?? null,
    })),
    totals,
  }
}

function zeroTotals(): DashboardView['totals'] {
  return {
    totalCommitment: 0,
    dailyStake: 0,
    totalDays: 0,
    completedDays: 0,
    excusedDays: 0,
    forfeitedDays: 0,
    remainingDays: 0,
    wonBackBalance: 0,
    forfeitedBalance: 0,
    remainingAmount: 0,
  }
}

export async function startWorkoutImpl(data: { dayNumber: number }) {
  const session = await ensureSession()
  const challengeRow = await db.query.challenge.findFirst({
    where: and(eq(challenge.userId, session.user.id), eq(challenge.status, 'active')),
    with: { days: true },
  })
  if (!challengeRow) throw new Error('No active challenge to record against.')
  if (!challengeRow.timezone) throw new Error('This challenge has no pinned timezone.')
  if (!env.BETTER_AUTH_SECRET)
    throw new Error('BETTER_AUTH_SECRET is not set; workouts cannot be verified.')

  const dayRow = challengeRow.days.find((d) => d.dayNumber === data.dayNumber)
  if (!dayRow) throw new Error('Day not found for this challenge.')
  const now = new Date()
  const window = toDayWindow(dayRow)
  const check = canCompleteDay(currentDayStatus(dayRow.status, window, now), window, now)
  if (!check.ok)
    throw new Error(`Day ${data.dayNumber} is not open for recording (${check.reason}).`)

  const startedAtMs = Date.now()
  const token = createWorkoutSessionToken(
    {
      userId: session.user.id,
      challengeId: challengeRow.id,
      dayNumber: data.dayNumber,
      startedAtMs,
    },
    env.BETTER_AUTH_SECRET,
  )
  return { token, startedAtMs, dayNumber: data.dayNumber, maxDurationMs: WORKOUT_SESSION_MAX_MS }
}

export async function completeDayImpl(data: {
  dayNumber: number
  setsCompleted: number
  totalReps: number
  confidence: number
  sessionToken: string
}) {
  const session = await ensureSession()
  const userId = session.user.id

  const challengeRow = await db.query.challenge.findFirst({
    where: and(eq(challenge.userId, userId), eq(challenge.status, 'active')),
    with: { days: true },
  })
  if (!challengeRow) throw new Error('No active challenge to record against.')
  if (!challengeRow.escrowAddress) throw new Error('This challenge has no escrow account.')
  if (!env.BETTER_AUTH_SECRET)
    throw new Error('BETTER_AUTH_SECRET is not set; workouts cannot be verified.')

  const tokenPayload = verifyWorkoutSessionToken(data.sessionToken, env.BETTER_AUTH_SECRET)
  if (!tokenPayload)
    throw new Error('The workout session is invalid or has expired. Start a new session.')
  if (
    tokenPayload.userId !== userId ||
    tokenPayload.challengeId !== challengeRow.id ||
    tokenPayload.dayNumber !== data.dayNumber
  ) {
    throw new Error('This workout session does not belong to this day.')
  }

  const routine = routineOf(challengeRow)
  const expectedSets = routine.reduce((sum, e) => sum + e.targetSets, 0)
  const expectedReps = routine.reduce((sum, e) => sum + e.targetSets * e.targetReps, 0)
  if (data.setsCompleted < expectedSets) {
    throw new Error(
      `Completed sets (${data.setsCompleted}) do not match the target (${expectedSets}).`,
    )
  }
  if (data.totalReps < expectedReps) {
    throw new Error(`Completed reps (${data.totalReps}) are below the target (${expectedReps}).`)
  }

  const nowMs = Date.now()
  const elapsedMs = nowMs - tokenPayload.startedAtMs
  const minDurationSeconds = Math.ceil(expectedReps * MIN_SECONDS_PER_REP)
  if (elapsedMs < minDurationSeconds * 1000) {
    throw new Error(`Session too short for ${expectedReps} reps (minimum ${minDurationSeconds}s).`)
  }
  if (elapsedMs > WORKOUT_SESSION_MAX_MS) {
    throw new Error('The workout session expired. Start a new session.')
  }

  const dayRow = challengeRow.days.find((d) => d.dayNumber === data.dayNumber)
  if (!dayRow) throw new Error('Day not found for this challenge.')
  const now = new Date(nowMs)
  const window = toDayWindow(dayRow)
  const check = canCompleteDay(currentDayStatus(dayRow.status, window, now), window, now)
  if (!check.ok) {
    throw new Error(`Cannot record a workout for day ${data.dayNumber}: ${check.reason}.`)
  }

  // Chain first: the escrow decides payouts. A retry after a failed database write gets
  // "already recorded" from the program and continues to the database write.
  try {
    await recordCompletionOnChain(challengeRow.escrowAddress, data.dayNumber)
  } catch (error) {
    console.error('[challenge] recording the completion on-chain failed:', error)
    throw new Error(
      'Your workout was verified, but recording it on Solana failed. Try submitting again.',
    )
  }

  await db.transaction(async (tx) => {
    await tx.insert(workoutVerification).values({
      challengeId: challengeRow.id,
      dayNumber: data.dayNumber,
      exercise: routine.map((r) => r.exerciseType).join('+'),
      setsCompleted: data.setsCompleted,
      totalReps: data.totalReps,
      confidence: String(data.confidence),
      durationSeconds: Math.floor(elapsedMs / 1000),
    })
    await tx
      .update(day)
      .set({ status: 'completed', completedAt: now })
      .where(and(eq(day.challengeId, challengeRow.id), eq(day.dayNumber, data.dayNumber)))
  })

  return { ok: true as const, dayNumber: data.dayNumber }
}

export async function updateRoutineImpl(newRoutine: RoutineExercise[]) {
  const session = await ensureSession()
  const live = await db.query.challenge.findFirst({
    where: and(eq(challenge.userId, session.user.id), inArray(challenge.status, [...LIVE_STATES])),
    orderBy: desc(challenge.createdAt),
  })
  if (!live) throw new Error('No active challenge found to update.')

  await db.update(challenge).set({ routine: newRoutine }).where(eq(challenge.id, live.id))
  return { success: true, routine: newRoutine }
}
