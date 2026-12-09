// 1) python3 -I scripts/parse_tax_list.py default list.pdf > list.csv   (or default_situs / auction)
// 2) npm run import:tax -- list.csv --county Monterey --kind default --fy 2024
//    npm run import:tax -- auction.csv --county "San Joaquin" --kind auction --sale 2027-03-17
import { readFileSync } from "node:fs";
import { parseTaxListCsv } from "@/lib/sources/taxList";
import { runImport } from "@/lib/ingest";
import { rescore } from "@/lib/rescore";
import { sql } from "@/db";
import { args } from "./_args";

const { flags, pos } = args();
if (!pos[0] || !flags.county) {
  console.error("usage: import:tax FILE --county NAME [--kind default|auction] [--fy YEAR] [--sale YYYY-MM-DD]");
  process.exit(1);
}
const kind = (flags.kind as "default" | "auction") ?? "default";
const recs = parseTaxListCsv(readFileSync(pos[0], "utf8"), {
  county: flags.county,
  kind,
  defaultedFiscalYear: flags.fy ? Number(flags.fy) : undefined,
  saleDate: flags.sale,
});
const r = await runImport(recs, `tax-${kind}-${flags.county}`, pos[0]);
console.log(`added ${r.added}, updated ${r.updated}, skipped ${r.skipped}`);
console.log("scored", await rescore());
await sql.end();
