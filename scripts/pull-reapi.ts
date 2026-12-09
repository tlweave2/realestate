// Costs money: RealEstateAPI bills per record returned.
//   npm run pull:reapi -- --county "San Joaquin" --state CA            -> counts only, shows the most it could cost
//   npm run pull:reapi -- --county "San Joaquin" --state CA --max 200  -> pulls up to 200 records
import { countDistressed, fetchDistressed } from "@/lib/sources/realestateapi";
import { runImport } from "@/lib/ingest";
import { rescore } from "@/lib/rescore";
import { sql } from "@/db";
import { args } from "./_args";

const { flags } = args();
const key = process.env.REAPI_KEY;
if (!key) {
  console.error("REAPI_KEY is not set. Add it to .env once you have a RealEstateAPI account.");
  process.exit(1);
}
if (!flags.county || !flags.state) {
  console.error("usage: pull:reapi --county NAME --state CA [--max N] [--tax-since YEAR]");
  process.exit(1);
}
const q = {
  county: flags.county,
  state: flags.state,
  taxDelinquentSinceYear: flags["tax-since"] ? Number(flags["tax-since"]) : undefined,
};

if (!flags.max) {
  const c = await countDistressed(key, q);
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  console.log("matches per signal:", c);
  console.log(`up to ${total} records (overlaps are merged on pull). At $0.10/record that is at most $${(total * 0.1).toFixed(2)}.`);
  console.log("Run again with --max N to pull.");
} else {
  const recs = await fetchDistressed(key, q, Number(flags.max));
  const r = await runImport(recs, "realestateapi", `${flags.county}, ${flags.state}`);
  console.log(`pulled ${recs.length}; added ${r.added}, updated ${r.updated}, skipped ${r.skipped}`);
  console.log("scored", await rescore());
}
await sql.end();
