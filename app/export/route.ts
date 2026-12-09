// CSV download of the current search (same filters as /search), for mailers and dialers.
import type { NextRequest } from "next/server";
import { readParams, searchProperties } from "@/lib/query";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const s = v == null ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(req: NextRequest) {
  const p = readParams((k) => req.nextUrl.searchParams.get(k));
  const cols = ["apn", "county", "address", "city", "zip", "owner", "units", "beds", "baths", "sqft", "year_built",
    "est_value", "loan_balance", "total", "motivation", "deal", "quality", "signals", "next_sale", "stage"] as const;
  const lines = [cols.join(",")];
  for (let page = 1; page <= 100; page++) {
    const r = await searchProperties({ ...p, page, per: 500 });
    for (const row of r.rows) lines.push(cols.map((c) => cell(row[c])).join(","));
    if (!r.more) break;
  }
  return new Response(lines.join("\n") + "\n", {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="properties-${new Date().toISOString().slice(0, 10)}.csv"` },
  });
}
