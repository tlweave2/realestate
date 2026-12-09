// TEST FIXTURE ONLY. Loads made-up Monterey County homes into a local test database so the screens
// can be clicked through. Never run it against the real database.
// Every sample APN starts with SAMPLE and every sample owner and buyer name starts with "Sample",
// so they are easy to spot and --clear removes only them.
//   npx tsx test/fixtures/load-sample.ts            add (or refresh) the sample data
//   npx tsx test/fixtures/load-sample.ts --clear    remove it
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) { console.error("Refusing: fixtures load only into a local database."); process.exit(1); }
import { eq, like, inArray } from "drizzle-orm";
import { db, sql, schema as s } from "@/db";
import { runImport, type NormalizedRecord } from "@/lib/ingest";
import { rescore } from "@/lib/rescore";
import { args } from "../../scripts/_args";

const { flags } = args();

async function clear() {
  const props = await db.select({ id: s.properties.id }).from(s.properties).where(like(s.properties.apn, "SAMPLE%"));
  const ids = props.map((p) => p.id);
  if (ids.length) {
    const owners = await db.select({ id: s.propertyOwners.ownerId }).from(s.propertyOwners).where(inArray(s.propertyOwners.propertyId, ids));
    await db.delete(s.properties).where(inArray(s.properties.id, ids)); // cascades to leads, events, scores, deals
    if (owners.length) await db.delete(s.owners).where(inArray(s.owners.id, owners.map((o) => o.id)));
  }
  await db.delete(s.buyers).where(like(s.buyers.name, "Sample%"));
  await db.delete(s.imports).where(eq(s.imports.source, "sample"));
  console.log(`removed ${ids.length} sample homes and the sample buyers`);
}

if (flags.clear) {
  await clear();
  await sql.end();
  process.exit(0);
}

// Deterministic pseudo-random numbers, so every run makes the same sample set.
let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const cities = [
  { city: "Salinas", zip: "93901", lat: 36.6777, lng: -121.6555, value: [520_000, 780_000] },
  { city: "Salinas", zip: "93905", lat: 36.6810, lng: -121.6150, value: [480_000, 650_000] },
  { city: "Salinas", zip: "93906", lat: 36.7150, lng: -121.6500, value: [560_000, 820_000] },
  { city: "Seaside", zip: "93955", lat: 36.6111, lng: -121.8516, value: [620_000, 880_000] },
  { city: "Marina", zip: "93933", lat: 36.6844, lng: -121.8022, value: [650_000, 900_000] },
  { city: "Monterey", zip: "93940", lat: 36.6002, lng: -121.8947, value: [850_000, 1_300_000] },
  { city: "Pacific Grove", zip: "93950", lat: 36.6177, lng: -121.9166, value: [950_000, 1_400_000] },
  { city: "Greenfield", zip: "93927", lat: 36.3208, lng: -121.2438, value: [430_000, 560_000] },
  { city: "Soledad", zip: "93960", lat: 36.4247, lng: -121.3263, value: [440_000, 580_000] },
  { city: "King City", zip: "93930", lat: 36.2127, lng: -121.1260, value: [380_000, 500_000] },
  { city: "Castroville", zip: "95012", lat: 36.7658, lng: -121.7580, value: [560_000, 720_000] },
  { city: "Prunedale", zip: "93907", lat: 36.7758, lng: -121.6697, value: [700_000, 950_000] },
];
const streets = ["Alder St", "Bay View Ave", "Cypress Ct", "Del Monte Rd", "Elm Ave", "Fremont Blvd", "Garner Ave", "Harvest Way", "Iris Ln", "Juniper Dr", "Kern St", "Laurel Dr", "Mission Rd", "Noice Dr", "Oak Ave", "Pine St"];

type Plan = { kind: string; events: NormalizedRecord["events"]; ownerOcc: boolean; vacant?: boolean; deceased?: boolean; units?: number };
const plans: Plan[] = [
  { kind: "fresh NOD", ownerOcc: true, events: [{ type: "NOD", recordedAt: day(-between(5, 40)) }] },
  { kind: "sale soon", ownerOcc: false, events: [{ type: "NOD", recordedAt: day(-120) }, { type: "NOTICE_OF_SALE", recordedAt: day(-15), saleDate: day(between(12, 40)) }] },
  { kind: "sale far", ownerOcc: true, events: [{ type: "NOD", recordedAt: day(-100) }, { type: "NOTICE_OF_SALE", recordedAt: day(-5), saleDate: day(between(50, 80)) }] },
  { kind: "too late", ownerOcc: false, events: [{ type: "NOTICE_OF_SALE", recordedAt: day(-25), saleDate: day(3) }] },
  { kind: "tax default", ownerOcc: false, events: [{ type: "TAX_DEFAULT", recordedAt: "2023-07-01", yearsBehind: 3, amount: between(6_000, 24_000) }] },
  { kind: "tax auction", ownerOcc: false, vacant: true, events: [{ type: "TAX_AUCTION", recordedAt: day(-30), saleDate: day(between(70, 110)), yearsBehind: 5, amount: between(20_000, 45_000) }] },
  { kind: "liens", ownerOcc: true, events: [{ type: "INVOLUNTARY_LIEN", recordedAt: day(-200), amount: between(4_000, 18_000), docNumber: "lien-1" }, { type: "JUDGMENT", recordedAt: day(-90), amount: between(5_000, 30_000) }] },
  { kind: "probate", ownerOcc: false, deceased: true, vacant: true, events: [{ type: "PROBATE", recordedAt: day(-60) }, { type: "TAX_DEFAULT", recordedAt: "2025-07-01", yearsBehind: 1, amount: between(3_000, 9_000) }] },
  { kind: "stacked", ownerOcc: false, vacant: true, events: [{ type: "NOD", recordedAt: day(-20) }, { type: "TAX_DEFAULT", recordedAt: "2024-07-01", yearsBehind: 2, amount: between(8_000, 15_000) }, { type: "INVOLUNTARY_LIEN", recordedAt: day(-150), amount: between(2_000, 9_000), docNumber: "lien-1" }] },
  { kind: "duplex NOD", ownerOcc: false, units: 2, events: [{ type: "NOD", recordedAt: day(-between(10, 60)) }] },
  { kind: "triplex tax", ownerOcc: false, units: 3, events: [{ type: "TAX_DEFAULT", recordedAt: "2022-07-01", yearsBehind: 4, amount: between(15_000, 40_000) }] },
  { kind: "fourplex (skipped by the cap)", ownerOcc: false, units: 4, events: [{ type: "NOD", recordedAt: day(-10) }] },
];

const records: NormalizedRecord[] = [];
for (let i = 0; i < 36; i++) {
  const c = cities[i % cities.length];
  const plan = plans[i % plans.length];
  const units = plan.units ?? 1;
  const value = between(c.value[0], c.value[1]) * (units > 1 ? 1.25 : 1);
  const equity = pick([0.12, 0.25, 0.35, 0.45, 0.6, 0.75, 0.9, 1]); // 1 = owned free and clear
  const beds = units > 1 ? units * 2 : pick([2, 3, 3, 4, 4, 5]);
  records.push({
    apn: `SAMPLE-${String(i + 1).padStart(3, "0")}`,
    county: "Monterey",
    address: `${between(100, 1999)} ${pick(streets)}`,
    city: c.city, zip: c.zip,
    lat: c.lat + (rand() - 0.5) * 0.03, lng: c.lng + (rand() - 0.5) * 0.03,
    type: units > 1 ? "MFR" : pick(["SFR", "SFR", "SFR", "CONDO", "TOWNHOME"]),
    units, beds, baths: Math.max(1, Math.round(beds / 1.6)),
    sqft: between(850, 2600) * (units > 1 ? units * 0.6 : 1) | 0,
    yearBuilt: between(1948, 2005),
    vacant: plan.vacant ?? false,
    ownerOccupied: plan.ownerOcc,
    owner: {
      name: `Sample Owner ${String(i + 1).padStart(2, "0")}`,
      mailAddress: plan.ownerOcc ? null : pick(["PO Box 120, Fresno, CA 93701", "45 Sample Ave, San Jose, CA 95112", "88 Sample Rd, Reno, NV 89501"]),
      absentee: !plan.ownerOcc, outOfState: !plan.ownerOcc && rand() < 0.3,
      deceased: plan.deceased ?? false, yearsOwned: between(2, 35),
    },
    fin: { estValue: value, loanBalance: Math.round(value * (1 - equity)), equityPct: Math.round(equity * 100) },
    events: plan.events,
    raw: { sample: true, scenario: plan.kind },
  });
}

const res = await runImport(records, "sample", "seed-sample.ts");
console.log(`sample homes: added ${res.added}, updated ${res.updated}, skipped ${res.skipped} (over the unit cap)`);

// Buyers
const buyerRows = [
  { name: "Sample Buyer: Salinas flips", phone: "555-0101", buyBox: { cities: ["Salinas"], maxPrice: 700_000, minBeds: 3 } },
  { name: "Sample Buyer: Peninsula rentals", phone: "555-0102", buyBox: { cities: ["Seaside", "Marina", "Monterey"], maxPrice: 900_000 } },
  { name: "Sample Buyer: South County", email: "southcounty@example.com", buyBox: { cities: ["Greenfield", "Soledad", "King City"], minBeds: 2 } },
];
for (const b of buyerRows) {
  const [found] = await db.select({ id: s.buyers.id }).from(s.buyers).where(eq(s.buyers.name, b.name));
  if (!found) await db.insert(s.buyers).values(b);
}
const buyers = await db.select().from(s.buyers).where(like(s.buyers.name, "Sample%"));

// Spread the sample leads across the pipeline, with follow-ups and a few calls logged.
await rescore();
const leads = await sql<{ id: number; property_id: number; total: number }[]>`
  select l.id, l.property_id, coalesce(sc.total, 0) total from leads l
  join properties p on p.id = l.property_id left join scores sc on sc.property_id = p.id
  where p.apn like 'SAMPLE%' order by total desc`;
const stages = ["APPOINTMENT", "OFFER", "UNDER_CONTRACT", "CONTACTED", "CONTACTED", "RESEARCHING", "RESEARCHING", "ASSIGNED", "CLOSED", "DEAD"] as const;
for (const [i, l] of leads.entries()) {
  const stage = i < stages.length ? stages[i] : "NEW";
  const follow = ["CLOSED", "DEAD", "NEW"].includes(stage) ? null : day(between(-3, 7));
  await db.update(s.leads).set({ stage, nextFollowUp: follow }).where(eq(s.leads.id, l.id));
  const [has] = await db.select({ id: s.activities.id }).from(s.activities).where(eq(s.activities.leadId, l.id)).limit(1);
  if (!has && stage !== "NEW") {
    await db.insert(s.activities).values([
      { leadId: l.id, kind: "mail", body: "Sample: yellow letter sent", outcome: "sent" },
      { leadId: l.id, kind: "call", body: "Sample: owner open to an offer, asked to call back", outcome: "talked" },
    ]);
  }
  if (["UNDER_CONTRACT", "ASSIGNED", "CLOSED"].includes(stage)) {
    const [d] = await db.select({ id: s.deals.id }).from(s.deals).where(eq(s.deals.leadId, l.id));
    if (!d) {
      const [f] = await db.select().from(s.finances).where(eq(s.finances.propertyId, l.property_id));
      const contract = Math.round(((f?.estValue ?? 500_000) * 0.62) / 1000) * 1000;
      const fee = between(10, 30) * 1000;
      await db.insert(s.deals).values({
        leadId: l.id, buyerId: stage === "UNDER_CONTRACT" ? null : buyers[i % buyers.length]?.id ?? null,
        offer: contract, contractPrice: contract, assignmentFee: fee,
        closeDate: stage === "CLOSED" ? day(-between(3, 20)) : day(between(10, 30)),
        status: stage === "CLOSED" ? "closed" : stage === "ASSIGNED" ? "assigned" : "under contract",
      });
    }
  }
}
await rescore();
console.log(`staged ${leads.length} sample leads, ${buyers.length} sample buyers`);
await sql.end();
