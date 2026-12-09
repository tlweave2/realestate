// npm run import:csv -- leads.csv [--county "San Joaquin"] [--state CA]
import { readFileSync } from "node:fs";
import { parseCsv } from "@/lib/sources/csv";
import { runImport } from "@/lib/ingest";
import { rescore } from "@/lib/rescore";
import { sql } from "@/db";
import { args } from "./_args";

const { flags, pos } = args();
if (!pos[0]) {
  console.error("usage: import:csv FILE [--county NAME] [--state CA]");
  process.exit(1);
}
const { records, problems, mapped } = parseCsv(readFileSync(pos[0], "utf8"), { county: flags.county, state: flags.state });
console.log("columns matched:", mapped);
const r = await runImport(records, "csv", pos[0]);
console.log(`added ${r.added}, updated ${r.updated}, skipped ${r.skipped + problems.length}`);
[...problems, ...r.errors].slice(0, 20).forEach((p) => console.log("  ", p));
console.log("scored", await rescore());
await sql.end();
