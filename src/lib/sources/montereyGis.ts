// Monterey County's public parcel map service (ArcGIS REST), checked Dec 9, 2026:
//   Land_Records/PARCEL_SITUS_ADDRESS  table 1  APN, SITUS1 (street), SITUS_CITY, SITUS_ZIP
//   Land_Records/PARCEL_PHYS_CHARS     table 1  APN, BLDNG_TYPE, NUM_BDRM, NUM_BATH_F/H, BLDG_SQFT, YEAR_BUILT, LAND_SQFT
//   Land_Records/PARCEL_ASSESSMENT     table 1  APN, CUR_DOC_NUM (starts with the deed's year), LAND_USE, LAND_VAL, STRUCT_VALUE
//   Land_Records/Parcel_Centroids      layer 0  APN + a point per parcel
// The county refreshes these every weekday at 6 AM. Owner names are not published online.
//
// Use: the county's GIS disclaimer says the data is provided "as is". The county website's general
// disclaimer says its content is for personal, non-commercial viewing. Nothing here runs until
// COUNTY_GIS_ENABLED=true, so whoever runs the CRM decides that. Requests are paged at the server's
// 2,000-row limit with a pause between pages.
import type { NormalizedRecord } from "../ingest";
import { MAX_UNITS } from "../score";

export const GIS_BASE = process.env.MONTEREY_GIS_BASE ?? "https://maps.co.monterey.ca.us/server/rest/services/Land_Records";
const UA = "WholesaleCRM/1.0 (parcel sync; low rate)";
const PAGE = 2000;
type Fetch = typeof fetch;
type Attrs = Record<string, any>;

export const gisEnabled = () => process.env.COUNTY_GIS_ENABLED === "true";
const delayMs = () => Number(process.env.COUNTY_GIS_DELAY_MS ?? 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Building types the county uses, mapped to our types and unit counts. Anything else is not a home.
export const RESIDENTIAL: Record<string, { type: NonNullable<NormalizedRecord["type"]>; units: number }> = {
  "Single Family Residence": { type: "SFR", units: 1 },
  "Condo SFR": { type: "CONDO", units: 1 },
  "Mobile Home SFR": { type: "SFR", units: 1 },
  "Duplex": { type: "MFR", units: 2 },
  "Triplex": { type: "MFR", units: 3 },
  "Fourplex": { type: "MFR", units: 4 },
};

async function query(service: string, layer: number, params: Record<string, string>, f: Fetch, onPage?: (n: number) => void) {
  const out: { attributes: Attrs; geometry?: { x: number; y: number } }[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const q = new URLSearchParams({ f: "json", outFields: "*", returnGeometry: "false", orderByFields: "OBJECTID", resultOffset: String(offset), resultRecordCount: String(PAGE), ...params });
    const res = await f(`${GIS_BASE}/${service}/MapServer/${layer}/query`, {
      method: "POST", // long where clauses fit in a POST body
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA },
      body: q.toString(),
    });
    if (!res.ok) throw new Error(`County GIS ${service} ${res.status}`);
    const j = (await res.json()) as { features?: typeof out; exceededTransferLimit?: boolean; error?: { message: string } };
    if (j.error) throw new Error(`County GIS ${service}: ${j.error.message}`);
    out.push(...(j.features ?? []));
    onPage?.(out.length);
    if (!j.exceededTransferLimit || !j.features?.length) break;
    await sleep(delayMs());
  }
  return out;
}

const clean = (v: unknown) => (typeof v === "string" ? v.trim() : v);
const title = (v?: string | null) => (v ? v.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : null);
export const deedYear = (doc?: string | null, now = new Date()) => {
  const y = Number(String(doc ?? "").trim().slice(0, 4));
  return y >= 1900 && y <= now.getFullYear() ? y : null;
};

export type GisRows = { phys: Attrs[]; situs: Attrs[]; assess: Attrs[]; points: { apn: string; lat: number; lng: number }[] };

/** Joins the four county tables by APN into one record per home. Pure, so it can be tested. */
export function buildRecords(rows: GisRows, now = new Date()): NormalizedRecord[] {
  const homes = new Map<string, { units: number; beds: number; baths: number; sqft: number; year: number | null; types: string[]; lot: number | null }>();
  for (const a of rows.phys) {
    const t = RESIDENTIAL[clean(a.BLDNG_TYPE) as string];
    if (!t) continue;
    const apn = String(a.APN).trim();
    const h = homes.get(apn) ?? { units: 0, beds: 0, baths: 0, sqft: 0, year: null, types: [], lot: null };
    h.units += t.units;
    h.beds += a.NUM_BDRM ?? 0;
    h.baths += (a.NUM_BATH_F ?? 0) + 0.5 * (a.NUM_BATH_H ?? 0);
    h.sqft += a.BLDG_SQFT ?? 0;
    if (a.YEAR_BUILT && (!h.year || a.YEAR_BUILT < h.year)) h.year = a.YEAR_BUILT;
    h.types.push(clean(a.BLDNG_TYPE) as string);
    h.lot = h.lot ?? (a.LAND_SQFT || null);
    homes.set(apn, h);
  }
  const situs = new Map<string, Attrs>();
  for (const a of rows.situs) {
    const apn = String(a.APN).trim();
    const cur = situs.get(apn);
    if (!cur || (a.SEQ ?? 99) < (cur.SEQ ?? 99)) situs.set(apn, a);
  }
  const assess = new Map(rows.assess.map((a) => [String(a.APN).trim(), a]));
  const points = new Map(rows.points.map((p) => [p.apn, p]));

  const out: NormalizedRecord[] = [];
  for (const [apn, h] of homes) {
    const s = situs.get(apn), a = assess.get(apn), pt = points.get(apn);
    const assessed = a ? (a.LAND_VAL ?? 0) + (a.STRUCT_VALUE ?? 0) : null;
    const typeName = h.types[0];
    out.push({
      apn, county: "Monterey", state: "CA",
      address: (clean(s?.SITUS1) as string) || null,
      city: title(clean(s?.SITUS_CITY) as string) || null,
      zip: (clean(s?.SITUS_ZIP) as string) || null,
      lat: pt?.lat ?? null, lng: pt?.lng ?? null,
      type: h.units > 1 ? "MFR" : RESIDENTIAL[typeName].type,
      units: h.units, beds: h.beds || null, baths: h.baths || null, sqft: h.sqft ? Math.round(h.sqft) : null,
      lotSqft: h.lot ? Math.round(h.lot) : null, yearBuilt: h.year,
      landUse: (clean(a?.LAND_USE) as string) || null, buildingType: h.types.join(", "),
      acquiredYear: deedYear(a?.CUR_DOC_NUM, now),
      fin: assessed ? { assessedValue: assessed } : null,
    });
  }
  return out;
}

/** Free value estimate: in California a sale resets the assessed value to the price paid, so homes
 *  bought in the last two years show what similar homes sell for. Median $/sq ft by city, times sq ft. */
export function addValueEstimates(recs: NormalizedRecord[], now = new Date()) {
  const recent = new Map<string, number[]>();
  const all: number[] = [];
  for (const r of recs) {
    const v = r.fin?.assessedValue;
    if (!v || !r.sqft || r.sqft < 400 || !r.acquiredYear || r.acquiredYear < now.getFullYear() - 1) continue;
    const ppsf = v / r.sqft;
    if (ppsf < 50 || ppsf > 3000) continue;
    const k = r.city ?? "";
    recent.set(k, [...(recent.get(k) ?? []), ppsf]);
    all.push(ppsf);
  }
  const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const byCity = new Map([...recent].filter(([, v]) => v.length >= 5).map(([k, v]) => [k, median(v)]));
  const county = all.length >= 5 ? median(all) : null;
  for (const r of recs) {
    const ppsf = byCity.get(r.city ?? "") ?? county;
    if (!ppsf || !r.sqft) continue;
    r.fin = { ...(r.fin ?? {}), estValue: Math.round((ppsf * r.sqft) / 1000) * 1000, valueSource: "county-avm" };
  }
  return { byCity: Object.fromEntries(byCity), county };
}

function assertEnabled() {
  if (!gisEnabled()) throw new Error("County GIS feed is off. Set COUNTY_GIS_ENABLED=true to use it.");
}

/** Pulls every home (up to the unit cap) in the county. About 200 requests; a few minutes. */
export async function fetchCounty(f: Fetch = fetch, log: (m: string) => void = () => {}) {
  assertEnabled();
  const types = Object.entries(RESIDENTIAL).filter(([, v]) => v.units <= MAX_UNITS).map(([k]) => `'${k}'`).join(",");
  log("physical characteristics...");
  const phys = (await query("PARCEL_PHYS_CHARS", 1, { where: `BLDNG_TYPE IN (${types})` }, f, (n) => log(`  ${n}`))).map((x) => x.attributes);
  log("addresses...");
  const situs = (await query("PARCEL_SITUS_ADDRESS", 1, { where: "1=1", outFields: "APN,SEQ,SITUS1,SITUS_CITY,SITUS_ZIP" }, f, (n) => log(`  ${n}`))).map((x) => x.attributes);
  log("assessments...");
  const assess = (await query("PARCEL_ASSESSMENT", 1, { where: "1=1", outFields: "APN,CUR_DOC_NUM,LAND_USE,LAND_VAL,STRUCT_VALUE" }, f, (n) => log(`  ${n}`))).map((x) => x.attributes);
  log("map points...");
  const pts = await query("Parcel_Centroids", 0, { where: "1=1", outFields: "APN", returnGeometry: "true", outSR: "4326" }, f, (n) => log(`  ${n}`));
  const points = pts.filter((p) => p.geometry).map((p) => ({ apn: String(p.attributes.APN).trim(), lat: p.geometry!.y, lng: p.geometry!.x }));
  const recs = buildRecords({ phys, situs, assess, points });
  const avm = addValueEstimates(recs);
  return { recs, avm };
}

/** Looks up one parcel live (4 small requests). Returns null when the parcel isn't a home. */
export async function lookupApn(apn: string, f: Fetch = fetch) {
  assertEnabled();
  const a = apn.replace(/\D/g, "");
  const id = a.length === 9 ? a + "000" : a;
  if (id.length !== 12) throw new Error("Monterey APNs have 12 digits, like 001-011-004-000.");
  const where = { where: `APN='${id}'` };
  const [phys, situs, assess, pts] = await Promise.all([
    query("PARCEL_PHYS_CHARS", 1, where, f), query("PARCEL_SITUS_ADDRESS", 1, where, f),
    query("PARCEL_ASSESSMENT", 1, where, f), query("Parcel_Centroids", 0, { ...where, returnGeometry: "true", outSR: "4326" }, f),
  ]);
  const [rec] = buildRecords({
    phys: phys.map((x) => x.attributes), situs: situs.map((x) => x.attributes), assess: assess.map((x) => x.attributes),
    points: pts.filter((p) => p.geometry).map((p) => ({ apn: id, lat: p.geometry!.y, lng: p.geometry!.x })),
  });
  return rec ?? null;
}
