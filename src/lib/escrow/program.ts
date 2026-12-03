// The npm `buffer` polyfill, not `node:buffer`: this module also runs in the browser.
// eslint-disable-next-line node/prefer-node-protocol
import { Buffer } from 'buffer'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import {
  encodeConfigArgs,
  encodeCreateChallengeArgs,
  encodeDayArg,
  encodeInstruction,
} from './codec'

// Account order in each instruction must match the field order of its Anchor `Accounts` struct.

export const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey(
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
)

const CONFIG_SEED = new TextEncoder().encode('config')
const CHALLENGE_SEED = new TextEncoder().encode('challenge')
const VAULT_SEED = new TextEncoder().encode('vault')

export function findConfigAddress(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([CONFIG_SEED], programId)[0]
}

export function findChallengeAddress(
  programId: PublicKey,
  user: PublicKey,
  challengeId: Uint8Array,
): PublicKey {
  return PublicKey.findProgramAddressSync([CHALLENGE_SEED, user.toBytes(), challengeId], programId)[0]
}

export function findVaultAddress(programId: PublicKey, challenge: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([VAULT_SEED, challenge.toBytes()], programId)[0]
}

// The wallet's associated token account for a mint (where Phantom and faucets put USDC).
export function associatedTokenAddress(owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [owner.toBytes(), TOKEN_PROGRAM_ID.toBytes(), mint.toBytes()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  )[0]
}

// Associated Token Program "CreateIdempotent": creates the account, or does nothing if it exists.
export function createAssociatedTokenAccountIdempotentInstruction(args: {
  payer: PublicKey
  owner: PublicKey
  mint: PublicKey
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: args.payer, isSigner: true, isWritable: true },
      { pubkey: associatedTokenAddress(args.owner, args.mint), isSigner: false, isWritable: true },
      { pubkey: args.owner, isSigner: false, isWritable: false },
      { pubkey: args.mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  })
}

export async function initializeConfigInstruction(args: {
  programId: PublicKey
  admin: PublicKey
  verifier: PublicKey
  treasury: PublicKey
  mint: PublicKey
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: findConfigAddress(args.programId), isSigner: false, isWritable: true },
      { pubkey: args.admin, isSigner: true, isWritable: true },
      { pubkey: args.mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      await encodeInstruction(
        'initialize_config',
        encodeConfigArgs(args.verifier.toBytes(), args.treasury.toBytes()),
      ),
    ),
  })
}

export async function createChallengeInstruction(args: {
  programId: PublicKey
  user: PublicKey
  verifier: PublicKey
  mint: PublicKey
  challengeId: Uint8Array
  dailyStakeUnits: bigint
  totalDays: number
  day1DeadlineUnix: bigint
}): Promise<TransactionInstruction> {
  const challenge = findChallengeAddress(args.programId, args.user, args.challengeId)
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: challenge, isSigner: false, isWritable: true },
      { pubkey: findVaultAddress(args.programId, challenge), isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: false },
      {
        pubkey: associatedTokenAddress(args.user, args.mint),
        isSigner: false,
        isWritable: true,
      },
      { pubkey: findConfigAddress(args.programId), isSigner: false, isWritable: false },
      { pubkey: args.mint, isSigner: false, isWritable: false },
      { pubkey: args.verifier, isSigner: true, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      await encodeInstruction(
        'create_challenge',
        encodeCreateChallengeArgs({
          challengeId: args.challengeId,
          dailyStakeUnits: args.dailyStakeUnits,
          totalDays: args.totalDays,
          day1DeadlineUnix: args.day1DeadlineUnix,
        }),
      ),
    ),
  })
}

export async function recordCompletionInstruction(args: {
  programId: PublicKey
  challenge: PublicKey
  verifier: PublicKey
  day: number
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: args.challenge, isSigner: false, isWritable: true },
      { pubkey: findConfigAddress(args.programId), isSigner: false, isWritable: false },
      { pubkey: args.verifier, isSigner: true, isWritable: false },
    ],
    data: Buffer.from(await encodeInstruction('record_completion', encodeDayArg(args.day))),
  })
}

// Same accounts as record_completion (the program reuses its account struct).
export async function excuseDayInstruction(args: {
  programId: PublicKey
  challenge: PublicKey
  verifier: PublicKey
  day: number
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: args.challenge, isSigner: false, isWritable: true },
      { pubkey: findConfigAddress(args.programId), isSigner: false, isWritable: false },
      { pubkey: args.verifier, isSigner: true, isWritable: false },
    ],
    data: Buffer.from(await encodeInstruction('excuse_day', encodeDayArg(args.day))),
  })
}

export async function claimInstruction(args: {
  programId: PublicKey
  challenge: PublicKey
  user: PublicKey
  mint: PublicKey
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: args.challenge, isSigner: false, isWritable: true },
      {
        pubkey: findVaultAddress(args.programId, args.challenge),
        isSigner: false,
        isWritable: true,
      },
      { pubkey: args.user, isSigner: true, isWritable: false },
      {
        pubkey: associatedTokenAddress(args.user, args.mint),
        isSigner: false,
        isWritable: true,
      },
      { pubkey: args.mint, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(await encodeInstruction('claim')),
  })
}

export async function forfeitDayInstruction(args: {
  programId: PublicKey
  challenge: PublicKey
  treasury: PublicKey
  mint: PublicKey
  caller: PublicKey
  day: number
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: args.challenge, isSigner: false, isWritable: true },
      {
        pubkey: findVaultAddress(args.programId, args.challenge),
        isSigner: false,
        isWritable: true,
      },
      { pubkey: findConfigAddress(args.programId), isSigner: false, isWritable: false },
      {
        pubkey: associatedTokenAddress(args.treasury, args.mint),
        isSigner: false,
        isWritable: true,
      },
      { pubkey: args.mint, isSigner: false, isWritable: false },
      { pubkey: args.caller, isSigner: true, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(await encodeInstruction('forfeit_day', encodeDayArg(args.day))),
  })
}

export async function closeChallengeInstruction(args: {
  programId: PublicKey
  challenge: PublicKey
  user: PublicKey
  rentPayer: PublicKey
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: args.challenge, isSigner: false, isWritable: true },
      {
        pubkey: findVaultAddress(args.programId, args.challenge),
        isSigner: false,
        isWritable: true,
      },
      { pubkey: args.user, isSigner: true, isWritable: false },
      { pubkey: args.rentPayer, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(await encodeInstruction('close_challenge')),
  })
}
