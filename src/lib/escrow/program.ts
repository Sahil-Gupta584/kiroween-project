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

const CONFIG_SEED = new TextEncoder().encode('config')
const CHALLENGE_SEED = new TextEncoder().encode('challenge')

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

export async function initializeConfigInstruction(args: {
  programId: PublicKey
  admin: PublicKey
  verifier: PublicKey
  treasury: PublicKey
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: findConfigAddress(args.programId), isSigner: false, isWritable: true },
      { pubkey: args.admin, isSigner: true, isWritable: true },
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
  challengeId: Uint8Array
  dailyStakeLamports: bigint
  totalDays: number
  day1DeadlineUnix: bigint
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      {
        pubkey: findChallengeAddress(args.programId, args.user, args.challengeId),
        isSigner: false,
        isWritable: true,
      },
      { pubkey: args.user, isSigner: true, isWritable: true },
      { pubkey: findConfigAddress(args.programId), isSigner: false, isWritable: false },
      { pubkey: args.verifier, isSigner: true, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      await encodeInstruction(
        'create_challenge',
        encodeCreateChallengeArgs({
          challengeId: args.challengeId,
          dailyStakeLamports: args.dailyStakeLamports,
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

export async function claimInstruction(args: {
  programId: PublicKey
  challenge: PublicKey
  user: PublicKey
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: args.challenge, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
    ],
    data: Buffer.from(await encodeInstruction('claim')),
  })
}

export async function forfeitDayInstruction(args: {
  programId: PublicKey
  challenge: PublicKey
  treasury: PublicKey
  caller: PublicKey
  day: number
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: args.challenge, isSigner: false, isWritable: true },
      { pubkey: findConfigAddress(args.programId), isSigner: false, isWritable: false },
      { pubkey: args.treasury, isSigner: false, isWritable: true },
      { pubkey: args.caller, isSigner: true, isWritable: false },
    ],
    data: Buffer.from(await encodeInstruction('forfeit_day', encodeDayArg(args.day))),
  })
}

export async function closeChallengeInstruction(args: {
  programId: PublicKey
  challenge: PublicKey
  user: PublicKey
}): Promise<TransactionInstruction> {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      { pubkey: args.challenge, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
    ],
    data: Buffer.from(await encodeInstruction('close_challenge')),
  })
}
