import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import {
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import {
  ESCROW_ERROR_CODES,
  USDC_DECIMALS,
  UNITS_PER_DOLLAR,
  escrowErrorCode,
  isFullyResolved,
  summarizeEscrow,
} from './codec'
import {
  TOKEN_PROGRAM_ID,
  associatedTokenAddress,
  createAssociatedTokenAccountIdempotentInstruction,
} from './program'
import {
  escrowConnection,
  excuseDayOnChain,
  forfeitDaysOnChain,
  prepareDepositTransaction,
  prepareUserTransaction,
  readChallengeAccount,
  readEscrowConfig,
  readTokenBalanceUnits,
  recordCompletionOnChain,
  submitDepositTransaction,
  submitUserTransaction,
} from './escrow.server'

// Runs against the deployed devnet program. The verifier funds a throwaway user with 2 devnet
// USDC and pays every fee, so the user never holds SOL, exactly like a real Phantom user.
// Opt in with: ESCROW_DEVNET=1 npx dotenv -e .env -- npx vitest run src/lib/escrow/devnet
const enabled = process.env.ESCROW_DEVNET === '1'
const STAKE_UNITS = 1 * UNITS_PER_DOLLAR
const TOTAL_DAYS = 2

function verifierFromEnv(): Keypair {
  const secret = JSON.parse(process.env.SOLANA_VERIFIER_SECRET_KEY ?? '[]') as number[]
  return Keypair.fromSecretKey(Uint8Array.from(secret))
}

// SPL Token TransferChecked (instruction 12): amount u64 LE, then decimals.
function transferCheckedInstruction(args: {
  source: PublicKey
  mint: PublicKey
  destination: PublicKey
  owner: PublicKey
  amount: number
}): TransactionInstruction {
  const data = Buffer.alloc(10)
  data.writeUInt8(12, 0)
  data.writeBigUInt64LE(BigInt(args.amount), 1)
  data.writeUInt8(USDC_DECIMALS, 9)
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: args.source, isSigner: false, isWritable: true },
      { pubkey: args.mint, isSigner: false, isWritable: false },
      { pubkey: args.destination, isSigner: false, isWritable: true },
      { pubkey: args.owner, isSigner: true, isWritable: false },
    ],
    data,
  })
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

// What Phantom's signTransaction returns: the user's signature only.
function signAsWallet(transactionBase64: string, wallet: Keypair): string {
  const transaction = Transaction.from(Buffer.from(transactionBase64, 'base64'))
  transaction.partialSign(wallet)
  return transaction
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString('base64')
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

  it('deposits USDC through the prepare → wallet sign → verifier co-sign path', async () => {
    const verifier = verifierFromEnv()
    const mint = new PublicKey((await readEscrowConfig()).mint)
    const userToken = associatedTokenAddress(user.publicKey, mint)
    const funding = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction({
        payer: verifier.publicKey,
        owner: user.publicKey,
        mint,
      }),
      transferCheckedInstruction({
        source: associatedTokenAddress(verifier.publicKey, mint),
        mint,
        destination: userToken,
        owner: verifier.publicKey,
        amount: STAKE_UNITS * TOTAL_DAYS,
      }),
    )
    await sendAndConfirmTransaction(connection!, funding, [verifier])

    const prepared = await prepareDepositTransaction({
      walletAddress: user.publicKey.toBase58(),
      challengeId,
      dailyStakeUnits: STAKE_UNITS,
      totalDays: TOTAL_DAYS,
      day1Deadline: new Date(Date.now() + 60 * 60 * 1000),
    })
    escrowAddress = prepared.escrowAddress
    await submitDepositTransaction(
      signAsWallet(prepared.transactionBase64, user),
      prepared.instructionsHash,
    )

    const account = await readChallengeAccount(escrowAddress)
    expect(account).not.toBeNull()
    expect(new PublicKey(account!.user).toBase58()).toBe(user.publicKey.toBase58())
    expect(account!.totalDays).toBe(TOTAL_DAYS)
    expect(account!.dailyStakeUnits).toBe(BigInt(STAKE_UNITS))
    expect(summarizeEscrow(account!).heldUnits).toBe(STAKE_UNITS * TOTAL_DAYS)
    expect(await readTokenBalanceUnits(user.publicKey.toBase58())).toBe(0)
    expect(await connection!.getBalance(user.publicKey)).toBe(0)
  }, 120_000)

  it('refuses to prepare a deposit the wallet cannot cover', async () => {
    await expect(
      prepareDepositTransaction({
        walletAddress: user.publicKey.toBase58(),
        challengeId: randomUUID(),
        dailyStakeUnits: STAKE_UNITS,
        totalDays: 1,
        day1Deadline: new Date(Date.now() + 60 * 60 * 1000),
      }),
    ).rejects.toThrow(/faucet/)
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

  it('excuses a sick day once, and refuses to excuse a completed day', async () => {
    const first = await excuseDayOnChain(escrowAddress, 2)
    expect(first.alreadyExcused).toBe(false)
    const retry = await excuseDayOnChain(escrowAddress, 2)
    expect(retry.alreadyExcused).toBe(true)
    await expectProgramError(excuseDayOnChain(escrowAddress, 1), ESCROW_ERROR_CODES.AlreadyCompleted)
    await expectProgramError(forfeitDaysOnChain(escrowAddress, [2]), ESCROW_ERROR_CODES.AlreadyExcused)

    const account = await readChallengeAccount(escrowAddress)
    expect(account!.excused).toEqual([false, true])
    expect(summarizeEscrow(account!).claimableDays).toBe(2)
  }, 120_000)

  it('rejects a claim signed for a different message than the server prepared', async () => {
    const prepared = await prepareUserTransaction('claim', user.publicKey.toBase58(), escrowAddress)
    const other = await prepareUserTransaction('claim', user.publicKey.toBase58(), escrowAddress)
    await expect(
      submitUserTransaction(signAsWallet(other.transactionBase64, user), `${prepared.actionToken}x`),
    ).rejects.toThrow()
  }, 60_000)

  it('pays the completed and the sick day to the user on claim, with the verifier paying the fee', async () => {
    const prepared = await prepareUserTransaction('claim', user.publicKey.toBase58(), escrowAddress)
    await submitUserTransaction(signAsWallet(prepared.transactionBase64, user), prepared.actionToken)

    expect(await readTokenBalanceUnits(user.publicKey.toBase58())).toBe(STAKE_UNITS * TOTAL_DAYS)
    const account = await readChallengeAccount(escrowAddress)
    expect(account!.claimed).toEqual([true, true])
    expect(isFullyResolved(account!)).toBe(true)
  }, 120_000)

  it('closes the settled challenge and returns the rent to the verifier', async () => {
    const prepared = await prepareUserTransaction('close', user.publicKey.toBase58(), escrowAddress)
    await submitUserTransaction(signAsWallet(prepared.transactionBase64, user), prepared.actionToken)
    expect(await readChallengeAccount(escrowAddress)).toBeNull()
  }, 120_000)
})
