import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js'
import { env } from '#/lib/env'
import {
  ESCROW_ERROR_CODES,
  decodeChallengeAccount,
  decodeConfigAccount,
  escrowErrorCode,
  uuidToBytes,
} from './codec'
import type { EscrowChallengeAccount, EscrowConfigAccount } from './codec'
import {
  claimInstruction,
  closeChallengeInstruction,
  createChallengeInstruction,
  findChallengeAddress,
  findConfigAddress,
  forfeitDayInstruction,
  recordCompletionInstruction,
} from './program'

// Server-only. Holds the verifier key, which decides which days count as completed.

const FORFEITS_PER_TRANSACTION = 6

let cachedConnection: Connection | null = null
let cachedVerifier: Keypair | null = null

export function escrowConnection(): Connection {
  cachedConnection ??= new Connection(env.SOLANA_RPC_URL, 'confirmed')
  return cachedConnection
}

export function escrowProgramId(): PublicKey {
  if (!env.SOLANA_PROGRAM_ID) throw new Error('SOLANA_PROGRAM_ID is not set.')
  return new PublicKey(env.SOLANA_PROGRAM_ID)
}

function verifierKeypair(): Keypair {
  if (cachedVerifier) return cachedVerifier
  if (!env.SOLANA_VERIFIER_SECRET_KEY) throw new Error('SOLANA_VERIFIER_SECRET_KEY is not set.')
  let secret: unknown
  try {
    secret = JSON.parse(env.SOLANA_VERIFIER_SECRET_KEY)
  } catch {
    throw new Error('SOLANA_VERIFIER_SECRET_KEY must be the JSON byte array from solana-keygen.')
  }
  if (!Array.isArray(secret) || secret.length !== 64) {
    throw new Error('SOLANA_VERIFIER_SECRET_KEY must contain 64 bytes.')
  }
  cachedVerifier = Keypair.fromSecretKey(Uint8Array.from(secret as number[]))
  return cachedVerifier
}

export function escrowAddressFor(walletAddress: string, challengeId: string): PublicKey {
  return findChallengeAddress(
    escrowProgramId(),
    new PublicKey(walletAddress),
    uuidToBytes(challengeId),
  )
}

export async function readEscrowConfig(): Promise<EscrowConfigAccount> {
  const info = await escrowConnection().getAccountInfo(findConfigAddress(escrowProgramId()))
  if (!info) throw new Error('The escrow program config is not initialized on this cluster.')
  return decodeConfigAccount(new Uint8Array(info.data))
}

export async function readChallengeAccount(
  escrowAddress: string,
): Promise<EscrowChallengeAccount | null> {
  const info = await escrowConnection().getAccountInfo(new PublicKey(escrowAddress))
  if (!info) return null
  if (!info.owner.equals(escrowProgramId())) {
    throw new Error(`Account ${escrowAddress} is not owned by the escrow program.`)
  }
  return decodeChallengeAccount(new Uint8Array(info.data))
}

function messageHash(transaction: Transaction): string {
  return createHash('sha256').update(transaction.serializeMessage()).digest('hex')
}

export type PreparedDeposit = {
  transactionBase64: string
  messageHash: string
  escrowAddress: string
}

// Builds the deposit transaction for the user's wallet to sign. The verifier signs only after the
// user, because Phantom may modify a transaction it signs and would invalidate earlier signatures.
export async function prepareDepositTransaction(args: {
  walletAddress: string
  challengeId: string
  dailyStakeLamports: number
  totalDays: number
  day1Deadline: Date
}): Promise<PreparedDeposit> {
  const programId = escrowProgramId()
  const user = new PublicKey(args.walletAddress)
  const challengeId = uuidToBytes(args.challengeId)
  const instruction = await createChallengeInstruction({
    programId,
    user,
    verifier: verifierKeypair().publicKey,
    challengeId,
    dailyStakeLamports: BigInt(args.dailyStakeLamports),
    totalDays: args.totalDays,
    day1DeadlineUnix: BigInt(Math.floor(args.day1Deadline.getTime() / 1000)),
  })

  const { blockhash, lastValidBlockHeight } = await escrowConnection().getLatestBlockhash()
  const transaction = new Transaction({ feePayer: user, blockhash, lastValidBlockHeight }).add(
    instruction,
  )

  return {
    transactionBase64: transaction
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString('base64'),
    messageHash: messageHash(transaction),
    escrowAddress: findChallengeAddress(programId, user, challengeId).toBase58(),
  }
}

// Adds the verifier signature to a user-signed deposit and submits it. Rejects any transaction
// whose message differs from the one the server prepared.
export async function submitDepositTransaction(
  signedBase64: string,
  expectedMessageHash: string,
): Promise<string> {
  const transaction = Transaction.from(Buffer.from(signedBase64, 'base64'))
  if (messageHash(transaction) !== expectedMessageHash) {
    throw new Error('The signed deposit does not match the prepared transaction.')
  }
  transaction.partialSign(verifierKeypair())
  if (!transaction.verifySignatures()) {
    throw new Error('The deposit is missing a valid wallet signature.')
  }
  const connection = escrowConnection()
  const signature = await connection.sendRawTransaction(transaction.serialize())
  await confirmSignature(signature)
  return signature
}

export async function confirmSignature(signature: string): Promise<void> {
  const connection = escrowConnection()
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash()
  const result = await connection.confirmTransaction(
    { signature, blockhash, lastValidBlockHeight },
    'confirmed',
  )
  if (result.value.err) {
    throw new Error(`Transaction ${signature} failed: ${JSON.stringify(result.value.err)}`)
  }
}

async function sendAsVerifier(transaction: Transaction): Promise<string> {
  const connection = escrowConnection()
  const verifier = verifierKeypair()
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash()
  transaction.feePayer = verifier.publicKey
  transaction.recentBlockhash = blockhash
  transaction.lastValidBlockHeight = lastValidBlockHeight
  transaction.sign(verifier)
  const signature = await connection.sendRawTransaction(transaction.serialize())
  const result = await connection.confirmTransaction(
    { signature, blockhash, lastValidBlockHeight },
    'confirmed',
  )
  if (result.value.err) {
    throw new Error(`Transaction ${signature} failed: ${JSON.stringify(result.value.err)}`)
  }
  return signature
}

export async function recordCompletionOnChain(
  escrowAddress: string,
  day: number,
): Promise<{ signature: string | null; alreadyRecorded: boolean }> {
  const instruction = await recordCompletionInstruction({
    programId: escrowProgramId(),
    challenge: new PublicKey(escrowAddress),
    verifier: verifierKeypair().publicKey,
    day,
  })
  try {
    const signature = await sendAsVerifier(new Transaction().add(instruction))
    return { signature, alreadyRecorded: false }
  } catch (error) {
    // A retry after the chain write succeeded but the database write failed.
    if (escrowErrorCode(error) === ESCROW_ERROR_CODES.AlreadyCompleted) {
      return { signature: null, alreadyRecorded: true }
    }
    throw error
  }
}

// Sweeps lapsed days to the treasury. The verifier pays the fees; the program sends the stake to
// the configured treasury regardless of who submits.
export async function forfeitDaysOnChain(escrowAddress: string, days: number[]): Promise<string[]> {
  if (days.length === 0) return []
  const programId = escrowProgramId()
  const config = await readEscrowConfig()
  const treasury = new PublicKey(config.treasury)
  const caller = verifierKeypair().publicKey
  const signatures: string[] = []

  for (let start = 0; start < days.length; start += FORFEITS_PER_TRANSACTION) {
    const transaction = new Transaction()
    for (const day of days.slice(start, start + FORFEITS_PER_TRANSACTION)) {
      transaction.add(
        await forfeitDayInstruction({
          programId,
          challenge: new PublicKey(escrowAddress),
          treasury,
          caller,
          day,
        }),
      )
    }
    signatures.push(await sendAsVerifier(transaction))
  }
  return signatures
}

// Unsigned transactions the user's wallet signs and sends (claim payouts, close the account).
export async function prepareUserTransaction(
  kind: 'claim' | 'close',
  walletAddress: string,
  escrowAddress: string,
): Promise<string> {
  const programId = escrowProgramId()
  const user = new PublicKey(walletAddress)
  const challenge = new PublicKey(escrowAddress)
  const instruction =
    kind === 'claim'
      ? await claimInstruction({ programId, challenge, user })
      : await closeChallengeInstruction({ programId, challenge, user })
  const { blockhash, lastValidBlockHeight } = await escrowConnection().getLatestBlockhash()
  return new Transaction({ feePayer: user, blockhash, lastValidBlockHeight })
    .add(instruction)
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString('base64')
}
