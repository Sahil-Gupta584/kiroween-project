import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { checkCosignable, instructionsHash } from './cosign-policy'

const verifier = Keypair.generate()
const user = Keypair.generate()
const programId = Keypair.generate().publicKey
const LIGHTHOUSE = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95')
const BLOCKHASH = '11111111111111111111111111111111'

const escrowInstruction = new TransactionInstruction({
  programId,
  keys: [
    { pubkey: user.publicKey, isSigner: true, isWritable: true },
    { pubkey: verifier.publicKey, isSigner: true, isWritable: true },
  ],
  data: Buffer.from([1, 2, 3]),
})
const expected = instructionsHash([escrowInstruction])

// Encodes, signs as the wallet and decodes again, as the server receives it.
function signedByWallet(...instructions: TransactionInstruction[]): Transaction {
  const transaction = new Transaction({ feePayer: verifier.publicKey, recentBlockhash: BLOCKHASH })
  transaction.add(...instructions)
  transaction.partialSign(user)
  return Transaction.from(
    transaction.serialize({ requireAllSignatures: false, verifySignatures: false }),
  )
}

describe('verifier co-sign policy', () => {
  it('accepts the transaction exactly as prepared', () => {
    expect(checkCosignable(signedByWallet(escrowInstruction), verifier.publicKey, expected)).toEqual(
      { ok: true },
    )
  })

  it('accepts a priority fee and Lighthouse assertions added by the wallet', () => {
    const transaction = signedByWallet(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
      escrowInstruction,
      new TransactionInstruction({
        programId: LIGHTHOUSE,
        keys: [{ pubkey: user.publicKey, isSigner: false, isWritable: false }],
        data: Buffer.from([9, 9]),
      }),
    )
    expect(checkCosignable(transaction, verifier.publicKey, expected)).toEqual({ ok: true })
  })

  it('rejects a transfer out of the verifier wallet', () => {
    const transaction = signedByWallet(
      escrowInstruction,
      SystemProgram.transfer({
        fromPubkey: verifier.publicKey,
        toPubkey: user.publicKey,
        lamports: 1_000_000_000,
      }),
    )
    expect(checkCosignable(transaction, verifier.publicKey, expected).ok).toBe(false)
  })

  it('rejects a changed escrow instruction', () => {
    const changed = new TransactionInstruction({ ...escrowInstruction, data: Buffer.from([1, 2, 4]) })
    expect(checkCosignable(signedByWallet(changed), verifier.publicKey, expected).ok).toBe(false)
  })

  it('rejects a priority fee above the cap, since the verifier pays it', () => {
    const transaction = signedByWallet(
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000_000_000 }),
      escrowInstruction,
    )
    expect(checkCosignable(transaction, verifier.publicKey, expected).ok).toBe(false)
  })

  it('rejects a Lighthouse instruction that references the verifier', () => {
    const transaction = signedByWallet(
      escrowInstruction,
      new TransactionInstruction({
        programId: LIGHTHOUSE,
        keys: [{ pubkey: verifier.publicKey, isSigner: false, isWritable: true }],
        data: Buffer.from([0]),
      }),
    )
    expect(checkCosignable(transaction, verifier.publicKey, expected).ok).toBe(false)
  })

  it('rejects a transaction with a different fee payer', () => {
    const transaction = new Transaction({ feePayer: user.publicKey, recentBlockhash: BLOCKHASH })
    transaction.add(escrowInstruction)
    expect(checkCosignable(transaction, verifier.publicKey, expected).ok).toBe(false)
  })
})
