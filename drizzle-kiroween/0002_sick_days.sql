-- Sick days: a third terminal day state (completed / excused / forfeited) and the health-check
-- bookkeeping. Additive only; existing rows are unchanged.
ALTER TYPE "kiroween"."DayStatus" ADD VALUE 'excused';--> statement-breakpoint
ALTER TABLE "kiroween"."day" ADD COLUMN "healthCheckedAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "kiroween"."day" ADD COLUMN "excusedAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "kiroween"."day" ADD COLUMN "excuseReason" jsonb;
