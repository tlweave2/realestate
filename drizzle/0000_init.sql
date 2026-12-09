CREATE TYPE "public"."event_type" AS ENUM('NOD', 'NOTICE_OF_SALE', 'AUCTION', 'TAX_DEFAULT', 'TAX_AUCTION', 'TAX_LIEN', 'INVOLUNTARY_LIEN', 'JUDGMENT', 'PROBATE', 'REO');--> statement-breakpoint
CREATE TYPE "public"."prop_type" AS ENUM('SFR', 'CONDO', 'TOWNHOME', 'MFR', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."stage" AS ENUM('NEW', 'RESEARCHING', 'CONTACTED', 'APPOINTMENT', 'OFFER', 'UNDER_CONTRACT', 'ASSIGNED', 'CLOSED', 'DEAD');--> statement-breakpoint
CREATE TABLE "activities" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"kind" text NOT NULL,
	"body" text,
	"outcome" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "buyers" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"buy_box" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"buyer_id" integer,
	"offer" real,
	"contract_price" real,
	"assignment_fee" real,
	"close_date" date,
	"status" text DEFAULT 'open' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "distress_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"property_id" integer NOT NULL,
	"type" "event_type" NOT NULL,
	"recorded_at" date,
	"sale_date" date,
	"amount" real,
	"years_behind" integer,
	"doc_number" text,
	"source" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finances" (
	"property_id" integer PRIMARY KEY NOT NULL,
	"est_value" real,
	"arv" real,
	"loan_balance" real,
	"est_equity" real,
	"equity_pct" real,
	"repair_estimate" real,
	"assessed_value" real,
	"value_source" text,
	"as_of" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "imports" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"file" text,
	"added" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" serial PRIMARY KEY NOT NULL,
	"property_id" integer NOT NULL,
	"stage" "stage" DEFAULT 'NEW' NOT NULL,
	"next_follow_up" date,
	"do_not_contact" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "leads_property_id_unique" UNIQUE("property_id")
);
--> statement-breakpoint
CREATE TABLE "owners" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"mail_address" text,
	"absentee" boolean DEFAULT false,
	"out_of_state" boolean DEFAULT false,
	"deceased" boolean DEFAULT false,
	"years_owned" integer
);
--> statement-breakpoint
CREATE TABLE "properties" (
	"id" serial PRIMARY KEY NOT NULL,
	"apn" text NOT NULL,
	"county" text NOT NULL,
	"state" text DEFAULT 'CA' NOT NULL,
	"address" text,
	"city" text,
	"zip" text,
	"lat" real,
	"lng" real,
	"type" "prop_type" DEFAULT 'OTHER' NOT NULL,
	"units" integer DEFAULT 1 NOT NULL,
	"beds" real,
	"baths" real,
	"sqft" integer,
	"lot_sqft" integer,
	"year_built" integer,
	"vacant" boolean DEFAULT false,
	"owner_occupied" boolean,
	"condition" integer,
	"land_use" text,
	"building_type" text,
	"acquired_year" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "property_owners" (
	"property_id" integer NOT NULL,
	"owner_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"property_id" integer,
	"source" text NOT NULL,
	"data" jsonb NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scores" (
	"property_id" integer PRIMARY KEY NOT NULL,
	"quality" integer NOT NULL,
	"motivation" integer NOT NULL,
	"deal" integer NOT NULL,
	"total" integer NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"scored_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_buyer_id_buyers_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."buyers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distress_events" ADD CONSTRAINT "distress_events_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finances" ADD CONSTRAINT "finances_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_owners" ADD CONSTRAINT "property_owners_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_owners" ADD CONSTRAINT "property_owners_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_records" ADD CONSTRAINT "raw_records_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scores" ADD CONSTRAINT "scores_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "de_prop" ON "distress_events" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "de_dedupe" ON "distress_events" USING btree ("property_id","type","source","doc_number");--> statement-breakpoint
CREATE UNIQUE INDEX "prop_apn_county" ON "properties" USING btree ("apn","county","state");--> statement-breakpoint
CREATE UNIQUE INDEX "po_pk" ON "property_owners" USING btree ("property_id","owner_id");--> statement-breakpoint
CREATE INDEX "score_total" ON "scores" USING btree ("total");