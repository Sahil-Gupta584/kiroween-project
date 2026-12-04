CREATE TYPE "kiroween"."MealSource" AS ENUM('photo', 'text', 'manual');--> statement-breakpoint
CREATE TYPE "kiroween"."MealType" AS ENUM('breakfast', 'lunch', 'dinner', 'snack');--> statement-breakpoint
CREATE TABLE "kiroween"."meal" (
	"id" text PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"localDate" text NOT NULL,
	"mealType" "kiroween"."MealType" NOT NULL,
	"source" "kiroween"."MealSource" NOT NULL,
	"items" jsonb NOT NULL,
	"eatenAt" timestamp with time zone DEFAULT now() NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kiroween"."meal_estimate" (
	"id" text PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"kind" "kiroween"."MealSource" NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kiroween"."meal" ADD CONSTRAINT "meal_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "kiroween"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kiroween"."meal_estimate" ADD CONSTRAINT "meal_estimate_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "kiroween"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meal_user_date_idx" ON "kiroween"."meal" USING btree ("userId","localDate");--> statement-breakpoint
CREATE INDEX "meal_estimate_user_created_idx" ON "kiroween"."meal_estimate" USING btree ("userId","createdAt");