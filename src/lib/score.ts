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
  condition?: number | null; // 1-5 from a drive-by: 1 = rough shape, 5 = like new
  conditionSigns?: string[] | null; // keys of CONDITION_SIGNS seen from the street or Street View
  acquiredYear?: number | null; // year of the current deed, from county records
  owner?: { name?: string | null; absentee?: boolean | null; outOfState?: boolean | null; deceased?: boolean | null; yearsOwned?: number | null } | null;
  events: EventIn[];
  fin?: { arv?: number | null; estValue?: number | null; loanBalance?: number | null; equityPct?: number | null; repairEstimate?: number | null } | null;
  matchesBuyer?: boolean;
};

export type ScoreOut = { quality: number; motivation: number; deal: number; total: number; flags: string[]; reasons: string[] };

// What a run-down house shows from the street. Points go to the "condition" part of the score:
// the rougher the house, the more likely the owner wants out and the bigger the spread.
export const CONDITION_SIGNS: Record<string, { label: string; pts: number }> = {
  ROOF: { label: "Tarp on roof or broken roof", pts: 20 },
  TRASH: { label: "Trash or junk out front", pts: 15 },
  JUNK_CARS: { label: "Junk cars that haven't moved", pts: 15 },
  GARAGE: { label: "Broken garage door", pts: 10 },
  YARD: { label: "Overgrown yard", pts: 10 },
  BOARDED: { label: "Boarded or broken windows", pts: 15 },
  WORST_ON_STREET: { label: "Worst house on a nicer street", pts: 15 },
};

// Condition counts for more than before: run-down houses are the main thing being hunted.
export const W = { motivation: 0.4, deal: 0.3, quality: 0.3 };
// Unit cap is a setting (MAX_UNITS in .env). Tim confirmed 3 on Dec 8, 2026, and it may change.
export const MAX_UNITS = Number(process.env.MAX_UNITS ?? 3);

/** Owner names that are companies or trusts rather than people. */
export const ENTITY_RE = /\b(LLC|L\.L\.C|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LP|LLP|LTD|TRUST|TR|TRS|TRUSTEE|TRUSTEES|BANK|HOLDINGS|PROPERTIES|INVESTMENTS|INVESTORS|REALTY|PARTNERS|PARTNERSHIP|ASSOCIATION|ASSN|CHURCH|FOUNDATION)\b/i;
export const isEntityOwner = (name?: string | null) => !!name && ENTITY_RE.test(name);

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
  // Pre-foreclosures only count if filed within the last year; older ones everyone already knows about.
  const nod = has("NOD").find((e) => e.recordedAt && -daysBetween(now, e.recordedAt) <= 90);
  const recentNod = has("NOD").find((e) => e.recordedAt && -daysBetween(now, e.recordedAt) <= 365);
  if (nod) add(30, `notice of default recorded ${nod.recordedAt}`);
  else if (recentNod) add(15, `notice of default recorded ${recentNod.recordedAt}`);

  if (has("TAX_AUCTION").length) add(30, "on county tax auction list");
  const td = has("TAX_DEFAULT")[0];
  if (td) {
    // Years behind and the amount owed both count: the longest and biggest tax debts rank first.
    // Under 2 years behind is common and often caught up, so it only gets a little.
    const yrs = td.yearsBehind ?? 1;
    const owed = has("TAX_DEFAULT").reduce((s, e) => s + (e.amount ?? 0), 0);
    const yrPts = yrs < 2 ? 5 : Math.min(30, 10 + 5 * yrs);
    const owedPts = owed >= 20_000 ? 15 : owed >= 10_000 ? 10 : owed >= 5_000 ? 5 : 0;
    add(yrPts + owedPts, `property taxes in default ${yrs} yr${yrs === 1 ? "" : "s"}${owed ? ` ($${Math.round(owed).toLocaleString()} to redeem)` : ""}`);
  }
  const liens = has("INVOLUNTARY_LIEN").length + has("TAX_LIEN").length;
  if (liens) add(Math.min(20, 10 * liens), `${liens} lien${liens > 1 ? "s" : ""}`);
  if (p.owner?.deceased || has("PROBATE").length) add(15, "owner deceased or in probate");
  if (has("JUDGMENT").length) add(10, "judgment against owner");
  if (p.vacant) add(10, "vacant");
  if (p.owner?.absentee || p.owner?.outOfState) add(5, p.owner?.outOfState ? "out-of-state owner" : "absentee owner");
  const yearsOwned = p.owner?.yearsOwned ?? (p.acquiredYear ? now.getFullYear() - p.acquiredYear : null);
  if ((yearsOwned ?? 0) >= 20) add(15, `owned ${yearsOwned} years`);
  else if ((yearsOwned ?? 0) >= 10) add(10, `owned ${yearsOwned} years`);
  if (yearsOwned != null && yearsOwned < 8) { m -= 15; reasons.push(`-15 motivation: owned only ${yearsOwned} year${yearsOwned === 1 ? "" : "s"}`); }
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

  // ---- Condition (stored as "quality") ----
  // Rough, old, small houses score highest: that's where the deals are.
  let q = 0;
  const qa = (pts: number, why: string) => { if (pts > 0) { q += pts; reasons.push(`+${pts} condition: ${why}`); } };
  if (p.condition) qa(Math.round(((5 - p.condition) / 4) * 30), `drive-by condition ${p.condition}/5`);
  for (const k of p.conditionSigns ?? []) if (CONDITION_SIGNS[k]) qa(CONDITION_SIGNS[k].pts, CONDITION_SIGNS[k].label.toLowerCase());
  if (p.yearBuilt && p.yearBuilt < 1960) qa(15, `old house, built ${p.yearBuilt}`);
  else if (p.yearBuilt && p.yearBuilt < 1980) qa(8, `built ${p.yearBuilt}`);
  if (p.sqft && p.sqft <= 1200) qa(10, `small, ${p.sqft.toLocaleString()} sq ft`);
  if (p.matchesBuyer) qa(10, "matches a buyer's buy box");
  const quality = cap(q);

  // ---- Flags ----
  if (p.units > MAX_UNITS) flags.push("OVER_UNIT_CAP");
  // LLC-, trust- and company-owned homes stay off the main lists (they get their own filter).
  if (isEntityOwner(p.owner?.name)) flags.push("ENTITY_OWNER");
  // Lead rule: owned 10+ years OR 3+ years behind on taxes, and 85%+ equity when equity is known.
  const taxYrs = Math.max(0, ...has("TAX_DEFAULT").map((e) => e.yearsBehind ?? 1));
  if (((yearsOwned ?? 0) >= 10 || taxYrs >= 3) && (eqPct == null || eqPct >= 85)) flags.push("MEETS_RULES");
  const inForeclosure = has("NOD").length + has("NOTICE_OF_SALE").length + has("AUCTION").length > 0;
  if (inForeclosure && p.ownerOccupied !== false) flags.push("EQUITY_PURCHASER_RULES");

  const total = cap(W.motivation * motivation + W.deal * deal + W.quality * quality);
  return { quality, motivation, deal, total, flags, reasons };
}
