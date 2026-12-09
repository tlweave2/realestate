// The target finder. One run does everything the settings allow, in this order:
//   0. County tax notices (free, COUNTY_LISTS_ENABLED=true): new tax default, power to sell and auction
//      lists the Treasurer-Tax Collector posts, read straight from the PDFs.
//   1. County parcels (free, COUNTY_GIS_ENABLED=true): every home up to the unit cap, with size, age,
//      units, assessed value, deed year and map point.
//   2. RealEstateAPI distress search (paid, REAPI_KEY + REAPI_MAX_PER_RUN > 0): pre-foreclosure (NOD),
//      trustee sales and auctions, tax liens, tax delinquency, judgments, probate, with owner, loan and equity.
//   3. RealEstateAPI fill-in (paid, REAPI_ENRICH_MAX > 0): owner, loan and equity for targets the free
//      sources found (trustee notices, tax lists) that still lack them, best scores first.
//   4. Rescore everything.
// Paid steps never run unless their cap is set above 0, so a run can't spend more than the caps allow.
import { sql } from "@/db";
import { runImport } from "./ingest";
import { rescore } from "./rescore";
import { fetchCounty, gisEnabled } from "./sources/montereyGis";
import { listsEnabled, syncCountyLists } from "./sources/countyLists";
import { countDistressed, fetchDistressed, lookupDetail } from "./sources/realestateapi";

export const COUNTY = process.env.TARGET_COUNTY ?? "Monterey";
const cap = (k: string) => Math.max(0, Math.floor(Number(process.env[k] ?? 0)) || 0);

export function discoverPlan() {
  const key = !!process.env.REAPI_KEY;
  return {
    county: gisEnabled(),
    countyLists: listsEnabled(),
    reapiKey: key,
    reapiMaxPerRun: key ? cap("REAPI_MAX_PER_RUN") : 0,
    reapiEnrichMax: key ? cap("REAPI_ENRICH_MAX") : 0,
  };
}

export async function discover(log: (m: string) => void = console.log) {
  const plan = discoverPlan();
  const key = process.env.REAPI_KEY ?? "";

  if (plan.countyLists) {
    const r = await syncCountyLists(COUNTY, log);
    log(`County tax notices: ${r.parcels} parcels from ${r.fresh} new documents.`);
  } else log("County tax notices: off (COUNTY_LISTS_ENABLED is not true).");

  if (plan.county) {
    log("County parcels: loading...");
    const { recs } = await fetchCounty(fetch, log);
    const r = await runImport(recs, "county-gis", `${COUNTY} parcels`, { createLead: false });
    log(`County parcels: ${recs.length} homes (added ${r.added}, updated ${r.updated}).`);
  } else log("County parcels: off (COUNTY_GIS_ENABLED is not true).");

  if (plan.reapiKey) {
    const q = { county: COUNTY, state: "CA", taxDelinquentSinceYear: new Date().getFullYear() - 5 };
    const counts = await countDistressed(key, q);
    log(`RealEstateAPI matches (free count): ${JSON.stringify(counts)}`);
    if (plan.reapiMaxPerRun > 0) {
      const recs = await fetchDistressed(key, q, plan.reapiMaxPerRun);
      const r = await runImport(recs, "realestateapi", `${COUNTY} distress`);
      log(`RealEstateAPI distress pull: ${recs.length} records billed (added ${r.added}, updated ${r.updated}, skipped ${r.skipped}).`);
    } else log("RealEstateAPI distress pull: off (REAPI_MAX_PER_RUN is 0).");

    if (plan.reapiEnrichMax > 0) {
      const need = await sql<{ apn: string }[]>`
        select p.apn from properties p
        join leads l on l.property_id = p.id and l.stage not in ('DEAD','CLOSED')
        left join scores s on s.property_id = p.id
        left join finances f on f.property_id = p.id
        where p.county = ${COUNTY} and p.apn not like 'MANUAL%'
          and exists (select 1 from distress_events e where e.property_id = p.id and e.active)
          and not exists (select 1 from raw_records r where r.property_id = p.id and r.source = 'realestateapi')
          and (f.loan_balance is null or not exists (select 1 from property_owners po where po.property_id = p.id))
        order by s.total desc nulls last limit ${plan.reapiEnrichMax}`;
      let filled = 0;
      for (const { apn } of need) {
        try {
          const rec = await lookupDetail(key, apn, COUNTY);
          if (rec) { rec.events = rec.events ?? []; await runImport([rec], "realestateapi", `detail ${apn}`); filled++; }
        } catch (e) { log(`  ${apn}: ${(e as Error).message}`); }
      }
      log(`RealEstateAPI fill-in: looked up ${need.length}, filled ${filled}.`);
    } else log("RealEstateAPI fill-in: off (REAPI_ENRICH_MAX is 0).");
  } else log("RealEstateAPI: no key set, so pre-foreclosure, liens and owners come only from imports.");

  log(`Scored ${await rescore()} homes.`);
}
