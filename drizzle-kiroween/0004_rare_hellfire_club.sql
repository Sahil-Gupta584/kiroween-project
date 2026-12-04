CREATE TABLE "kiroween"."user_ai_key" (
	"userId" text PRIMARY KEY NOT NULL,
	"sealedKey" text NOT NULL,
	"last4" text NOT NULL,
	"verifiedAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kiroween"."user_ai_key" ADD CONSTRAINT "user_ai_key_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "kiroween"."user"("id") ON DELETE cascade ON UPDATE no action;