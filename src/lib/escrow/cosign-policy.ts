import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { ComputeBudgetProgram, PublicKey } from '@solana/web3.js'
import type { Transaction, TransactionInstruction } from '@solana/web3.js'

// Decides whether the verifier may co-sign (and so pay for) a transaction the user's wallet has
// signed. The server keeps no copy of the transaction it prepared. It keeps a hash of the escrow
// instructions it built and checks the signed transaction against that.
//
// An exact message match is not possible: Phantom may change a transaction while signing it. It
// can add compute-budget (priority fee) instructions and Lighthouse assertion instructions that
// make the transaction fail if balances change unexpectedly. Anything else added, removed or
// changed is rejected, so a client can't make the verifier pay for or sign something else.

// Lighthouse: assertion-only program that Phantom adds to protect the user.
const LIGHTHOUSE_PROGRAM_ID = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95')

// The verifier pays the priority fee, so it's capped: 1,400,000 CU × 1,000,000 micro-lamports
// is at most 0.0014 SOL per transaction.
const MAX_COMPUTE_UNIT_LIMIT = 1_400_000
const MAX_MICRO_LAMPORTS_PER_CU = 1_000_000n

const SET_COMPUTE_UNIT_LIMIT = 2
const SET_COMPUTE_UNIT_PRICE = 3
const SET_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 4

// Account flags are left out on purpose: when a legacy transaction is decoded, each account's
// signer/writable flags come from the whole message, so an added instruction can change the
// flags seen on ours without changing what ours does.
export function instructionsHash(instructions: TransactionInstruction[]): string {
  const hash = createHash('sha256')
  for (const instruction of instructions) {
    hash.update(instruction.programId.toBuffer())
    hash.update(Buffer.from([instruction.keys.length]))
    for (const key of instruction.keys) hash.update(key.pubkey.toBuffer())
    const length = Buffer.alloc(4)
    length.writeUInt32LE(instruction.data.length)
    hash.update(length)
    hash.update(instruction.data)
  }
  return hash.digest('hex')
}

function allowedComputeBudgetInstruction(instruction: TransactionInstruction): boolean {
  const data = instruction.data
  if (instruction.keys.length !== 0 || data.length === 0) return false
  switch (data[0]) {
    case SET_COMPUTE_UNIT_LIMIT:
      return data.length === 5 && data.readUInt32LE(1) <= MAX_COMPUTE_UNIT_LIMIT
    case SET_COMPUTE_UNIT_PRICE:
      return data.length === 9 && data.readBigUInt64LE(1) <= MAX_MICRO_LAMPORTS_PER_CU
    case SET_LOADED_ACCOUNTS_DATA_SIZE_LIMIT:
      return data.length === 5
    default:
      return false
  }
}

function isWalletAddedInstruction(instruction: TransactionInstruction, verifier: PublicKey): boolean {
  if (instruction.programId.equals(ComputeBudgetProgram.programId)) {
    return allowedComputeBudgetInstruction(instruction)
  }
  if (instruction.programId.equals(LIGHTHOUSE_PROGRAM_ID)) {
    // The verifier is a signer of the whole transaction; an added instruction must not be able
    // to use that signature.
    return !instruction.keys.some((key) => key.pubkey.equals(verifier))
  }
  return false
}

export type CosignCheck = { ok: true } | { ok: false; reason: string }

export function checkCosignable(
  transaction: Transaction,
  verifier: PublicKey,
  expectedInstructionsHash: string,
): CosignCheck {
  if (!transaction.feePayer?.equals(verifier)) {
    return { ok: false, reason: 'the fee payer is not the verifier' }
  }
  const escrowInstructions: TransactionInstruction[] = []
  for (const instruction of transaction.instructions) {
    if (instruction.programId.equals(ComputeBudgetProgram.programId)) {
      if (!allowedComputeBudgetInstruction(instruction)) {
        return { ok: false, reason: 'it sets a compute budget or priority fee above the limit' }
      }
      continue
    }
    if (isWalletAddedInstruction(instruction, verifier)) continue
    escrowInstructions.push(instruction)
  }
  if (instructionsHash(escrowInstructions) !== expectedInstructionsHash) {
    return { ok: false, reason: 'its instructions differ from the ones the server prepared' }
  }
  return { ok: true }
}
