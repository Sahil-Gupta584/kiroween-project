-- Upgrade of the existing "kiroween" schema (Kelviq era) to the Solana escrow schema.
-- drizzle-kit generated this as a fresh "create everything" migration because this schema's
-- migrations folder is new; it is hand-edited to upgrade in place instead:
--   * Better Auth tables (user, session, account, verification) and their rows are kept.
--   * challenge, day and workout_verification are recreated: their columns held USD amounts and
--     Kelviq ids that cannot be converted to lamports and escrow addresses. Pre-launch test rows
--     in those three tables are deleted.
--   * kelviq_event and user.kelviqCustomerId are removed.
-- The snapshot next to this file describes the resulting schema, so later generates diff from it.
-- Every statement is guarded, so this also works on an empty schema.
CREATE SCHEMA IF NOT EXISTS "kiroween";
--> statement-breakpoint
DROP TABLE IF EXISTS "kiroween"."workout_verification" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "kiroween"."day" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "kiroween"."challenge" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "kiroween"."kelviq_event" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "kiroween"."SettlementStatus";--> statement-breakpoint
DROP TYPE IF EXISTS "kiroween"."ChallengeStatus";--> statement-breakpoint
DROP TYPE IF EXISTS "kiroween"."ExerciseType";--> statement-breakpoint
DROP TYPE IF EXISTS "kiroween"."DayStatus";--> statement-breakpoint
DROP TYPE IF EXISTS "kiroween"."CustomGesture";--> statement-breakpoint
CREATE TYPE "kiroween"."ChallengeStatus" AS ENUM('pending_charge', 'active', 'settling', 'settled');--> statement-breakpoint
CREATE TYPE "kiroween"."CustomGesture" AS ENUM('pinch', 'fist', 'open_hand');--> statement-breakpoint
CREATE TYPE "kiroween"."DayStatus" AS ENUM('locked', 'pending', 'completed', 'forfeited');--> statement-breakpoint
CREATE TYPE "kiroween"."ExerciseType" AS ENUM('squat', 'push_up', 'jumping_jack', 'custom_gesture', 'leg_raise');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kiroween"."user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"emailVerified" boolean DEFAULT false NOT NULL,
	"image" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "kiroween"."user" DROP COLUMN IF EXISTS "kelviqCustomerId";--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kiroween"."session" (
	"id" text PRIMARY KEY NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"ipAddress" text,
	"userAgent" text,
	"userId" text NOT NULL REFERENCES "kiroween"."user"("id") ON DELETE cascade,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kiroween"."account" (
	"id" text PRIMARY KEY NOT NULL,
	"accountId" text NOT NULL,
	"providerId" text NOT NULL,
	"userId" text NOT NULL REFERENCES "kiroween"."user"("id") ON DELETE cascade,
	"accessToken" text,
	"refreshToken" text,
	"idToken" text,
	"accessTokenExpiresAt" timestamp with time zone,
	"refreshTokenExpiresAt" timestamp with time zone,
	"scope" text,
	"password" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kiroween"."verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kiroween"."challenge" (
	"id" text PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"exerciseType" "kiroween"."ExerciseType" NOT NULL,
	"customGesture" "kiroween"."CustomGesture",
	"targetReps" integer NOT NULL,
	"targetSets" integer NOT NULL,
	"routine" jsonb,
	"dailyStakeLamports" bigint NOT NULL,
	"totalDays" integer NOT NULL,
	"totalStakeLamports" bigint NOT NULL,
	"status" "kiroween"."ChallengeStatus" DEFAULT 'pending_charge' NOT NULL,
	"timezone" text,
	"activatedAt" timestamp with time zone,
	"startDayOffset" integer,
	"day1LocalDate" text,
	"walletAddress" text,
	"escrowAddress" text,
	"depositMessageHash" text,
	"depositSignature" text,
	"settledAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kiroween"."day" (
	"id" text PRIMARY KEY NOT NULL,
	"challengeId" text NOT NULL,
	"dayNumber" integer NOT NULL,
	"localDate" text NOT NULL,
	"windowStartUtc" timestamp with time zone NOT NULL,
	"windowEndUtc" timestamp with time zone NOT NULL,
	"status" "kiroween"."DayStatus" DEFAULT 'locked' NOT NULL,
	"completedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kiroween"."workout_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"challengeId" text NOT NULL,
	"dayNumber" integer NOT NULL,
	"exercise" text NOT NULL,
	"setsCompleted" integer NOT NULL,
	"totalReps" integer NOT NULL,
	"confidence" numeric(5, 2),
	"durationSeconds" integer NOT NULL,
	"recordedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kiroween"."challenge" ADD CONSTRAINT "challenge_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "kiroween"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kiroween"."day" ADD CONSTRAINT "day_challengeId_challenge_id_fk" FOREIGN KEY ("challengeId") REFERENCES "kiroween"."challenge"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kiroween"."workout_verification" ADD CONSTRAINT "workout_verification_challengeId_challenge_id_fk" FOREIGN KEY ("challengeId") REFERENCES "kiroween"."challenge"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "kiroween"."account" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "challenge_userId_idx" ON "kiroween"."challenge" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "challenge_status_idx" ON "kiroween"."challenge" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "challenge_escrow_address_unique" ON "kiroween"."challenge" USING btree ("escrowAddress");--> statement-breakpoint
CREATE UNIQUE INDEX "challenge_deposit_signature_unique" ON "kiroween"."challenge" USING btree ("depositSignature");--> statement-breakpoint
CREATE UNIQUE INDEX "challenge_one_live_per_user" ON "kiroween"."challenge" USING btree ("userId") WHERE "kiroween"."challenge"."status" in ('pending_charge', 'active', 'settling');--> statement-breakpoint
CREATE UNIQUE INDEX "day_challenge_day_unique" ON "kiroween"."day" USING btree ("challengeId","dayNumber");--> statement-breakpoint
CREATE INDEX "day_status_idx" ON "kiroween"."day" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "kiroween"."session" USING btree ("userId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "kiroween"."verification" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "workout_verification_challenge_day_unique" ON "kiroween"."workout_verification" USING btree ("challengeId","dayNumber");
