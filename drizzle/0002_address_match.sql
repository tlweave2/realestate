ALTER TABLE "properties" ADD COLUMN "addr_key" text;--> statement-breakpoint
CREATE INDEX "prop_addr_key" ON "properties" USING btree ("addr_key");