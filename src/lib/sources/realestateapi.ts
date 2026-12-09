// RealEstateAPI connector. Docs: https://developer.realestateapi.com/reference/property-search-api
// POST https://api.realestateapi.com/v2/PropertySearch, header x-api-key, max 250 results per request.
//
// Field names below come from the docs' sample response (marked "old" by RealEstateAPI).
// Fields the sample didn't show (apn, dates) are read defensively; check them on the first real pull.
import type { NormalizedRecord, NormalizedEvent } from "../ingest";
import { MAX_UNITS } from "../score";

const URL = "https://api.realestateapi.com/v2/PropertySearch";
const PAGE = 250;

export type DistressQuery = {
  county: string;
  state: string;
  signals?: Array<"pre_foreclosure" | "auction" | "tax_lien" | "judgment" | "vacant">;
  taxDelinquentSinceYear?: number;
};

type Fetch = typeof fetch;

function body(q: DistressQuery, extra: Record<string, unknown>) {
  const b: Record<string, unknown> = {
    county: q.county, state: q.state,
    units_max: MAX_UNITS,           // unit cap setting (3 for now)
    ...extra,
  };
  const sig = q.signals ?? ["pre_foreclosure", "auction", "tax_lien"];
  // Each signal is its own search; an OR across flags isn't documented, so we run them separately.
  return sig.map((s) => ({ ...b, [s]: true }))
    .concat(q.taxDelinquentSinceYear ? [{ ...b, tax_delinquent_year_min: q.taxDelinquentSinceYear }] : []);
}

async function post(key: string, payload: unknown, f: Fetch) {
  const res = await f(URL, { method: "POST", headers: { "x-api-key": key, "content-type": "application/json" }, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error(`RealEstateAPI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json() as Promise<{ data?: unknown[]; resultCount?: number; recordCount?: number }>;
}

/** Counts matches without pulling records, so you see the cost first. */
export async function countDistressed(key: string, q: DistressQuery, f: Fetch = fetch) {
  const counts: Record<string, number> = {};
  for (const b of body(q, { count: true })) {
    const r = await post(key, b, f);
    const label = Object.keys(b).find((k) => b[k as keyof typeof b] === true && k !== "count") ?? "tax_delinquent";
    counts[label] = r.resultCount ?? r.recordCount ?? 0;
  }
  return counts;
}

/** Pulls up to maxRecords properties. maxRecords is required so a pull can never run away on cost. */
export async function fetchDistressed(key: string, q: DistressQuery, maxRecords: number, f: Fetch = fetch) {
  const seen = new Map<string, NormalizedRecord>();
  for (const b of body(q, {})) {
    for (let idx = 0; seen.size < maxRecords; idx += PAGE) {
      const size = Math.min(PAGE, maxRecords - seen.size);
      const r = await post(key, { ...b, size, resultIndex: idx }, f);
      const rows = (r.data ?? []) as Record<string, any>[];
      for (const row of rows) {
        const rec = mapProperty(row);
        if (rec && !seen.has(rec.apn)) seen.set(rec.apn, rec);
      }
      if (rows.length < size) break;
    }
    if (seen.size >= maxRecords) break;
  }
  return [...seen.values()];
}

const d = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 10) : null);
const n = (v: unknown) => (v == null || v === "" || isNaN(Number(v)) ? null : Number(v));

export function mapProperty(r: Record<string, any>): NormalizedRecord | null {
  const a = r.address ?? {};
  const apn = r.apn ?? r.parcelNumber ?? r.propertyInfo?.apn ?? (r.id ? `REAPI-${r.id}` : null);
  const county = a.county ?? r.county;
  if (!apn || !county) return null;
  const units = n(r.unitsCount) ?? 1;
  if (units > MAX_UNITS) return null;

  const t = String(r.propertyType ?? "").toUpperCase();
  const type: NormalizedRecord["type"] = t === "CONDO" ? "CONDO" : t === "MFR" ? "MFR" : t === "SFR" ? "SFR" : "OTHER";

  const events: NormalizedEvent[] = [];
  if (r.preForeclosure) events.push({ type: "NOD", recordedAt: d(r.preForeclosureDate ?? r.foreclosureInfo?.[0]?.recordingDate), docNumber: `reapi-nod-${r.id}` });
  if (r.auction || r.foreclosure) events.push({ type: "NOTICE_OF_SALE", saleDate: d(r.auctionDate ?? r.foreclosureInfo?.[0]?.auctionDate), docNumber: `reapi-sale-${r.id}` });
  if (r.taxLien) events.push({ type: "TAX_LIEN", amount: n(r.taxLienAmount), docNumber: `reapi-taxlien-${r.id}` });
  if (r.taxDelinquentYear) events.push({ type: "TAX_DEFAULT", yearsBehind: Math.max(1, new Date().getFullYear() - Number(r.taxDelinquentYear)), docNumber: `reapi-tax-${r.id}` });
  if (r.judgment) events.push({ type: "JUDGMENT", amount: n(r.lastJudgmentAmount), docNumber: `reapi-judg-${r.id}` });
  if (r.death || r.inherited) events.push({ type: "PROBATE", docNumber: `reapi-probate-${r.id}` });

  const owner = [r.owner1FullName, [r.owner1FirstName, r.owner1LastName].filter(Boolean).join(" ")].find((x) => x && String(x).trim());
  const m = r.mailAddress ?? {};
  return {
    apn: String(apn), county: String(county), state: a.state ?? r.state ?? "CA",
    address: a.street ?? a.address ?? null, city: a.city ?? null, zip: a.zip ?? null,
    lat: n(r.latitude), lng: n(r.longitude), type, units,
    beds: n(r.bedrooms), baths: n(r.bathrooms), sqft: n(r.squareFeet), lotSqft: n(r.lotSquareFeet),
    yearBuilt: n(r.yearBuilt), vacant: !!r.vacant, ownerOccupied: r.ownerOccupied ?? null,
    owner: owner ? {
      name: String(owner), mailAddress: [m.street ?? m.address, m.city, m.state, m.zip].filter(Boolean).join(", ") || null,
      absentee: !!r.absenteeOwner, outOfState: !!r.outOfStateAbsenteeOwner, deceased: !!r.death, yearsOwned: n(r.yearsOwned),
    } : null,
    fin: { estValue: n(r.estimatedValue), estEquity: n(r.estimatedEquity), equityPct: n(r.equityPercent), loanBalance: n(r.openMortgageBalance) },
    events,
    raw: r,
  };
}

const DETAIL_URL = "https://api.realestateapi.com/v2/PropertyDetail";

/** Flattens a PropertyDetail response into the PropertySearch row shape so mapProperty can read it.
 *  Detail nests fields under propertyInfo / ownerInfo / lotInfo / taxInfo; names are read defensively
 *  and should be checked against the first real response. */
export function flattenDetail(d: Record<string, any>, county: string): Record<string, any> {
  const pi = d.propertyInfo ?? {}, oi = d.ownerInfo ?? {}, li = d.lotInfo ?? {}, ti = d.taxInfo ?? {};
  return {
    ...d, ...pi, ...oi,
    apn: li.apn ?? d.apn ?? pi.apn,
    address: { ...(pi.address ?? d.address ?? {}), county: pi.address?.county ?? d.county ?? county },
    squareFeet: pi.livingSquareFeet ?? pi.buildingSquareFeet ?? d.squareFeet,
    lotSquareFeet: li.lotSquareFeet ?? d.lotSquareFeet,
    taxDelinquentYear: ti.taxDelinquentYear ?? d.taxDelinquentYear,
    mailAddress: oi.mailAddress ?? d.mailAddress,
  };
}

/** One property by APN. Billed as one record. Used to add owner, loan and equity to targets that
 *  free sources found (trustee notices, tax lists, county parcels). */
export async function lookupDetail(key: string, apn: string, county: string, state = "CA", f: Fetch = fetch) {
  const res = await f(DETAIL_URL, {
    method: "POST", headers: { "x-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ apn, county, state }),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`RealEstateAPI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = (await res.json()) as { data?: Record<string, any> };
  if (!j.data || !Object.keys(j.data).length) return null;
  const rec = mapProperty(flattenDetail(j.data, county));
  if (rec) rec.apn = apn; // keep our APN format so the record merges onto the home we already have
  return rec;
}
