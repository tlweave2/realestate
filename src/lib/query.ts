// The one search over every parcel in the database (leads or not). The Search page, the JSON API
// and the CSV export all call this, so the CRM and outside tools see the same ranked results.
import { sql } from "@/db";
import { normApn, normCounty, upsertRecord } from "./ingest";
import { rescore } from "./rescore";
import { gisEnabled, lookupApn } from "./sources/montereyGis";

export type SearchParams = {
  q?: string; county?: string; city?: string; zip?: string; signal?: string;
  minScore?: number; minBeds?: number; leadsOnly?: boolean; distressedOnly?: boolean;
  page?: number; per?: number;
};

export type PropertyRow = {
  id: number; apn: string; county: string; address: string | null; city: string | null; zip: string | null;
  lat: number | null; lng: number | null; type: string; units: number; beds: number | null; baths: number | null;
  sqft: number | null; year_built: number | null; acquired_year: number | null;
  est_value: number | null; value_source: string | null; loan_balance: number | null;
  total: number | null; motivation: number | null; deal: number | null; quality: number | null; flags: string[] | null;
  lead_id: number | null; stage: string | null; signals: string[] | null; next_sale: string | null; owner: string | null;
};

export function readParams(get: (k: string) => string | null | undefined): SearchParams {
  const n = (k: string) => { const v = Number(get(k)); return Number.isFinite(v) && v > 0 ? v : undefined; };
  const t = (k: string) => (get(k) ?? "").trim() || undefined;
  return {
    q: t("q"), county: t("county"), city: t("city"), zip: t("zip"), signal: t("signal"),
    minScore: n("min"), minBeds: n("beds"), leadsOnly: get("leads") === "1", distressedOnly: get("distressed") === "1",
    page: n("page"), per: n("per"),
  };
}

export async function searchProperties(p: SearchParams) {
  const per = Math.min(p.per ?? 100, 500);
  const page = Math.max(1, p.page ?? 1);
  const text = p.q ?? "";
  const digits = text.replace(/[^0-9A-Za-z]/g, "");
  const rows = await sql<PropertyRow[]>`
    select p.id, p.apn, p.county, p.address, p.city, p.zip, p.lat, p.lng, p.type, p.units, p.beds, p.baths, p.sqft,
           p.year_built, p.acquired_year, f.est_value, f.value_source, f.loan_balance,
           s.total, s.motivation, s.deal, s.quality, s.flags, l.id as lead_id, l.stage,
           (select array_agg(distinct e.type::text) from distress_events e where e.property_id = p.id and e.active) as signals,
           (select min(e.sale_date)::text from distress_events e where e.property_id = p.id and e.active and e.sale_date >= current_date) as next_sale,
           (select o.name from property_owners po join owners o on o.id = po.owner_id where po.property_id = p.id limit 1) as owner
    from properties p
    left join scores s on s.property_id = p.id
    left join finances f on f.property_id = p.id
    left join leads l on l.property_id = p.id
    where true
      ${p.county ? sql`and p.county = ${normCounty(p.county)}` : sql``}
      ${p.city ? sql`and p.city ilike ${p.city}` : sql``}
      ${p.zip ? sql`and p.zip = ${p.zip}` : sql``}
      ${p.minBeds ? sql`and coalesce(p.beds, 0) >= ${p.minBeds}` : sql``}
      ${p.minScore ? sql`and coalesce(s.total, 0) >= ${p.minScore}` : sql``}
      ${p.leadsOnly ? sql`and l.id is not null` : sql``}
      ${p.signal ? sql`and exists (select 1 from distress_events e where e.property_id = p.id and e.active and e.type = ${p.signal})` : sql``}
      ${p.distressedOnly ? sql`and exists (select 1 from distress_events e where e.property_id = p.id and e.active)` : sql``}
      ${text ? sql`and (p.address ilike ${"%" + text + "%"} ${digits.length >= 3 ? sql`or p.apn like ${digits + "%"}` : sql``}
                   or exists (select 1 from property_owners po join owners o on o.id = po.owner_id
                              where po.property_id = p.id and o.name ilike ${"%" + text + "%"}))` : sql``}
    order by s.total desc nulls last, p.id
    limit ${per + 1} offset ${(page - 1) * per}`;
  return { page, per, more: rows.length > per, rows: rows.slice(0, per) };
}

export async function propertyDetail(apn: string, county = "Monterey") {
  const id = normApn(apn, county);
  const [p] = await sql<PropertyRow[]>`
    select p.*, f.est_value, f.value_source, f.loan_balance, f.assessed_value, f.arv, f.repair_estimate, f.equity_pct,
           s.total, s.motivation, s.deal, s.quality, s.flags, s.reasons, l.id as lead_id, l.stage, l.next_follow_up::text
    from properties p left join scores s on s.property_id = p.id left join finances f on f.property_id = p.id
    left join leads l on l.property_id = p.id
    where p.apn = ${id} and p.county = ${normCounty(county)}`;
  if (!p) return null;
  const [events, owners] = await Promise.all([
    sql`select type, recorded_at::text, sale_date::text, amount, years_behind, doc_number, source, active
        from distress_events where property_id = ${p.id} order by recorded_at desc nulls last`,
    sql`select o.name, o.mail_address, o.absentee, o.out_of_state, o.deceased, o.years_owned
        from property_owners po join owners o on o.id = po.owner_id where po.property_id = ${p.id}`,
  ]);
  return { ...p, events, owners };
}

/** Finds a parcel, asking the county's public map service for it when it isn't stored yet
 *  (only when the county feed is turned on). New parcels are saved and scored, not made leads. */
export async function findOrFetch(apn: string, county = "Monterey") {
  const have = await propertyDetail(apn, county);
  if (have || normCounty(county) !== "Monterey" || !gisEnabled()) return { detail: have, fetched: false };
  const rec = await lookupApn(apn);
  if (!rec) return { detail: null, fetched: true };
  if (rec.sqft && rec.fin && rec.fin.estValue == null) {
    // Same free estimate the full sync uses: median $/sqft of homes in the city bought in the last 2 years.
    const yr = new Date().getFullYear() - 2;
    const [m] = await sql<{ ppsf: number | null; n: number }[]>`
      select percentile_cont(0.5) within group (order by f.assessed_value / p.sqft) as ppsf, count(*)::int as n
      from properties p join finances f on f.property_id = p.id
      where p.county = 'Monterey' and p.city = ${rec.city ?? ""} and p.acquired_year >= ${yr} and p.sqft > 300 and f.assessed_value > 0`;
    if (m?.ppsf && m.n >= 5) { rec.fin.estValue = Math.round((m.ppsf * rec.sqft) / 1000) * 1000; rec.fin.valueSource = "county-avm"; }
  }
  await upsertRecord(rec, "county-gis", { createLead: false });
  const detail = await propertyDetail(apn, county);
  if (detail) await rescore([detail.id]);
  return { detail: await propertyDetail(apn, county), fetched: true };
}
