// Loads every home (up to the unit cap) in Monterey County from the county's public map service.
//   npm run sync:county
// Off unless COUNTY_GIS_ENABLED=true. The county website's terms speak of personal, non-commercial use,
// so turn this on only once you're comfortable with that, or after the county says yes to a data request.
import { fetchCounty, gisEnabled } from "@/lib/sources/montereyGis";
import { runImport } from "@/lib/ingest";
import { rescore } from "@/lib/rescore";
import { sql } from "@/db";

if (!gisEnabled()) {
  console.error("County feed is off. Set COUNTY_GIS_ENABLED=true to run it (see .env.example).");
  process.exit(1);
}
const t0 = Date.now();
const { recs, avm } = await fetchCounty(fetch, console.log);
console.log(`${recs.length} homes; recent-sale $/sqft by city:`, avm.byCity);
const r = await runImport(recs, "county-gis", "Monterey parcels", { createLead: false });
console.log(`added ${r.added}, updated ${r.updated}, skipped ${r.skipped}`);
console.log("scored", await rescore());
console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s`);
await sql.end();
