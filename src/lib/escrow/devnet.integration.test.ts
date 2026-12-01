import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { ESCROW_ERROR_CODES, escrowErrorCode, isFullyResolved, summarizeEscrow } from './codec'
import {
  escrowConnection,
  forfeitDaysOnChain,
  prepareDepositTransaction,
  prepareUserTransaction,
  readChallengeAccount,
  readEscrowConfig,
  recordCompletionOnChain,
  submitDepositTransaction,
} from './escrow.server'

// Runs against the deployed devnet program and spends a little devnet SOL from the verifier.
// Opt in with: ESCROW_DEVNET=1 npx dotenv -e .env -- npx vitest run src/lib/escrow/devnet
const enabled = process.env.ESCROW_DEVNET === '1'
const STAKE_LAMPORTS = 0.01 * LAMPORTS_PER_SOL
const TOTAL_DAYS = 2

function verifierFromEnv(): Keypair {
  const secret = JSON.parse(process.env.SOLANA_VERIFIER_SECRET_KEY ?? '[]') as number[]
  return Keypair.fromSecretKey(Uint8Array.from(secret))
}

async function expectProgramError(action: Promise<unknown>, code: number) {
  try {
    await action
  } catch (error) {
    expect(escrowErrorCode(error)).toBe(code)
    return
  }
  throw new Error(`expected program error ${code}, but the transaction succeeded`)
}

describe.skipIf(!enabled)('escrow program on devnet', () => {
  const connection = enabled ? escrowConnection() : null
  const user = Keypair.generate()
  const challengeId = randomUUID()
  let escrowAddress = ''

  it('has a config naming this verifier', async () => {
    const config = await readEscrowConfig()
    expect(new PublicKey(config.verifier).toBase58()).toBe(verifierFromEnv().publicKey.toBase58())
  })

  it('deposits through the prepare → wallet sign → verifier co-sign path', async () => {
    const funding = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: verifierFromEnv().publicKey,
        toPubkey: user.publicKey,
        lamports: 0.05 * LAMPORTS_PER_SOL,
      }),
    )
    await sendAndConfirmTransaction(connection!, funding, [verifierFromEnv()])

    const prepared = await prepareDepositTransaction({
      walletAddress: user.publicKey.toBase58(),
      challengeId,
      dailyStakeLamports: STAKE_LAMPORTS,
      totalDays: TOTAL_DAYS,
      day1Deadline: new Date(Date.now() + 60 * 60 * 1000),
    })
    escrowAddress = prepared.escrowAddress

    // What Phantom does: sign as the fee payer without requiring the verifier's signature yet.
    const unsigned = Transaction.from(Buffer.from(prepared.transactionBase64, 'base64'))
    unsigned.partialSign(user)
    const signed = unsigned
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString('base64')

    await submitDepositTransaction(signed, prepared.messageHash)

    const account = await readChallengeAccount(escrowAddress)
    expect(account).not.toBeNull()
    expect(new PublicKey(account!.user).toBase58()).toBe(user.publicKey.toBase58())
    expect(account!.totalDays).toBe(TOTAL_DAYS)
    expect(account!.dailyStakeLamports).toBe(BigInt(STAKE_LAMPORTS))
    expect(summarizeEscrow(account!).heldLamports).toBe(STAKE_LAMPORTS * TOTAL_DAYS)
  }, 120_000)

  it('rejects a deposit whose message was changed after preparing', async () => {
    const prepared = await prepareDepositTransaction({
      walletAddress: user.publicKey.toBase58(),
      challengeId: randomUUID(),
      dailyStakeLamports: STAKE_LAMPORTS,
      totalDays: 1,
      day1Deadline: new Date(Date.now() + 60 * 60 * 1000),
    })
    await expect(submitDepositTransaction(prepared.transactionBase64, 'not-the-hash')).rejects.toThrow(
      /does not match/,
    )
  }, 60_000)

  it('records a completed day once, and treats a retry as already recorded', async () => {
    const first = await recordCompletionOnChain(escrowAddress, 1)
    expect(first.alreadyRecorded).toBe(false)
    const retry = await recordCompletionOnChain(escrowAddress, 1)
    expect(retry.alreadyRecorded).toBe(true)

    const account = await readChallengeAccount(escrowAddress)
    expect(account!.completed).toEqual([true, false])
  }, 120_000)

  it('refuses to forfeit a completed day or a day that is still open', async () => {
    await expectProgramError(forfeitDaysOnChain(escrowAddress, [1]), ESCROW_ERROR_CODES.AlreadyCompleted)
    await expectProgramError(forfeitDaysOnChain(escrowAddress, [2]), ESCROW_ERROR_CODES.DayStillOpen)
  }, 120_000)

  it('pays the completed day to the user on claim', async () => {
    const before = await connection!.getBalance(user.publicKey)
    const claimTx = Transaction.from(
      Buffer.from(
        await prepareUserTransaction('claim', user.publicKey.toBase58(), escrowAddress),
        'base64',
      ),
    )
    claimTx.sign(user)
    const signature = await connection!.sendRawTransaction(claimTx.serialize())
    await connection!.confirmTransaction(signature, 'confirmed')

    const after = await connection!.getBalance(user.publicKey)
    // The user also pays the fee, so the gain is the stake minus a few thousand lamports.
    expect(after - before).toBeGreaterThan(STAKE_LAMPORTS - 20_000)

    const account = await readChallengeAccount(escrowAddress)
    expect(account!.claimed).toEqual([true, false])
    expect(isFullyResolved(account!)).toBe(false)
  }, 120_000)
})
