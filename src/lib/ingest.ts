// One path for every source: CSV, county tax lists, RealEstateAPI.
// Sources map their rows to NormalizedRecord; upsertRecord merges by APN + county.
import { and, eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { MAX_UNITS } from "./score";

export type NormalizedEvent = {
  type: (typeof s.eventType.enumValues)[number];
  recordedAt?: string | null;
  saleDate?: string | null;
  amount?: number | null;
  yearsBehind?: number | null;
  docNumber?: string | null;
};

export type ImportedContact = { name: string; relation: string; phones: string[]; note?: string | null };

export type NormalizedRecord = {
  apn: string; // may be empty when the source has only an address; the home is then matched by address
  makeLead?: boolean; // the source says this home is a lead even without a distress signal (a hand-picked lead sheet)
  notes?: string[]; // call history and research notes from a lead sheet; each lands once on the lead
  followUp?: string | null; // YYYY-MM-DD, set on the lead only if it has no follow-up yet
  condition?: number | null; // 1 (rough) to 5 (like new)
  conditionSigns?: string[]; // keys of CONDITION_SIGNS, added to what the home already has
  relatives?: ImportedContact[]; // relatives and heirs to call, with their phones
  county: string;
  state?: string;
  address?: string | null;
  city?: string | null;
  zip?: string | null;
  lat?: number | null;
  lng?: number | null;
  type?: (typeof s.propType.enumValues)[number];
  units?: number | null;
  beds?: number | null;
  baths?: number | null;
  sqft?: number | null;
  lotSqft?: number | null;
  yearBuilt?: number | null;
  vacant?: boolean | null;
  ownerOccupied?: boolean | null;
  landUse?: string | null;
  buildingType?: string | null;
  acquiredYear?: number | null;
  owner?: { name: string; mailAddress?: string | null; absentee?: boolean; outOfState?: boolean; deceased?: boolean; yearsOwned?: number | null; phones?: string[] } | null;
  fin?: {
    estValue?: number | null; arv?: number | null; loanBalance?: number | null; estEquity?: number | null;
    equityPct?: number | null; assessedValue?: number | null; valueSource?: string | null;
  } | null;
  events?: NormalizedEvent[];
  raw?: unknown;
};

const STREET_WORDS: Record<string, string> = {
  STREET: "ST", AVENUE: "AVE", DRIVE: "DR", ROAD: "RD", LANE: "LN", COURT: "CT", PLACE: "PL", BOULEVARD: "BLVD",
  CIRCLE: "CIR", TERRACE: "TER", PARKWAY: "PKWY", HIGHWAY: "HWY", TRAIL: "TRL", NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W",
  FIRST: "1ST", SECOND: "2ND", THIRD: "3RD", FOURTH: "4TH", FIFTH: "5TH", SIXTH: "6TH", SEVENTH: "7TH", EIGHTH: "8TH", NINTH: "9TH", TENTH: "10TH",
  NORTHEAST: "NE", NORTHWEST: "NW", SOUTHEAST: "SE", SOUTHWEST: "SW", APARTMENT: "UNIT", APT: "UNIT", STE: "UNIT", SUITE: "UNIT",
};
/** A home's street address reduced to a matching key: "19 Ocean Pines Ln # N" and "19 OCEAN PINES LANE N" both give "19 OCEAN PINES LN N".
 *  Used to merge rows that have no APN, so the same house from several lists becomes one record. */
export function addressKey(address?: string | null) {
  const a = (address ?? "").toUpperCase().split(",")[0].replace(/[^A-Z0-9 ]/g, " ").trim();
  if (!/^\d/.test(a)) return null; // needs a house number to be a reliable match
  return a.split(/\s+/).map((w) => STREET_WORDS[w] ?? w).filter((w) => w !== "UNIT").join(" ") || null;
}
const sameArea = (a: { zip?: string | null; city?: string | null }, b: { zip?: string | null; city?: string | null }) => {
  if (a.zip && b.zip) return a.zip.slice(0, 5) === b.zip.slice(0, 5);
  if (a.city && b.city) return a.city.trim().toUpperCase() === b.city.trim().toUpperCase();
  return true;
};

/** Last 10 digits of a phone number, for comparing numbers written different ways. */
export const phoneDigits = (p?: string | null) => (p ?? "").replace(/\D/g, "").slice(-10);
export const formatPhone = (p: string) => {
  const d = phoneDigits(p);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p.trim();
};

export const normCounty = (c: string) => c.trim().replace(/\s+county$/i, "").replace(/\b\w/g, (x) => x.toUpperCase());
/** Strips punctuation. Monterey APNs are 12 digits; lists that print only the first 9 get "000" added. */
export const normApn = (apn: string, county?: string) => {
  const a = apn.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  if (county && normCounty(county) === "Monterey" && /^\d{9}$/.test(a)) return a + "000";
  return a;
};

// Drops undefined keys so a partial source (e.g. a tax list) never blanks fields set by a richer one.
const defined = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "")) as Partial<T>;

export type UpsertResult = "added" | "updated" | "skipped";

export type UpsertOpts = {
  createIfMissing?: boolean;
  /** Make a lead for this home. Default: only when the record carries a distress signal,
   *  so a countywide base load doesn't turn every parcel into a lead. */
  createLead?: boolean;
};

export async function upsertRecord(r: NormalizedRecord, source: string, opts: UpsertOpts = {}): Promise<UpsertResult> {
  const createIfMissing = opts.createIfMissing ?? true;
  const wantLead = opts.createLead ?? (r.makeLead || (r.events?.length ?? 0) > 0);
  if ((r.units ?? 1) > MAX_UNITS) return "skipped"; // hard rule: nothing over the unit cap (MAX_UNITS)
  const county = normCounty(r.county);
  const realApn = normApn(r.apn, county);
  const state = (r.state ?? "CA").toUpperCase();
  const addrKey = addressKey(r.address);
  if (!realApn && !addrKey) return "skipped";
  // Homes with no APN get a stand-in key from the address; a later source with the real APN replaces it.
  const apn = realApn || `ADDR${addrKey!.replace(/ /g, "")}`;

  return db.transaction(async (tx) => {
    let found: { id: number; apn: string; signs: string[] } | undefined;
    [found] = realApn ? await tx.select({ id: s.properties.id, apn: s.properties.apn, signs: s.properties.conditionSigns })
      .from(s.properties)
      .where(and(eq(s.properties.apn, realApn), eq(s.properties.county, county), eq(s.properties.state, state))) : [];
    if (!found && addrKey) {
      // Same street address in the same state and zip (or city): it's the same house, so merge instead of adding a duplicate.
      const cands = await tx.select({ id: s.properties.id, apn: s.properties.apn, signs: s.properties.conditionSigns, zip: s.properties.zip, city: s.properties.city })
        .from(s.properties).where(and(eq(s.properties.addrKey, addrKey), eq(s.properties.state, state)));
      found = cands.find((c) => sameArea(c, r) && (!realApn || c.apn.startsWith("ADDR")));
      if (found && realApn && found.apn.startsWith("ADDR")) await tx.update(s.properties).set({ apn: realApn, county }).where(eq(s.properties.id, found.id));
    }

    const fields = defined({
      address: r.address, city: r.city, zip: r.zip, lat: r.lat, lng: r.lng, type: r.type,
      units: r.units ?? undefined, beds: r.beds, baths: r.baths, sqft: r.sqft, lotSqft: r.lotSqft,
      yearBuilt: r.yearBuilt, vacant: r.vacant ?? undefined, ownerOccupied: r.ownerOccupied ?? undefined,
      landUse: r.landUse, buildingType: r.buildingType, acquiredYear: r.acquiredYear, addrKey, condition: r.condition,
    });
    if (r.conditionSigns?.length) {
      const signs = [...new Set([...(found?.signs ?? []), ...r.conditionSigns])];
      if (signs.length !== (found?.signs ?? []).length) (fields as Record<string, unknown>).conditionSigns = signs;
    }

    let id: number;
    let result: UpsertResult;
    if (found) {
      id = found.id;
      if (Object.keys(fields).length) await tx.update(s.properties).set({ ...fields, updatedAt: new Date() }).where(eq(s.properties.id, id));
      result = "updated";
    } else {
      if (!createIfMissing) return "skipped";
      [{ id }] = await tx.insert(s.properties).values({ apn, county, state, ...fields }).returning({ id: s.properties.id });
      result = "added";
    }
    if (wantLead) await tx.insert(s.leads).values({ propertyId: id }).onConflictDoNothing();
    if (r.notes?.length || r.followUp) {
      const [lead] = await tx.select({ id: s.leads.id, next: s.leads.nextFollowUp }).from(s.leads).where(eq(s.leads.propertyId, id));
      if (lead) {
        if (r.followUp && !lead.next) await tx.update(s.leads).set({ nextFollowUp: r.followUp }).where(eq(s.leads.id, lead.id));
        // Each note lands once, so importing the same sheet again adds nothing.
        const have = new Set((await tx.select({ body: s.activities.body }).from(s.activities).where(eq(s.activities.leadId, lead.id))).map((a) => a.body));
        for (const n of new Set(r.notes ?? [])) {
          if (!n.trim() || have.has(n)) continue;
          await tx.insert(s.activities).values({ leadId: lead.id, kind: "note", outcome: `imported from ${source}`, body: n });
        }
      }
    }

    if (r.owner?.name) {
      const links = await tx.select({ ownerId: s.propertyOwners.ownerId }).from(s.propertyOwners).where(eq(s.propertyOwners.propertyId, id));
      const o = defined({ mailAddress: r.owner.mailAddress, absentee: r.owner.absentee, outOfState: r.owner.outOfState, deceased: r.owner.deceased, yearsOwned: r.owner.yearsOwned });
      let ownerId: number;
      if (links.length) { ownerId = links[0].ownerId; await tx.update(s.owners).set({ name: r.owner.name, ...o }).where(eq(s.owners.id, ownerId)); }
      else {
        const [{ oid }] = await tx.insert(s.owners).values({ name: r.owner.name, ...o }).returning({ oid: s.owners.id });
        await tx.insert(s.propertyOwners).values({ propertyId: id, ownerId: oid });
        ownerId = oid;
      }
      if (r.owner.phones?.length) {
        // Add only numbers this owner doesn't have yet, so importing the same list twice adds nothing.
        const have = new Set((await tx.select({ phone: s.contacts.phone }).from(s.contacts).where(eq(s.contacts.ownerId, ownerId)))
          .map((c) => phoneDigits(c.phone)));
        for (const ph of r.owner.phones) {
          const d = phoneDigits(ph);
          if (d.length < 10 || have.has(d)) continue;
          have.add(d);
          await tx.insert(s.contacts).values({ ownerId, name: r.owner.name, relation: "owner", phone: formatPhone(ph) });
        }
      }
      if (r.relatives?.length) {
        const existing = await tx.select({ name: s.contacts.name, phone: s.contacts.phone }).from(s.contacts).where(eq(s.contacts.ownerId, ownerId));
        const havePhone = new Set(existing.map((c) => phoneDigits(c.phone)).filter(Boolean));
        const haveName = new Set(existing.filter((c) => !c.phone).map((c) => c.name.toUpperCase()));
        for (const rel of r.relatives) {
          const phones = rel.phones.filter((p) => phoneDigits(p).length >= 10 && !havePhone.has(phoneDigits(p)));
          if (!rel.phones.length) {
            if (haveName.has(rel.name.toUpperCase())) continue;
            haveName.add(rel.name.toUpperCase());
            await tx.insert(s.contacts).values({ ownerId, name: rel.name, relation: rel.relation, note: rel.note ?? null });
          }
          for (const ph of phones) {
            havePhone.add(phoneDigits(ph));
            await tx.insert(s.contacts).values({ ownerId, name: rel.name, relation: rel.relation, phone: formatPhone(ph), note: rel.note ?? null });
          }
        }
      }
    }

    if (r.fin) {
      const fin = defined(r.fin);
      if (fin.valueSource === "county-avm") {
        // A rough county estimate never replaces a value from a better source (RealEstateAPI, manual entry).
        const [cur] = await tx.select({ src: s.finances.valueSource, v: s.finances.estValue }).from(s.finances).where(eq(s.finances.propertyId, id));
        if (cur?.v != null && cur.src && cur.src !== "county-avm") { delete fin.estValue; delete fin.valueSource; }
      }
      if (Object.keys(fin).length)
        await tx.insert(s.finances).values({ propertyId: id, ...fin, asOf: new Date() })
          .onConflictDoUpdate({ target: s.finances.propertyId, set: { ...fin, asOf: new Date() } });
    }

    for (const e of r.events ?? []) {
      await tx.insert(s.distressEvents).values({
        propertyId: id, type: e.type, recordedAt: e.recordedAt ?? null, saleDate: e.saleDate ?? null,
        amount: e.amount ?? null, yearsBehind: e.yearsBehind ?? null,
        docNumber: e.docNumber ?? `${e.type}-${e.recordedAt ?? e.saleDate ?? "na"}`, source,
      }).onConflictDoUpdate({
        target: [s.distressEvents.propertyId, s.distressEvents.type, s.distressEvents.source, s.distressEvents.docNumber],
        set: { amount: e.amount ?? null, yearsBehind: e.yearsBehind ?? null, saleDate: e.saleDate ?? null, active: true },
      });
    }

    if (r.raw !== undefined) await tx.insert(s.rawRecords).values({ propertyId: id, source, data: r.raw as object });
    return result;
  });
}

export async function runImport(records: NormalizedRecord[], source: string, file?: string, opts?: UpsertOpts) {
  const tally = { added: 0, updated: 0, skipped: 0 };
  const errors: string[] = [];
  for (const [i, r] of records.entries()) {
    try { tally[await upsertRecord(r, source, opts)]++; }
    catch (e) { tally.skipped++; errors.push(`row ${i + 1}: ${(e as Error).message}`); }
  }
  await db.insert(s.imports).values({ source, file, ...tally, errors: errors.slice(0, 200) });
  return { ...tally, errors };
}
