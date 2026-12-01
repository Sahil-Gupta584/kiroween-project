// Byte layouts of the habit_stakes_escrow program (solana/programs/habit-stakes-escrow/src/lib.rs).
// Anchor prefixes instruction data and account data with an 8-byte discriminator, followed by
// Borsh-encoded fields in declaration order. Encoding by hand keeps the app independent of the
// IDL file, which only exists after the first `anchor build`.

export const BITMAP_LEN = 46
export const MAX_DAYS = 365
export const SECONDS_PER_DAY = 86_400
export const DEADLINE_GRACE_SECONDS = 7_200
export const LAMPORTS_PER_SOL = 1_000_000_000

export const CHALLENGE_ACCOUNT_SIZE = 8 + 32 + 16 + 8 + 2 + 8 + BITMAP_LEN * 3 + 1
export const CONFIG_ACCOUNT_SIZE = 8 + 32 * 3 + 1

// Anchor numbers `#[error_code]` variants from 6000 in declaration order.
export const ESCROW_ERROR_CODES = {
  InvalidDayCount: 6000,
  InvalidStake: 6001,
  DeadlineInPast: 6002,
  DeadlineTooFar: 6003,
  InvalidDay: 6004,
  AlreadyCompleted: 6005,
  AlreadyForfeited: 6006,
  DeadlinePassed: 6007,
  DayStillOpen: 6008,
  NothingToClaim: 6009,
  ChallengeNotFinished: 6010,
  WrongVerifier: 6011,
  WrongTreasury: 6012,
  InsufficientEscrow: 6013,
  Overflow: 6014,
} as const

export type EscrowInstructionName =
  | 'initialize_config'
  | 'update_config'
  | 'create_challenge'
  | 'record_completion'
  | 'claim'
  | 'forfeit_day'
  | 'close_challenge'

export type EscrowChallengeAccount = {
  user: Uint8Array
  challengeId: Uint8Array
  dailyStakeLamports: bigint
  totalDays: number
  day1DeadlineUnix: bigint
  completed: boolean[]
  claimed: boolean[]
  forfeited: boolean[]
  bump: number
}

export type EscrowConfigAccount = {
  admin: Uint8Array
  verifier: Uint8Array
  treasury: Uint8Array
  bump: number
}

async function sha256(text: string): Promise<Uint8Array> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return new Uint8Array(digest)
}

export async function instructionDiscriminator(name: EscrowInstructionName): Promise<Uint8Array> {
  return (await sha256(`global:${name}`)).slice(0, 8)
}

export async function accountDiscriminator(name: 'Challenge' | 'Config'): Promise<Uint8Array> {
  return (await sha256(`account:${name}`)).slice(0, 8)
}

export function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '')
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error(`Not a UUID: ${uuid}`)
  const bytes = new Uint8Array(16)
  for (let index = 0; index < 16; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function u16(value: number): Uint8Array {
  const out = new Uint8Array(2)
  new DataView(out.buffer).setUint16(0, value, true)
  return out
}

function u64(value: bigint): Uint8Array {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, value, true)
  return out
}

function i64(value: bigint): Uint8Array {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigInt64(0, value, true)
  return out
}

export async function encodeInstruction(
  name: EscrowInstructionName,
  args: Uint8Array = new Uint8Array(0),
): Promise<Uint8Array> {
  return concat(await instructionDiscriminator(name), args)
}

export function encodeCreateChallengeArgs(args: {
  challengeId: Uint8Array
  dailyStakeLamports: bigint
  totalDays: number
  day1DeadlineUnix: bigint
}): Uint8Array {
  if (args.challengeId.length !== 16) throw new Error('challengeId must be 16 bytes')
  if (!Number.isInteger(args.totalDays) || args.totalDays < 1 || args.totalDays > MAX_DAYS) {
    throw new Error(`totalDays must be 1–${MAX_DAYS}`)
  }
  if (args.dailyStakeLamports <= 0n) throw new Error('dailyStakeLamports must be positive')
  return concat(
    args.challengeId,
    u64(args.dailyStakeLamports),
    u16(args.totalDays),
    i64(args.day1DeadlineUnix),
  )
}

export function encodeDayArg(day: number): Uint8Array {
  if (!Number.isInteger(day) || day < 1 || day > MAX_DAYS) throw new Error(`Invalid day ${day}`)
  return u16(day)
}

export function encodeConfigArgs(verifier: Uint8Array, treasury: Uint8Array): Uint8Array {
  if (verifier.length !== 32 || treasury.length !== 32) throw new Error('Keys must be 32 bytes')
  return concat(verifier, treasury)
}

function readBitmap(bytes: Uint8Array, totalDays: number): boolean[] {
  return Array.from({ length: totalDays }, (_, index) => (bytes[index >> 3] & (1 << (index & 7))) !== 0)
}

function writeBitmap(days: boolean[]): Uint8Array {
  const bytes = new Uint8Array(BITMAP_LEN)
  days.forEach((set, index) => {
    if (set) bytes[index >> 3] |= 1 << (index & 7)
  })
  return bytes
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}

export async function decodeChallengeAccount(data: Uint8Array): Promise<EscrowChallengeAccount> {
  if (data.length < CHALLENGE_ACCOUNT_SIZE) throw new Error('Challenge account data is too short')
  if (!sameBytes(data.slice(0, 8), await accountDiscriminator('Challenge'))) {
    throw new Error('Account is not a habit-stakes Challenge')
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset = 8
  const user = data.slice(offset, offset + 32)
  offset += 32
  const challengeId = data.slice(offset, offset + 16)
  offset += 16
  const dailyStakeLamports = view.getBigUint64(offset, true)
  offset += 8
  const totalDays = view.getUint16(offset, true)
  offset += 2
  const day1DeadlineUnix = view.getBigInt64(offset, true)
  offset += 8
  const completed = readBitmap(data.slice(offset, offset + BITMAP_LEN), totalDays)
  offset += BITMAP_LEN
  const claimed = readBitmap(data.slice(offset, offset + BITMAP_LEN), totalDays)
  offset += BITMAP_LEN
  const forfeited = readBitmap(data.slice(offset, offset + BITMAP_LEN), totalDays)
  offset += BITMAP_LEN
  const bump = data[offset]

  return {
    user,
    challengeId,
    dailyStakeLamports,
    totalDays,
    day1DeadlineUnix,
    completed,
    claimed,
    forfeited,
    bump,
  }
}

export async function encodeChallengeAccount(account: EscrowChallengeAccount): Promise<Uint8Array> {
  return concat(
    await accountDiscriminator('Challenge'),
    account.user,
    account.challengeId,
    u64(account.dailyStakeLamports),
    u16(account.totalDays),
    i64(account.day1DeadlineUnix),
    writeBitmap(account.completed),
    writeBitmap(account.claimed),
    writeBitmap(account.forfeited),
    new Uint8Array([account.bump]),
  )
}

export async function decodeConfigAccount(data: Uint8Array): Promise<EscrowConfigAccount> {
  if (data.length < CONFIG_ACCOUNT_SIZE) throw new Error('Config account data is too short')
  if (!sameBytes(data.slice(0, 8), await accountDiscriminator('Config'))) {
    throw new Error('Account is not a habit-stakes Config')
  }
  return {
    admin: data.slice(8, 40),
    verifier: data.slice(40, 72),
    treasury: data.slice(72, 104),
    bump: data[104],
  }
}

export function dayDeadlineUnix(account: EscrowChallengeAccount, day: number): bigint {
  return account.day1DeadlineUnix + BigInt((day - 1) * SECONDS_PER_DAY)
}

// Days the program will let anyone forfeit right now: not completed, not already forfeited,
// and past the coarse deadline plus grace.
export function lapsedUnresolvedDays(account: EscrowChallengeAccount, nowUnix: bigint): number[] {
  const days: number[] = []
  for (let day = 1; day <= account.totalDays; day += 1) {
    const index = day - 1
    if (account.completed[index] || account.forfeited[index]) continue
    if (nowUnix > dayDeadlineUnix(account, day) + BigInt(DEADLINE_GRACE_SECONDS)) days.push(day)
  }
  return days
}

// Every day paid out to the user or forfeited, so the account can be closed.
export function isFullyResolved(account: EscrowChallengeAccount): boolean {
  return account.completed.every(
    (completed, index) => (completed && account.claimed[index]) || account.forfeited[index],
  )
}

export type EscrowSummary = {
  totalLamports: number
  claimedLamports: number
  claimableLamports: number
  forfeitedLamports: number
  heldLamports: number
  completedDays: number
  claimedDays: number
  forfeitedDays: number
  claimableDays: number
}

export function summarizeEscrow(account: EscrowChallengeAccount): EscrowSummary {
  const stake = toSafeNumber(account.dailyStakeLamports)
  const completedDays = account.completed.filter(Boolean).length
  const claimedDays = account.claimed.filter(Boolean).length
  const forfeitedDays = account.forfeited.filter(Boolean).length
  const claimableDays = completedDays - claimedDays
  const totalLamports = stake * account.totalDays
  return {
    totalLamports,
    claimedLamports: claimedDays * stake,
    claimableLamports: claimableDays * stake,
    forfeitedLamports: forfeitedDays * stake,
    heldLamports: totalLamports - (claimedDays + forfeitedDays) * stake,
    completedDays,
    claimedDays,
    forfeitedDays,
    claimableDays,
  }
}

export function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Lamport amount is too large')
  return Number(value)
}

// RPC errors report custom program errors as hex, e.g. "custom program error: 0x1775".
export function escrowErrorCode(error: unknown): number | null {
  const parts: string[] = []
  if (error instanceof Error) parts.push(error.message)
  const logs = (error as { logs?: unknown } | null)?.logs
  if (Array.isArray(logs)) parts.push(...logs.map(String))
  const match = parts.join('\n').match(/custom program error: 0x([0-9a-f]+)/i)
  return match ? Number.parseInt(match[1], 16) : null
}

export function solToLamports(sol: number): number {
  if (!Number.isFinite(sol) || sol <= 0) throw new Error('Stake must be a positive SOL amount')
  return Math.round(sol * LAMPORTS_PER_SOL)
}
