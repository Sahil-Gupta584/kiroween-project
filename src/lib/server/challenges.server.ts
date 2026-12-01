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
  solToLamports,
  summarizeEscrow,
} from '#/lib/escrow/codec'
import type { EscrowChallengeAccount } from '#/lib/escrow/codec'
import {
  confirmSignature,
  forfeitDaysOnChain,
  prepareDepositTransaction,
  prepareUserTransaction,
  readChallengeAccount,
  recordCompletionOnChain,
  submitDepositTransaction,
} from '#/lib/escrow/escrow.server'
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
    dailyStakeLamports: row.dailyStakeLamports,
    totalDays: row.totalDays,
    day1Deadline: windows[0].windowEndUtc,
  })

  await db
    .update(challenge)
    .set({
      walletAddress,
      escrowAddress: prepared.escrowAddress,
      depositMessageHash: prepared.messageHash,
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
    account.dailyStakeLamports === BigInt(row.dailyStakeLamports) &&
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
  const dailyStakeLamports = solToLamports(data.dailyStakeSol)
  const values = {
    exerciseType: primary.exerciseType,
    customGesture: primary.customGesture ?? null,
    targetReps: Math.ceil(totalReps / Math.max(1, totalSets)),
    targetSets: totalSets,
    routine: exercises,
    dailyStakeLamports,
    totalDays: data.totalDays,
    totalStakeLamports: totalCommitmentAmount({
      dailyStakeAmount: dailyStakeLamports,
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
    throw new Error(
      'The deposit transaction could not be prepared. Your challenge is saved; try again.',
    )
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
  return {
    transaction: await prepareUserTransaction(kind, walletAddress, escrowAddress),
    walletAddress,
  }
}

export async function confirmEscrowActionImpl(signature: string) {
  await ensureSession()
  await confirmSignature(signature)
  return { ok: true as const }
}

function escrowViewOf(row: ChallengeRow, account: EscrowChallengeAccount | null): EscrowView | null {
  if (!row.escrowAddress || !account) return null
  const summary = summarizeEscrow(account)
  return {
    cluster: env.SOLANA_CLUSTER,
    escrowAddress: row.escrowAddress,
    depositSignature: row.depositSignature,
    totalLamports: summary.totalLamports,
    claimedLamports: summary.claimedLamports,
    claimableLamports: summary.claimableLamports,
    forfeitedLamports: summary.forfeitedLamports,
    heldLamports: summary.heldLamports,
    claimableDays: summary.claimableDays,
    closable: isFullyResolved(account),
  }
}

export async function getDashboardImpl(): Promise<DashboardView> {
  const session = await ensureSession()
  const userId = session.user.id

  const loadLatest = () =>
    db.query.challenge.findFirst({
      where: eq(challenge.userId, userId),
      orderBy: desc(challenge.createdAt),
      with: { days: { orderBy: asc(day.dayNumber) } },
    })

  let loaded = await loadLatest()
  if (!loaded) {
    return { challenge: null, escrow: null, days: [], totals: zeroTotals() }
  }

  // The tab may have closed after the deposit was sent; activate from chain if it landed.
  if (loaded.status === 'pending_charge' && loaded.escrowAddress) {
    try {
      if (await activateFromChain(loaded, null)) loaded = (await loadLatest()) ?? loaded
    } catch (error) {
      console.error('[dashboard] deposit recovery failed:', error)
    }
  }
  const challengeRow = loaded

  const challengeView: NonNullable<DashboardView['challenge']> = {
    id: challengeRow.id,
    exerciseType: challengeRow.exerciseType,
    customGesture: challengeRow.customGesture ?? null,
    targetReps: challengeRow.targetReps,
    targetSets: challengeRow.targetSets,
    dailyStakeLamports: challengeRow.dailyStakeLamports,
    totalDays: challengeRow.totalDays,
    totalStakeLamports: challengeRow.totalStakeLamports,
    status: challengeRow.status,
    timezone: challengeRow.timezone,
    activatedAt: challengeRow.activatedAt ? challengeRow.activatedAt.toISOString() : null,
    startDayOffset: challengeRow.startDayOffset,
    walletAddress: challengeRow.walletAddress,
    routine: routineOf(challengeRow),
  }
  const plan = {
    dailyStakeAmount: challengeRow.dailyStakeLamports,
    totalDays: challengeRow.totalDays,
    totalCommitmentAmount: challengeRow.totalStakeLamports,
  }

  if (challengeRow.status === 'pending_charge') {
    return {
      challenge: challengeView,
      escrow: null,
      days: [],
      totals: computeTotals(plan, { completed: 0, forfeited: 0 }),
    }
  }

  const now = new Date()
  const challengeId = challengeRow.id
  const derived = challengeRow.days.map((d) => {
    const window = toDayWindow(d)
    return { row: d, status: currentDayStatus(d.status, window, now) }
  })

  // Persist lapsed and newly opened days so the stored ledger matches what is displayed.
  const forfeitNumbers = derived
    .filter((d) => (d.row.status === 'locked' || d.row.status === 'pending') && d.status === 'forfeited')
    .map((d) => d.row.dayNumber)
  const openNumbers = derived
    .filter((d) => d.row.status === 'locked' && d.status === 'pending')
    .map((d) => d.row.dayNumber)
  if (forfeitNumbers.length > 0) {
    await db
      .update(day)
      .set({ status: 'forfeited' })
      .where(and(eq(day.challengeId, challengeId), inArray(day.dayNumber, forfeitNumbers)))
  }
  if (openNumbers.length > 0) {
    await db
      .update(day)
      .set({ status: 'pending' })
      .where(and(eq(day.challengeId, challengeId), inArray(day.dayNumber, openNumbers)))
  }

  let account: EscrowChallengeAccount | null = null
  if (challengeRow.escrowAddress) {
    try {
      account = await readChallengeAccount(challengeRow.escrowAddress)
      if (account) {
        // No cron: lapsed days are swept to the treasury when the dashboard loads.
        const lapsed = lapsedUnresolvedDays(account, BigInt(Math.floor(now.getTime() / 1000)))
        if (lapsed.length > 0) {
          try {
            await forfeitDaysOnChain(challengeRow.escrowAddress, lapsed)
            account = await readChallengeAccount(challengeRow.escrowAddress)
          } catch (error) {
            console.error('[dashboard] forfeit sweep failed:', error)
          }
        }
      } else if (challengeRow.status === 'active') {
        // The user closed the escrow account after every day was paid out or forfeited.
        await db
          .update(challenge)
          .set({ status: 'settled', settledAt: now })
          .where(and(eq(challenge.id, challengeId), eq(challenge.status, 'active')))
        challengeView.status = 'settled'
      }
    } catch (error) {
      console.error('[dashboard] reading the escrow account failed:', error)
    }
  }

  const statuses = derived.map((d) => d.status)
  const totals = computeTotals(plan, {
    completed: statuses.filter((s) => s === 'completed').length,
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
