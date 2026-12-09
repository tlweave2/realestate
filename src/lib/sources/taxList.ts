// County tax lists (output of scripts/parse_tax_list.py) -> NormalizedRecord.
import Papa from "papaparse";
import type { NormalizedRecord } from "../ingest";

export type TaxListOpts = {
  county: string;
  kind: "default" | "auction";
  defaultedFiscalYear?: number; // e.g. 2023 for parcels defaulted July 1, 2023
  saleDate?: string;            // auction lists: YYYY-MM-DD
  listDate?: string;            // date the county posted the list
};

export function parseTaxListCsv(text: string, o: TaxListOpts): NormalizedRecord[] {
  const { data } = Papa.parse<{ apn: string; owner: string; amount: string; address?: string }>(text, { header: true, skipEmptyLines: true });
  const now = new Date();
  // Taxes default on July 1; count whole tax years unpaid since then.
  const yearsBehind = o.defaultedFiscalYear
    ? Math.max(1, now.getFullYear() - o.defaultedFiscalYear + (now.getMonth() >= 6 ? 1 : 0))
    : 1;
  return data.filter((r) => r.apn).map((r) => ({
    apn: r.apn,
    county: o.county,
    address: r.address || null,
    owner: r.owner ? { name: r.owner } : null,
    events: [o.kind === "auction"
      ? { type: "TAX_AUCTION" as const, amount: Number(r.amount) || null, saleDate: o.saleDate ?? null, recordedAt: o.listDate ?? null, yearsBehind: 5 }
      : { type: "TAX_DEFAULT" as const, amount: Number(r.amount) || null, yearsBehind, recordedAt: o.defaultedFiscalYear ? `${o.defaultedFiscalYear}-07-01` : o.listDate ?? null }],
  }));
}
