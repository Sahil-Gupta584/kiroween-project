import { createHmac, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js'
import { env } from '#/lib/env'
import {
  CONFIG_ACCOUNT_SIZE,
  ESCROW_ERROR_CODES,
  UNITS_PER_DOLLAR,
  decodeChallengeAccount,
  decodeConfigAccount,
  escrowErrorCode,
  uuidToBytes,
} from './codec'
import type { EscrowChallengeAccount, EscrowConfigAccount } from './codec'
import { checkCosignable, instructionsHash } from './cosign-policy'
import {
  associatedTokenAddress,
  claimInstruction,
  closeChallengeInstruction,
  createChallengeInstruction,
  excuseDayInstruction,
  findChallengeAddress,
  findConfigAddress,
  forfeitDayInstruction,
  recordCompletionInstruction,
} from './program'

// Server-only. Holds the verifier key, which decides which days count as completed and pays every
// transaction fee, so users only ever need USDC.

const FORFEITS_PER_TRANSACTION = 4
export const USDC_FAUCET_URL = 'https://faucet.circle.com'

let cachedConnection: Connection | null = null
let cachedVerifier: Keypair | null = null
let cachedConfig: EscrowConfigAccount | null = null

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

// The config only changes through update_config, so one read per server process is enough.
export async function readEscrowConfig(): Promise<EscrowConfigAccount> {
  if (cachedConfig) return cachedConfig
  const programId = escrowProgramId()
  const address = findConfigAddress(programId)
  const info = await escrowConnection().getAccountInfo(address)
  if (!info) {
    throw new Error(
      `No escrow config at ${address.toBase58()} for program ${programId.toBase58()}. Check ` +
        'SOLANA_PROGRAM_ID and restart the server, or run scripts/init-escrow-config.mjs.',
    )
  }
  // A closed program's config account outlives it, so an old SOLANA_PROGRAM_ID still finds one
  // but with the old, shorter layout.
  if (info.data.length < CONFIG_ACCOUNT_SIZE) {
    throw new Error(
      `The escrow config for program ${programId.toBase58()} has an outdated layout ` +
        `(${info.data.length} bytes, expected ${CONFIG_ACCOUNT_SIZE}). SOLANA_PROGRAM_ID points ` +
        'at an old deployment; update it and restart the server.',
    )
  }
  cachedConfig = await decodeConfigAccount(new Uint8Array(info.data))
  return cachedConfig
}

async function stakeMint(): Promise<PublicKey> {
  return new PublicKey((await readEscrowConfig()).mint)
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

// The wallet's stake-token balance in base units; 0 when it has never held the token.
export async function readTokenBalanceUnits(walletAddress: string): Promise<number> {
  const account = associatedTokenAddress(new PublicKey(walletAddress), await stakeMint())
  try {
    const balance = await escrowConnection().getTokenAccountBalance(account)
    return Number(balance.value.amount)
  } catch (error) {
    if (/could not find account|Invalid param/i.test(String(error))) return 0
    throw error
  }
}

async function newVerifierPaidTransaction(): Promise<Transaction> {
  const { blockhash, lastValidBlockHeight } = await escrowConnection().getLatestBlockhash()
  return new Transaction({ feePayer: verifierKeypair().publicKey, blockhash, lastValidBlockHeight })
}

function serializeUnsigned(transaction: Transaction): string {
  return transaction
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString('base64')
}

// Adds the verifier's signature to a transaction the user has signed and submits it. See
// cosign-policy.ts for what the wallet may have changed; anything else is refused, otherwise
// anyone could make the verifier pay for, or co-sign, a transaction of their choosing.
async function cosignAndSend(signedBase64: string, expectedInstructionsHash: string): Promise<string> {
  const transaction = Transaction.from(Buffer.from(signedBase64, 'base64'))
  const verifier = verifierKeypair()
  const check = checkCosignable(transaction, verifier.publicKey, expectedInstructionsHash)
  if (!check.ok) {
    throw new Error(`The server will not co-sign this transaction: ${check.reason}.`)
  }
  transaction.partialSign(verifier)
  if (!transaction.verifySignatures()) {
    throw new Error('The transaction is missing a valid wallet signature.')
  }
  const signature = await escrowConnection().sendRawTransaction(transaction.serialize())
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

export type PreparedDeposit = {
  transactionBase64: string
  // Stored with the challenge and checked on submit (see cosign-policy.ts).
  instructionsHash: string
  escrowAddress: string
}

// Builds the deposit for the user's wallet to sign. The wallet signs first because Phantom may
// modify a transaction it signs, which would invalidate an earlier verifier signature.
export async function prepareDepositTransaction(args: {
  walletAddress: string
  challengeId: string
  dailyStakeUnits: number
  totalDays: number
  day1Deadline: Date
}): Promise<PreparedDeposit> {
  const programId = escrowProgramId()
  const user = new PublicKey(args.walletAddress)
  const mint = await stakeMint()
  const challengeId = uuidToBytes(args.challengeId)

  const needed = args.dailyStakeUnits * args.totalDays
  const balance = await readTokenBalanceUnits(args.walletAddress)
  if (balance < needed) {
    throw new Error(
      `This wallet has $${(balance / UNITS_PER_DOLLAR).toFixed(2)} devnet USDC and the deposit is ` +
        `$${needed / UNITS_PER_DOLLAR}. Get free devnet USDC at ${USDC_FAUCET_URL} (choose Solana Devnet).`,
    )
  }

  const transaction = (await newVerifierPaidTransaction()).add(
    await createChallengeInstruction({
      programId,
      user,
      verifier: verifierKeypair().publicKey,
      mint,
      challengeId,
      dailyStakeUnits: BigInt(args.dailyStakeUnits),
      totalDays: args.totalDays,
      day1DeadlineUnix: BigInt(Math.floor(args.day1Deadline.getTime() / 1000)),
    }),
  )

  return {
    transactionBase64: serializeUnsigned(transaction),
    instructionsHash: instructionsHash(transaction.instructions),
    escrowAddress: findChallengeAddress(programId, user, challengeId).toBase58(),
  }
}

export async function submitDepositTransaction(
  signedBase64: string,
  expectedInstructionsHash: string,
): Promise<string> {
  return cosignAndSend(signedBase64, expectedInstructionsHash)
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

export async function excuseDayOnChain(
  escrowAddress: string,
  day: number,
): Promise<{ signature: string | null; alreadyExcused: boolean }> {
  const instruction = await excuseDayInstruction({
    programId: escrowProgramId(),
    challenge: new PublicKey(escrowAddress),
    verifier: verifierKeypair().publicKey,
    day,
  })
  try {
    const signature = await sendAsVerifier(new Transaction().add(instruction))
    return { signature, alreadyExcused: false }
  } catch (error) {
    // A retry after the chain write succeeded but the database write failed.
    if (escrowErrorCode(error) === ESCROW_ERROR_CODES.AlreadyExcused) {
      return { signature: null, alreadyExcused: true }
    }
    throw error
  }
}

// Sweeps lapsed days to the treasury's USDC account. The program sends the stake to the
// configured treasury regardless of who submits.
export async function forfeitDaysOnChain(escrowAddress: string, days: number[]): Promise<string[]> {
  if (days.length === 0) return []
  const programId = escrowProgramId()
  const config = await readEscrowConfig()
  const treasury = new PublicKey(config.treasury)
  const mint = new PublicKey(config.mint)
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
          mint,
          caller,
          day,
        }),
      )
    }
    signatures.push(await sendAsVerifier(transaction))
  }
  return signatures
}

// A signed receipt for a prepared claim/close. The server keeps no state between preparing and
// submitting, so it signs the instructions hash it built and checks the receipt on submit.
function actionToken(hash: string): string {
  const mac = createHmac('sha256', env.BETTER_AUTH_SECRET).update(`escrow-action:${hash}`).digest('hex')
  return `${hash}.${mac}`
}

function hashFromActionToken(token: string): string {
  const [hash, mac] = token.split('.')
  if (!hash || !mac || !env.BETTER_AUTH_SECRET) throw new Error('Invalid escrow action token.')
  const expected = actionToken(hash).split('.')[1]
  const valid =
    expected.length === mac.length && timingSafeEqual(Buffer.from(expected), Buffer.from(mac))
  if (!valid) throw new Error('Invalid escrow action token.')
  return hash
}

// Claim or close, for the user's wallet to sign; the verifier pays the fee on submit.
export async function prepareUserTransaction(
  kind: 'claim' | 'close',
  walletAddress: string,
  escrowAddress: string,
): Promise<{ transactionBase64: string; actionToken: string }> {
  if (!env.BETTER_AUTH_SECRET) throw new Error('BETTER_AUTH_SECRET is not set.')
  const programId = escrowProgramId()
  const user = new PublicKey(walletAddress)
  const challenge = new PublicKey(escrowAddress)

  let instruction
  if (kind === 'claim') {
    instruction = await claimInstruction({ programId, challenge, user, mint: await stakeMint() })
  } else {
    const account = await readChallengeAccount(escrowAddress)
    if (!account) throw new Error('The escrow account is already closed.')
    instruction = await closeChallengeInstruction({
      programId,
      challenge,
      user,
      rentPayer: new PublicKey(account.rentPayer),
    })
  }

  const transaction = (await newVerifierPaidTransaction()).add(instruction)
  return {
    transactionBase64: serializeUnsigned(transaction),
    actionToken: actionToken(instructionsHash(transaction.instructions)),
  }
}

export async function submitUserTransaction(
  signedBase64: string,
  token: string,
): Promise<string> {
  return cosignAndSend(signedBase64, hashFromActionToken(token))
}
