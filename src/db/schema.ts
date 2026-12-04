import { relations, sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

export function getSchemaName(url?: string) {
  try {
    return new URL(url ?? process.env.DATABASE_URL ?? '').searchParams.get('schema') ?? 'public'
  } catch {
    return 'public'
  }
}

// unified schema - extracted from DATABASE_URL ?schema= param (like Prisma did)
// falls back to 'public'; drizzle-kit generate reads .env at generation time
export const appSchema = pgSchema(getSchemaName())
// keep alias for backward compat during migration
export const testSchema = appSchema

// All instants are stored with a timezone. Day windows are absolute UTC deadlines; a
// timezone-less column would make their meaning depend on the database session timezone.
const timestampTz = (name: string) => timestamp(name, { withTimezone: true })

// ── Better Auth core tables (kept from the TanStack SaaS template) ──
// The `better-auth` package is wired onto these existing tables; no email/password,
// only Google OAuth + email magic-link.

export const user = appSchema.table('user', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('emailVerified').notNull().default(false),
  image: text('image'),
  createdAt: timestampTz('createdAt').notNull().defaultNow(),
  updatedAt: timestampTz('updatedAt')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
})

export const session = appSchema.table(
  'session',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    expiresAt: timestampTz('expiresAt').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestampTz('createdAt').notNull().defaultNow(),
    updatedAt: timestampTz('updatedAt')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    ipAddress: text('ipAddress'),
    userAgent: text('userAgent'),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_userId_idx').on(t.userId)],
)

export const account = appSchema.table(
  'account',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    accountId: text('accountId').notNull(),
    providerId: text('providerId').notNull(),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('accessToken'),
    refreshToken: text('refreshToken'),
    idToken: text('idToken'),
    accessTokenExpiresAt: timestampTz('accessTokenExpiresAt'),
    refreshTokenExpiresAt: timestampTz('refreshTokenExpiresAt'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestampTz('createdAt').notNull().defaultNow(),
    updatedAt: timestampTz('updatedAt')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index('account_userId_idx').on(t.userId)],
)

export const verification = appSchema.table(
  'verification',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestampTz('expiresAt').notNull(),
    createdAt: timestampTz('createdAt').notNull().defaultNow(),
    updatedAt: timestampTz('updatedAt')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
)

// ── Habit-stakes domain tables ──
// Stakes are devnet USDC held by the on-chain escrow program; amounts are USDC base units
// (6 decimals, so $1 = 1,000,000).
// The chain is the source of truth for money; these rows mirror it for the UI.

export const exerciseTypeEnum = appSchema.enum('ExerciseType', [
  'squat',
  'push_up',
  'jumping_jack',
  'custom_gesture',
  'leg_raise',
])

export const customGestureEnum = appSchema.enum('CustomGesture', ['pinch', 'fist', 'open_hand'])

export const challengeStatusEnum = appSchema.enum('ChallengeStatus', [
  'pending_charge',
  'active',
  'settling',
  'settled',
])

export const dayStatusEnum = appSchema.enum('DayStatus', [
  'locked',
  'pending',
  'completed',
  'forfeited',
  'excused',
])

export const challenge = appSchema.table(
  'challenge',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    exerciseType: exerciseTypeEnum('exerciseType').notNull(),
    customGesture: customGestureEnum('customGesture'),
    targetReps: integer('targetReps').notNull(),
    targetSets: integer('targetSets').notNull(),
    routine: jsonb('routine').$type<
      Array<{
        exerciseType: 'squat' | 'push_up' | 'jumping_jack' | 'custom_gesture' | 'leg_raise'
        customGesture?: 'pinch' | 'fist' | 'open_hand' | null
        targetSets: number
        targetReps: number
      }>
    >(),
    dailyStakeUnits: bigint('dailyStakeUnits', { mode: 'number' }).notNull(),
    totalDays: integer('totalDays').notNull(),
    totalStakeUnits: bigint('totalStakeUnits', { mode: 'number' }).notNull(),
    // pending_charge = waiting for the deposit transaction; settled = escrow account closed.
    status: challengeStatusEnum('status').notNull().default('pending_charge'),
    timezone: text('timezone'), // IANA tz, pinned at setup
    // Set when the deposit transaction is prepared; Day 1's on-chain deadline is derived from it.
    activatedAt: timestampTz('activatedAt'),
    startDayOffset: integer('startDayOffset'), // 0 = Today, 1 = Tomorrow
    day1LocalDate: text('day1LocalDate'), // yyyy-MM-dd in the pinned timezone
    walletAddress: text('walletAddress'),
    escrowAddress: text('escrowAddress'),
    depositMessageHash: text('depositMessageHash'),
    depositSignature: text('depositSignature'),
    settledAt: timestampTz('settledAt'),
    createdAt: timestampTz('createdAt').notNull().defaultNow(),
    updatedAt: timestampTz('updatedAt')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('challenge_userId_idx').on(t.userId),
    index('challenge_status_idx').on(t.status),
    uniqueIndex('challenge_escrow_address_unique').on(t.escrowAddress),
    uniqueIndex('challenge_deposit_signature_unique').on(t.depositSignature),
    // The application checks this before inserting, but only the database can stop two
    // concurrent setup requests from creating two live challenges for one user.
    uniqueIndex('challenge_one_live_per_user')
      .on(t.userId)
      .where(sql`${t.status} in ('pending_charge', 'active', 'settling')`),
  ],
)

export const day = appSchema.table(
  'day',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    challengeId: text('challengeId')
      .notNull()
      .references(() => challenge.id, { onDelete: 'cascade' }),
    dayNumber: integer('dayNumber').notNull(),
    localDate: text('localDate').notNull(), // yyyy-MM-dd in the pinned timezone
    windowStartUtc: timestampTz('windowStartUtc').notNull(),
    windowEndUtc: timestampTz('windowEndUtc').notNull(), // deadline
    status: dayStatusEnum('status').notNull().default('locked'),
    completedAt: timestampTz('completedAt'),
    // Set when the health check has looked at this day's wearable data, sick or not. The missed
    // day sweep waits for it on Google Health users, so a sick day is never forfeited first.
    healthCheckedAt: timestampTz('healthCheckedAt'),
    excusedAt: timestampTz('excusedAt'),
    // The vitals that made this a sick day, shown on the calendar.
    excuseReason: jsonb('excuseReason').$type<{
      source: 'google_health' | 'sample'
      restingHeartRateBpm: number | null
      restingHeartRateBaselineBpm: number | null
      skinTemperatureDeltaCelsius: number | null
      signals: string[]
    }>(),
    createdAt: timestampTz('createdAt').notNull().defaultNow(),
    updatedAt: timestampTz('updatedAt')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('day_challenge_day_unique').on(t.challengeId, t.dayNumber),
    index('day_status_idx').on(t.status),
  ],
)

export const workoutVerification = appSchema.table(
  'workout_verification',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    challengeId: text('challengeId')
      .notNull()
      .references(() => challenge.id, { onDelete: 'cascade' }),
    dayNumber: integer('dayNumber').notNull(),
    exercise: text('exercise').notNull(),
    setsCompleted: integer('setsCompleted').notNull(),
    totalReps: integer('totalReps').notNull(),
    confidence: numeric('confidence', { precision: 5, scale: 2 }),
    durationSeconds: integer('durationSeconds').notNull(),
    recordedAt: timestampTz('recordedAt').notNull().defaultNow(),
    note: text('note'),
    createdAt: timestampTz('createdAt').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('workout_verification_challenge_day_unique').on(t.challengeId, t.dayNumber)],
)

// ── User-provided AI keys ──
// Each user's own Google AI Studio (Gemini) key for meal estimates. Stored sealed with
// lib/crypto/secret-box; only the last 4 characters are ever sent to the browser.

export const userAiKey = appSchema.table('user_ai_key', {
  userId: text('userId')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  sealedKey: text('sealedKey').notNull(),
  last4: text('last4').notNull(),
  verifiedAt: timestampTz('verifiedAt').notNull(),
  createdAt: timestampTz('createdAt').notNull().defaultNow(),
  updatedAt: timestampTz('updatedAt')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
})

// ── Food log ──
// Calories eaten, for the eaten-vs-burned view. Informational only: food is self-reported, so
// it never affects a stake. Photos are never stored, only the items the user confirmed.

export const mealTypeEnum = appSchema.enum('MealType', ['breakfast', 'lunch', 'dinner', 'snack'])

// photo/text: estimated by the AI and reviewed by the user; manual: typed calories.
export const mealSourceEnum = appSchema.enum('MealSource', ['photo', 'text', 'manual'])

export type MealItemRecord = {
  name: string
  portion: string | null
  kcal: number
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
}

export const meal = appSchema.table(
  'meal',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    localDate: text('localDate').notNull(), // yyyy-MM-dd in the user's timezone
    mealType: mealTypeEnum('mealType').notNull(),
    source: mealSourceEnum('source').notNull(),
    // Totals are derived from the items, not stored.
    items: jsonb('items').$type<MealItemRecord[]>().notNull(),
    eatenAt: timestampTz('eatenAt').notNull().defaultNow(),
    createdAt: timestampTz('createdAt').notNull().defaultNow(),
  },
  (t) => [index('meal_user_date_idx').on(t.userId, t.localDate)],
)

// One row per AI estimate request, for the per-user daily limit (each call costs money).
export const mealEstimate = appSchema.table(
  'meal_estimate',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: mealSourceEnum('kind').notNull(),
    createdAt: timestampTz('createdAt').notNull().defaultNow(),
  },
  (t) => [index('meal_estimate_user_created_idx').on(t.userId, t.createdAt)],
)

// relations - keeps drizzle query includes unified
export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
}))

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}))

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}))

export const challengeRelations = relations(challenge, ({ one, many }) => ({
  user: one(user, { fields: [challenge.userId], references: [user.id] }),
  days: many(day),
}))

// The reverse `one` is required for Drizzle to infer the join keys of the `days` many-relation.
export const dayRelations = relations(day, ({ one }) => ({
  challenge: one(challenge, { fields: [day.challengeId], references: [challenge.id] }),
}))
