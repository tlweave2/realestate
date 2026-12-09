// Monterey County tax notices, fetched from the Treasurer-Tax Collector's pages on countyofmonterey.gov.
// The county posts each newspaper's share of the yearly tax default list, the impending power to sell list
// (5+ years behind) and the internet auction notice as PDFs. Each new PDF is read once: the parser works out
// which notice it is from its own heading, and notices with no parcel list (reminders) are just marked seen.
//
// Off unless COUNTY_LISTS_ENABLED=true: the county website's disclaimer says its materials are for
// personal, non-commercial viewing and may not be reproduced without the county's written permission.
import { sql } from "@/db";
import { runImport, type NormalizedRecord } from "../ingest";
import { runTaxPdf } from "./taxPdf";

export const COUNTY_LIST_PAGES = [
  "https://www.countyofmonterey.gov/government/departments-i-z/treasurer-tax-collector/public-notices",
  "https://www.countyofmonterey.gov/government/departments-i-z/treasurer-tax-collector/property-tax-auction",
];
const UA = "wholesale-crm county notice reader (one request a second)";

export const listsEnabled = () => process.env.COUNTY_LISTS_ENABLED === "true";

type Row = { apn: string; owner: string; amount: string; address: string; defaulted_year: number | null };
type Parsed = { kind: "default" | "power" | "auction" | null; sale_date: string | null; rows: Row[]; unparsed: number };

/** Links to the county's published documents (and any plain PDF links) on a page, one per document. */
export function documentLinks(html: string, base: string) {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    const href = m[1].replace(/&amp;/g, "&");
    let url: URL;
    try { url = new URL(href, base); } catch { continue; }
    if (url.protocol !== "https:" || !/(^|\.)countyofmonterey\.gov$/.test(url.hostname)) continue;
    const doc = url.pathname.match(/showpublisheddocument\/(\d+)/i);
    if (doc) out.set(`doc-${doc[1]}`, url.toString());
    else if (/\.pdf$/i.test(url.pathname)) out.set(`pdf-${url.pathname}`, url.toString());
  }
  return [...out].map(([id, url]) => ({ id, url }));
}

const toIso = (d: string | null) => {
  if (!d) return null;
  const t = new Date(`${d} 12:00 UTC`);
  return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10);
};

/** Parser output -> records. Default and power-to-sell rows are tax defaults dated by the year they defaulted. */
export function noticeToRecords(p: Parsed, county: string, now = new Date()): NormalizedRecord[] {
  if (!p.kind) return [];
  return p.rows.filter((r) => r.apn).map((r) => {
    const amount = Number(r.amount) || null;
    const y = r.defaulted_year;
    const yearsBehind = y ? Math.max(1, now.getFullYear() - y + (now.getMonth() >= 6 ? 1 : 0)) : p.kind === "power" ? 5 : 1;
    return {
      apn: r.apn,
      county,
      address: r.address || null,
      owner: r.owner ? { name: r.owner } : null,
      events: [p.kind === "auction"
        ? { type: "TAX_AUCTION" as const, amount, saleDate: toIso(p.sale_date), recordedAt: null, yearsBehind: 5 }
        : { type: "TAX_DEFAULT" as const, amount, yearsBehind, recordedAt: y ? `${y}-07-01` : null }],
    };
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function syncCountyLists(county: string, log: (m: string) => void = console.log, f: typeof fetch = fetch) {
  const seen = new Set((await sql<{ file: string }[]>`select file from imports where source like 'county-notice%' and file is not null`)
    .map((r) => r.file.split(" ")[0]));
  let docs: { id: string; url: string }[] = [];
  for (const page of COUNTY_LIST_PAGES) {
    try {
      const res = await f(page, { headers: { "user-agent": UA } });
      if (!res.ok) { log(`  ${page}: HTTP ${res.status}`); continue; }
      docs.push(...documentLinks(await res.text(), page));
    } catch (e) { log(`  ${page}: ${(e as Error).message}`); }
    await sleep(1000);
  }
  docs = [...new Map(docs.map((d) => [d.id, d])).values()];
  const fresh = docs.filter((d) => !seen.has(d.id));
  log(`County tax notices: ${docs.length} documents posted, ${fresh.length} new.`);
  let parcels = 0;
  for (const d of fresh) {
    await sleep(1000);
    try {
      const res = await f(d.url, { headers: { "user-agent": UA } });
      const buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok || buf.subarray(0, 4).toString() !== "%PDF") {
        await sql`insert into imports (source, file, errors) values ('county-notice', ${`${d.id} (not a PDF)`}, '[]'::jsonb)`;
        continue;
      }
      const parsed = JSON.parse(await runTaxPdf(buf, "auto")) as Parsed;
      const recs = noticeToRecords(parsed, county);
      if (!recs.length) {
        await sql`insert into imports (source, file, errors) values ('county-notice', ${`${d.id} (no parcel list)`}, '[]'::jsonb)`;
        continue;
      }
      const r = await runImport(recs, `county-notice-${parsed.kind}`, `${d.id} ${d.url}`);
      parcels += recs.length;
      log(`  ${parsed.kind} list ${d.id}: ${recs.length} parcels (added ${r.added}, updated ${r.updated})${parsed.unparsed ? `, ${parsed.unparsed} lines unread` : ""}.`);
    } catch (e) { log(`  ${d.id}: ${(e as Error).message}`); }
  }
  return { documents: docs.length, fresh: fresh.length, parcels };
}
