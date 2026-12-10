import {
  pgTable, serial, text, integer, real, boolean, timestamp, jsonb, date, uniqueIndex, index, pgEnum,
} from "drizzle-orm/pg-core";

export const propType = pgEnum("prop_type", ["SFR", "CONDO", "TOWNHOME", "MFR", "OTHER"]);
export const eventType = pgEnum("event_type", [
  "NOD", "NOTICE_OF_SALE", "AUCTION", "TAX_DEFAULT", "TAX_AUCTION", "TAX_LIEN",
  "INVOLUNTARY_LIEN", "JUDGMENT", "PROBATE", "REO",
]);
export const stage = pgEnum("stage", [
  "NEW", "RESEARCHING", "CONTACTED", "APPOINTMENT", "OFFER", "UNDER_CONTRACT", "ASSIGNED", "CLOSED", "DEAD",
]);

export const properties = pgTable("properties", {
  id: serial("id").primaryKey(),
  apn: text("apn").notNull(),            // normalized: digits only
  county: text("county").notNull(),
  state: text("state").notNull().default("CA"),
  address: text("address"),
  city: text("city"),
  zip: text("zip"),
  lat: real("lat"),
  lng: real("lng"),
  type: propType("type").notNull().default("OTHER"), // OTHER = not known yet (e.g. from a tax list)
  units: integer("units").notNull().default(1),
  beds: real("beds"),
  baths: real("baths"),
  sqft: integer("sqft"),
  lotSqft: integer("lot_sqft"),
  yearBuilt: integer("year_built"),
  vacant: boolean("vacant").default(false),
  ownerOccupied: boolean("owner_occupied"),
  condition: integer("condition"),       // 1-5, from a drive-by: 1 = rough, 5 = like new
  addrKey: text("addr_key"),             // normalized street address, for merging homes that have no APN (see addressKey in ingest.ts)
  conditionSigns: jsonb("condition_signs").$type<string[]>().notNull().default([]), // keys of CONDITION_SIGNS in score.ts
  landUse: text("land_use"),              // county land use code
  buildingType: text("building_type"),    // county building type, e.g. "Single Family Residence"
  acquiredYear: integer("acquired_year"), // year of the current vesting deed
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("prop_apn_county").on(t.apn, t.county, t.state), index("prop_addr_key").on(t.addrKey)]);

export const owners = pgTable("owners", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  mailAddress: text("mail_address"),
  absentee: boolean("absentee").default(false),
  outOfState: boolean("out_of_state").default(false),
  deceased: boolean("deceased").default(false),
  yearsOwned: integer("years_owned"),
  skipTraced: boolean("skip_traced").notNull().default(false), // looked up on TruePeopleSearch, PropertyRadar, ...
  obituaryUrl: text("obituary_url"),
});

export const phoneStatus = pgEnum("phone_status", ["UNKNOWN", "GOOD", "WRONG", "DNC"]);

/** People to call about a home: the owner's own numbers, and relatives or heirs when the owner has died or can't be reached. */
export const contacts = pgTable("contacts", {
  id: serial("id").primaryKey(),
  ownerId: integer("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  relation: text("relation").notNull().default("owner"), // owner | relative | heir | other
  phone: text("phone"),
  phoneStatus: phoneStatus("phone_status").notNull().default("UNKNOWN"),
  note: text("note"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("contact_owner").on(t.ownerId)]);

export const propertyOwners = pgTable("property_owners", {
  propertyId: integer("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  ownerId: integer("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
}, (t) => [uniqueIndex("po_pk").on(t.propertyId, t.ownerId)]);

export const distressEvents = pgTable("distress_events", {
  id: serial("id").primaryKey(),
  propertyId: integer("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  type: eventType("type").notNull(),
  recordedAt: date("recorded_at"),
  saleDate: date("sale_date"),
  amount: real("amount"),
  yearsBehind: integer("years_behind"),
  docNumber: text("doc_number"),
  source: text("source").notNull(),
  active: boolean("active").notNull().default(true),
}, (t) => [
  index("de_prop").on(t.propertyId),
  uniqueIndex("de_dedupe").on(t.propertyId, t.type, t.source, t.docNumber),
]);

export const finances = pgTable("finances", {
  propertyId: integer("property_id").primaryKey().references(() => properties.id, { onDelete: "cascade" }),
  estValue: real("est_value"),
  arv: real("arv"),
  loanBalance: real("loan_balance"),
  estEquity: real("est_equity"),
  equityPct: real("equity_pct"),
  repairEstimate: real("repair_estimate"),
  assessedValue: real("assessed_value"),  // Prop 13 assessed land + improvements, not market value
  valueSource: text("value_source"),      // where estValue came from: "reapi", "county-avm", "manual", ...
  asOf: timestamp("as_of").defaultNow(),
});

export const scores = pgTable("scores", {
  propertyId: integer("property_id").primaryKey().references(() => properties.id, { onDelete: "cascade" }),
  quality: integer("quality").notNull(),
  motivation: integer("motivation").notNull(),
  deal: integer("deal").notNull(),
  total: integer("total").notNull(),
  flags: jsonb("flags").$type<string[]>().notNull().default([]),
  reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
  scoredAt: timestamp("scored_at").defaultNow().notNull(),
}, (t) => [index("score_total").on(t.total)]);

export const leads = pgTable("leads", {
  id: serial("id").primaryKey(),
  propertyId: integer("property_id").notNull().unique().references(() => properties.id, { onDelete: "cascade" }),
  stage: stage("stage").notNull().default("NEW"),
  nextFollowUp: date("next_follow_up"),
  doNotContact: boolean("do_not_contact").notNull().default(false),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const activities = pgTable("activities", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // call | text | mail | visit | note
  body: text("body"),
  outcome: text("outcome"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const buyers = pgTable("buyers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  buyBox: jsonb("buy_box").$type<{ zips?: string[]; cities?: string[]; maxPrice?: number; minBeds?: number }>()
    .notNull().default({}),
});

export const deals = pgTable("deals", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  buyerId: integer("buyer_id").references(() => buyers.id),
  offer: real("offer"),
  contractPrice: real("contract_price"),
  assignmentFee: real("assignment_fee"),
  closeDate: date("close_date"),
  status: text("status").notNull().default("open"),
});

export const imports = pgTable("imports", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  file: text("file"),
  added: integer("added").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  errors: jsonb("errors").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const rawRecords = pgTable("raw_records", {
  id: serial("id").primaryKey(),
  propertyId: integer("property_id").references(() => properties.id, { onDelete: "cascade" }),
  source: text("source").notNull(),
  data: jsonb("data").notNull(),
  fetchedAt: timestamp("fetched_at").defaultNow().notNull(),
});
