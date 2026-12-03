-- Stakes moved from SOL (lamports) to USDC (base units, 6 decimals). Both are integer token
-- base units, so this is a rename only; no values change.
ALTER TABLE "kiroween"."challenge" RENAME COLUMN "dailyStakeLamports" TO "dailyStakeUnits";--> statement-breakpoint
ALTER TABLE "kiroween"."challenge" RENAME COLUMN "totalStakeLamports" TO "totalStakeUnits";
