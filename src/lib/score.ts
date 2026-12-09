// Scoring rules from the plan doc. Pure functions: no DB access, easy to test and tune.

export type EventIn = {
  type: string;
  recordedAt?: string | null; // YYYY-MM-DD
  saleDate?: string | null;
  amount?: number | null;
  yearsBehind?: number | null;
  active?: boolean;
};

export type ScoreIn = {
  units: number;
  beds?: number | null;
  baths?: number | null;
  sqft?: number | null;
  yearBuilt?: number | null;
  vacant?: boolean | null;
  ownerOccupied?: boolean | null;
  condition?: number | null; // 1-5
  acquiredYear?: number | null; // year of the current deed, from county records
  owner?: { absentee?: boolean | null; outOfState?: boolean | null; deceased?: boolean | null; yearsOwned?: number | null } | null;
  events: EventIn[];
  fin?: { arv?: number | null; estValue?: number | null; loanBalance?: number | null; equityPct?: number | null; repairEstimate?: number | null } | null;
  matchesBuyer?: boolean;
};

export type ScoreOut = { quality: number; motivation: number; deal: number; total: number; flags: string[]; reasons: string[] };

export const W = { motivation: 0.45, deal: 0.35, quality: 0.2 };
// Unit cap is a setting (MAX_UNITS in .env). Tim confirmed 3 on Dec 8, 2026, and it may change.
export const MAX_UNITS = Number(process.env.MAX_UNITS ?? 3);

const DAY = 86_400_000;
const daysBetween = (a: Date, b: string) => Math.round((new Date(b + "T00:00:00Z").getTime() - a.getTime()) / DAY);
const cap = (n: number, max = 100) => Math.max(0, Math.min(max, Math.round(n)));

export function score(p: ScoreIn, now = new Date()): ScoreOut {
  const reasons: string[] = [];
  const flags: string[] = [];
  const ev = p.events.filter((e) => e.active !== false);
  const has = (t: string) => ev.filter((e) => e.type === t);

  // ---- Motivation ----
  let m = 0;
  const add = (pts: number, why: string) => { if (pts > 0) { m += pts; reasons.push(`+${pts} motivation: ${why}`); } };

  const upcoming = [...has("NOTICE_OF_SALE"), ...has("AUCTION")]
    .filter((e) => e.saleDate)
    .map((e) => daysBetween(now, e.saleDate!))
    .filter((d) => d >= 0)
    .sort((a, b) => a - b)[0];
  if (upcoming !== undefined) {
    if (upcoming <= 5) flags.push("TOO_LATE");
    else if (upcoming <= 45) add(35, `foreclosure sale in ${upcoming} days`);
    else add(20, `foreclosure sale in ${upcoming} days`);
  }
  const nod = has("NOD").find((e) => e.recordedAt && -daysBetween(now, e.recordedAt) <= 90);
  if (nod) add(30, `notice of default recorded ${nod.recordedAt}`);
  else if (has("NOD").length) add(15, "older notice of default");

  if (has("TAX_AUCTION").length) add(30, "on county tax auction list");
  const td = has("TAX_DEFAULT")[0];
  if (td) {
    const yrs = td.yearsBehind ?? 1;
    add(Math.min(25, 10 + 5 * yrs), `property taxes in default ${yrs} yr${yrs === 1 ? "" : "s"}${td.amount ? ` ($${Math.round(td.amount).toLocaleString()} to redeem)` : ""}`);
  }
  const liens = has("INVOLUNTARY_LIEN").length + has("TAX_LIEN").length;
  if (liens) add(Math.min(20, 10 * liens), `${liens} lien${liens > 1 ? "s" : ""}`);
  if (p.owner?.deceased || has("PROBATE").length) add(15, "owner deceased or in probate");
  if (has("JUDGMENT").length) add(10, "judgment against owner");
  if (p.vacant) add(10, "vacant");
  if (p.owner?.absentee || p.owner?.outOfState) add(5, p.owner?.outOfState ? "out-of-state owner" : "absentee owner");
  const yearsOwned = p.owner?.yearsOwned ?? (p.acquiredYear ? now.getFullYear() - p.acquiredYear : null);
  if ((yearsOwned ?? 0) >= 15) add(5, `owned ${yearsOwned} years`);
  const motivation = cap(m);

  // ---- Deal ----
  let d = 0;
  const f = p.fin ?? {};
  const val = f.arv ?? f.estValue ?? null;
  const loan = f.loanBalance ?? 0;
  const lienAmt = [...has("INVOLUNTARY_LIEN"), ...has("TAX_LIEN"), ...has("JUDGMENT")].reduce((s, e) => s + (e.amount ?? 0), 0);
  const taxAmt = has("TAX_DEFAULT").reduce((s, e) => s + (e.amount ?? 0), 0);
  const debt = loan + lienAmt + taxAmt;
  const loanKnown = f.loanBalance != null || f.equityPct != null;
  const eqPct = f.equityPct ?? (val && loanKnown ? ((val - debt) / val) * 100 : null);
  if (!loanKnown) {
    // No loan data (county records don't carry it). Long ownership is the best free hint of equity.
    if ((yearsOwned ?? 0) >= 20) { d += 35; reasons.push(`+35 deal: owned ${yearsOwned} years, likely high equity (estimate, no loan data)`); }
    else if ((yearsOwned ?? 0) >= 10) { d += 20; reasons.push(`+20 deal: owned ${yearsOwned} years, some equity likely (estimate, no loan data)`); }
  }
  if (eqPct != null) {
    if (eqPct >= 50) { d += 50; reasons.push(`+50 deal: ${Math.round(eqPct)}% equity`); }
    else if (eqPct >= 30) { d += 35; reasons.push(`+35 deal: ${Math.round(eqPct)}% equity`); }
    else if (eqPct >= 20) { d += 20; reasons.push(`+20 deal: ${Math.round(eqPct)}% equity`); }
  }
  if (val && loanKnown) {
    const mao = val * 0.7 - (f.repairEstimate ?? 0);
    if (debt < mao) { d += 50; reasons.push(`+50 deal: debt $${Math.round(debt).toLocaleString()} under MAO $${Math.round(mao).toLocaleString()}`); }
    else if (debt <= mao * 1.1) { d += 20; reasons.push(`+20 deal: debt within 10% of MAO`); }
  }
  let deal = cap(d);
  if (eqPct != null && eqPct < 20) { deal = Math.min(deal, 10); flags.push("LOW_EQUITY"); }

  // ---- Quality ----
  let q = 0;
  const qa = (pts: number, why: string) => { q += pts; reasons.push(`+${pts} quality: ${why}`); };
  if ((p.beds ?? 0) >= 3) qa(20, `${p.beds} beds`);
  if ((p.baths ?? 0) >= 2) qa(15, `${p.baths} baths`);
  if (p.sqft && p.sqft >= 1100 && p.sqft <= 2500) qa(15, `${p.sqft.toLocaleString()} sq ft`);
  if ((p.yearBuilt ?? 0) >= 1960) qa(10, `built ${p.yearBuilt}`);
  if (p.condition) qa(Math.round(((p.condition - 1) / 4) * 25), `condition ${p.condition}/5`);
  if (p.matchesBuyer) qa(15, "matches a buyer's buy box");
  const quality = cap(q);

  // ---- Flags ----
  if (p.units > MAX_UNITS) flags.push("OVER_UNIT_CAP");
  const inForeclosure = has("NOD").length + has("NOTICE_OF_SALE").length + has("AUCTION").length > 0;
  if (inForeclosure && p.ownerOccupied !== false) flags.push("EQUITY_PURCHASER_RULES");

  const total = cap(W.motivation * motivation + W.deal * deal + W.quality * quality);
  return { quality, motivation, deal, total, flags, reasons };
}
