CREATE TYPE "public"."phone_status" AS ENUM('UNKNOWN', 'GOOD', 'WRONG', 'DNC');--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" integer NOT NULL,
	"name" text NOT NULL,
	"relation" text DEFAULT 'owner' NOT NULL,
	"phone" text,
	"phone_status" "phone_status" DEFAULT 'UNKNOWN' NOT NULL,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "owners" ADD COLUMN "skip_traced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "owners" ADD COLUMN "obituary_url" text;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "condition_signs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contact_owner" ON "contacts" USING btree ("owner_id");