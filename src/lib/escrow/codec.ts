// Byte layouts of the habit_stakes_escrow program (solana/programs/habit-stakes-escrow/src/lib.rs).
// Anchor prefixes instruction data and account data with an 8-byte discriminator, followed by
// Borsh-encoded fields in declaration order. Encoding by hand keeps the app independent of the
// IDL file, which only exists after `anchor build`. The Rust test
// `account_sizes_match_the_typescript_codec` and the codec tests here keep the two in sync.

export const BITMAP_LEN = 46
export const MAX_DAYS = 365
export const SECONDS_PER_DAY = 86_400
export const DEADLINE_GRACE_SECONDS = 7_200

// Stakes are USDC: 6 decimals, and the app only deals in whole dollars.
export const USDC_DECIMALS = 6
export const UNITS_PER_DOLLAR = 1_000_000

export const CHALLENGE_ACCOUNT_SIZE = 8 + 32 + 16 + 32 + 32 + 8 + 2 + 8 + BITMAP_LEN * 4 + 2
export const CONFIG_ACCOUNT_SIZE = 8 + 32 * 4 + 1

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
  WrongMint: 6012,
  WrongRentPayer: 6013,
  Overflow: 6014,
  AlreadyExcused: 6015,
  TooManyExcusedDays: 6016,
} as const

export type EscrowInstructionName =
  | 'initialize_config'
  | 'update_config'
  | 'create_challenge'
  | 'record_completion'
  | 'excuse_day'
  | 'claim'
  | 'forfeit_day'
  | 'close_challenge'

export type EscrowChallengeAccount = {
  user: Uint8Array
  challengeId: Uint8Array
  mint: Uint8Array
  rentPayer: Uint8Array
  dailyStakeUnits: bigint
  totalDays: number
  day1DeadlineUnix: bigint
  completed: boolean[]
  claimed: boolean[]
  forfeited: boolean[]
  excused: boolean[]
  bump: number
  vaultBump: number
}

export type EscrowConfigAccount = {
  admin: Uint8Array
  verifier: Uint8Array
  treasury: Uint8Array
  mint: Uint8Array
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
  dailyStakeUnits: bigint
  totalDays: number
  day1DeadlineUnix: bigint
}): Uint8Array {
  if (args.challengeId.length !== 16) throw new Error('challengeId must be 16 bytes')
  if (!Number.isInteger(args.totalDays) || args.totalDays < 1 || args.totalDays > MAX_DAYS) {
    throw new Error(`totalDays must be 1–${MAX_DAYS}`)
  }
  if (args.dailyStakeUnits <= 0n) throw new Error('dailyStakeUnits must be positive')
  return concat(
    args.challengeId,
    u64(args.dailyStakeUnits),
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
  return Array.from(
    { length: totalDays },
    (_, index) => (bytes[index >> 3] & (1 << (index & 7))) !== 0,
  )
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
  const take = (length: number) => {
    const slice = data.slice(offset, offset + length)
    offset += length
    return slice
  }
  const user = take(32)
  const challengeId = take(16)
  const mint = take(32)
  const rentPayer = take(32)
  const dailyStakeUnits = view.getBigUint64(offset, true)
  offset += 8
  const totalDays = view.getUint16(offset, true)
  offset += 2
  const day1DeadlineUnix = view.getBigInt64(offset, true)
  offset += 8
  const completed = readBitmap(take(BITMAP_LEN), totalDays)
  const claimed = readBitmap(take(BITMAP_LEN), totalDays)
  const forfeited = readBitmap(take(BITMAP_LEN), totalDays)
  const excused = readBitmap(take(BITMAP_LEN), totalDays)
  const bump = data[offset]
  const vaultBump = data[offset + 1]

  return {
    user,
    challengeId,
    mint,
    rentPayer,
    dailyStakeUnits,
    totalDays,
    day1DeadlineUnix,
    completed,
    claimed,
    forfeited,
    excused,
    bump,
    vaultBump,
  }
}

export async function encodeChallengeAccount(account: EscrowChallengeAccount): Promise<Uint8Array> {
  return concat(
    await accountDiscriminator('Challenge'),
    account.user,
    account.challengeId,
    account.mint,
    account.rentPayer,
    u64(account.dailyStakeUnits),
    u16(account.totalDays),
    i64(account.day1DeadlineUnix),
    writeBitmap(account.completed),
    writeBitmap(account.claimed),
    writeBitmap(account.forfeited),
    writeBitmap(account.excused),
    new Uint8Array([account.bump, account.vaultBump]),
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
    mint: data.slice(104, 136),
    bump: data[136],
  }
}

export function dayDeadlineUnix(account: EscrowChallengeAccount, day: number): bigint {
  return account.day1DeadlineUnix + BigInt((day - 1) * SECONDS_PER_DAY)
}

// Mirrors max_excused_days in lib.rs: one sick day per started week, plus one.
export function maxExcusedDays(totalDays: number): number {
  return 1 + Math.floor(totalDays / 7)
}

// Completed and excused (sick) days both pay the stake back to the user.
function isPaidToUser(account: EscrowChallengeAccount, index: number): boolean {
  return account.completed[index] || account.excused[index]
}

function isResolved(account: EscrowChallengeAccount, index: number): boolean {
  return isPaidToUser(account, index) || account.forfeited[index]
}

// Days the program will let anyone forfeit right now: not completed, excused or forfeited, and
// past the coarse deadline plus grace.
export function lapsedUnresolvedDays(account: EscrowChallengeAccount, nowUnix: bigint): number[] {
  const days: number[] = []
  for (let day = 1; day <= account.totalDays; day += 1) {
    if (isResolved(account, day - 1)) continue
    if (nowUnix > dayDeadlineUnix(account, day) + BigInt(DEADLINE_GRACE_SECONDS)) days.push(day)
  }
  return days
}

// Every day paid out to the user or forfeited, so the account can be closed.
export function isFullyResolved(account: EscrowChallengeAccount): boolean {
  return account.completed.every(
    (_, index) =>
      (isPaidToUser(account, index) && account.claimed[index]) || account.forfeited[index],
  )
}

// All amounts in token base units (USDC: 1 dollar = 1,000,000 units).
export type EscrowSummary = {
  totalUnits: number
  claimedUnits: number
  claimableUnits: number
  forfeitedUnits: number
  heldUnits: number
  completedDays: number
  excusedDays: number
  claimedDays: number
  forfeitedDays: number
  claimableDays: number
}

export function summarizeEscrow(account: EscrowChallengeAccount): EscrowSummary {
  const stake = toSafeNumber(account.dailyStakeUnits)
  const completedDays = account.completed.filter(Boolean).length
  const excusedDays = account.excused.filter(Boolean).length
  const claimedDays = account.claimed.filter(Boolean).length
  const forfeitedDays = account.forfeited.filter(Boolean).length
  const claimableDays = completedDays + excusedDays - claimedDays
  const totalUnits = stake * account.totalDays
  return {
    totalUnits,
    claimedUnits: claimedDays * stake,
    claimableUnits: claimableDays * stake,
    forfeitedUnits: forfeitedDays * stake,
    heldUnits: totalUnits - (claimedDays + forfeitedDays) * stake,
    completedDays,
    excusedDays,
    claimedDays,
    forfeitedDays,
    claimableDays,
  }
}

export function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Token amount is too large')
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

export function dollarsToUnits(dollars: number): number {
  if (!Number.isInteger(dollars) || dollars <= 0) {
    throw new Error('Stake must be a whole, positive dollar amount')
  }
  return dollars * UNITS_PER_DOLLAR
}
