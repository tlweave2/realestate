// Parses "Notice of Trustee's Sale" legal notices (pasted text) into sale events.
// California law requires these notices to run in a local newspaper before a foreclosure sale,
// so they are a free source of homes about 3 weeks from auction. Each notice gives the APN,
// the sale date, the unpaid balance (close to the loan payoff), the trustee and the borrower.
import type { NormalizedRecord } from "../ingest";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function toIsoDate(s?: string | null) {
  if (!s) return null;
  let m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  m = s.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (m) {
    const mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    if (mo) return `${m[3]}-${String(mo).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  return null;
}

const money = (s?: string) => (s ? Number(s.replace(/[$,\s]/g, "")) || null : null);
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

export type TrusteeNotice = {
  apn: string; tsNumber: string | null; saleDate: string | null; unpaid: number | null;
  trustee: string | null; trustor: string | null; address: string | null; city: string | null; zip: string | null;
};

export function parseTrusteeNotices(text: string): TrusteeNotice[] {
  const chunks = text.split(/(?=NOTICE\s+OF\s+TRUSTEE['’]?S?\s+SALE)/i).filter((c) => /TRUSTEE['’]?S?\s+SALE/i.test(c));
  const out: TrusteeNotice[] = [];
  for (const raw of chunks) {
    const c = squash(raw);
    // APNs are sometimes printed with stray spaces or a missing dash ("011- 012005-000").
    const apnM = c.match(/A\.?\s?P\.?\s?N\.?(?:\s*(?:No\.?|#|Number))?\s*[:.]?\s*((?:\d[\d\s-]{6,22}\d))/i);
    if (!apnM) continue;
    const apn = apnM[1].replace(/[\s-]/g, "");
    if (apn.length < 8) continue;
    const ts = c.match(/T\.?\s?S\.?\s*(?:No\.?|#|Number)\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,30})/i)?.[1] ?? null;
    const saleRaw = c.match(/Date\s+(?:and\s+Time\s+)?of\s+Sale\s*[:.]?\s*([A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{2,4})/i)?.[1]
      ?? c.match(/\bon\s+(\d{1,2}\/\d{1,2}\/\d{2,4}|[A-Za-z]+\s+\d{1,2},\s+\d{4})\s*,?\s*at\s+\d/i)?.[1];
    const unpaid = money(c.match(/unpaid\s+balance(?:\s+and\s+other\s+charges)?[^$]{0,80}\$\s?([\d,]+(?:\.\d{2})?)/i)?.[1]);
    const trustee = c.match(/Duly\s+Appointed\s+Trustee\s*[:.]?\s*(.+?)(?=\s+(?:Recorded|Date of Sale|Place of Sale|Amount|Street|The|Trustor|A\.?P\.?N)\b|$)/i)?.[1] ?? null;
    const trustor = c.match(/Trustor\(?s?\)?\s*[:.]?\s*(.+?)(?=\s+(?:Duly|Recorded|Date|Trustee|Instrument|as\s+Trustor|A\.?P\.?N)\b|[.;]|$)/i)?.[1] ?? null;
    const addrM = c.match(/(?:street\s+address|common\s+designation|property\s+address)[^:]{0,60}:\s*(\d+[^,]{2,80}),\s*([A-Za-z .]+?),?\s*(?:CA|California)\s*(\d{5})/i);
    out.push({
      apn, tsNumber: ts, saleDate: toIsoDate(saleRaw), unpaid,
      trustee: trustee ? trustee.slice(0, 120) : null, trustor: trustor ? trustor.slice(0, 120) : null,
      address: addrM ? squash(addrM[1]) : null, city: addrM ? squash(addrM[2]) : null, zip: addrM?.[3] ?? null,
    });
  }
  return out;
}

export function noticesToRecords(notices: TrusteeNotice[], county: string): NormalizedRecord[] {
  return notices.map((n) => ({
    apn: n.apn, county,
    address: n.address, city: n.city, zip: n.zip,
    owner: n.trustor ? { name: n.trustor } : null,
    fin: n.unpaid ? { loanBalance: n.unpaid } : null,
    events: [{ type: "NOTICE_OF_SALE" as const, saleDate: n.saleDate, amount: n.unpaid, docNumber: n.tsNumber ? `TS-${n.tsNumber}` : null }],
    raw: { source: "trustee-notice", ...n },
  }));
}
