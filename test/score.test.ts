import { describe, expect, it } from "vitest";
import { score } from "@/lib/score";

const now = new Date("2026-12-09T12:00:00Z");
const base = { units: 1, events: [] as any[] };

describe("score", () => {
  it("ranks a fresh NOD with high equity on a run-down old house near the top", () => {
    const s = score({
      ...base, beds: 2, baths: 1, sqft: 1000, yearBuilt: 1948, condition: 1, ownerOccupied: true,
      conditionSigns: ["ROOF", "JUNK_CARS"],
      events: [{ type: "NOD", recordedAt: "2026-11-20" }],
      fin: { arv: 600_000, loanBalance: 200_000 },
    }, now);
    expect(s.motivation).toBe(30);
    expect(s.deal).toBe(100);
    expect(s.quality).toBe(90); // 30 condition 1/5 + 20 roof + 15 junk cars + 15 old + 10 small
    expect(s.flags).toContain("EQUITY_PURCHASER_RULES");
    expect(s.total).toBe(Math.round(0.4 * 30 + 0.3 * 100 + 0.3 * 90));
  });

  it("scores a rough house above a nice one with the same signals", () => {
    const ev = [{ type: "TAX_DEFAULT", yearsBehind: 3, amount: 8000 }];
    const rough = score({ ...base, condition: 1, yearBuilt: 1950, sqft: 900, conditionSigns: ["TRASH"], events: ev }, now);
    const nice = score({ ...base, condition: 5, yearBuilt: 2005, sqft: 2200, beds: 4, baths: 3, events: ev }, now);
    expect(rough.total).toBeGreaterThan(nice.total);
    expect(nice.quality).toBe(0);
  });

  it("ignores condition signs it doesn't know", () => {
    expect(score({ ...base, conditionSigns: ["NOPE"] }, now).quality).toBe(0);
  });

  it("ranks more years behind and more owed higher, and gives under 2 years little", () => {
    const m = (yearsBehind: number, amount: number) => score({ ...base, events: [{ type: "TAX_DEFAULT", yearsBehind, amount }] }, now).motivation;
    expect(m(1, 3000)).toBe(5);
    expect(m(3, 3000)).toBe(25);
    expect(m(5, 22_000)).toBe(30 + 15);
    expect(m(5, 22_000)).toBeGreaterThan(m(5, 6000));
  });

  it("pushes down homes owned under 8 years", () => {
    const ev = [{ type: "TAX_DEFAULT", yearsBehind: 4, amount: 12_000 }];
    const recent = score({ ...base, acquiredYear: 2022, events: ev }, now);
    const long = score({ ...base, acquiredYear: 1990, events: ev }, now);
    expect(recent.motivation).toBe(30 + 10 - 15);
    expect(recent.reasons.some((r) => r.includes("owned only 4 years"))).toBe(true);
    expect(long.total).toBeGreaterThan(recent.total);
  });

  it("flags a sale 5 days out as too late and gives it no sale points", () => {
    const s = score({ ...base, ownerOccupied: false, events: [{ type: "NOTICE_OF_SALE", saleDate: "2026-12-13" }] }, now);
    expect(s.flags).toContain("TOO_LATE");
    expect(s.flags).not.toContain("EQUITY_PURCHASER_RULES");
    expect(s.motivation).toBe(0);
  });

  it("scores a sale 8 to 45 days out at 35", () => {
    const s = score({ ...base, events: [{ type: "NOTICE_OF_SALE", saleDate: "2026-12-30" }] }, now);
    expect(s.motivation).toBe(35);
  });

  it("caps tax default points at 25 and counts liens", () => {
    const s = score({ ...base, events: [
      { type: "TAX_DEFAULT", yearsBehind: 4, amount: 9000 },
      { type: "INVOLUNTARY_LIEN" }, { type: "INVOLUNTARY_LIEN" }, { type: "TAX_LIEN" },
    ] }, now);
    expect(s.motivation).toBe(30 + 5 + 20); // 4 yrs behind (30) + $9,000 owed (5) + 3 liens capped at 20
  });

  it("caps deal at 10 and flags low equity", () => {
    const s = score({ ...base, fin: { arv: 400_000, loanBalance: 360_000 } }, now);
    expect(s.deal).toBeLessThanOrEqual(10);
    expect(s.flags).toContain("LOW_EQUITY");
  });

  it("flags homes over the unit cap", () => {
    expect(score({ ...base, units: 4 }, now).flags).toContain("OVER_UNIT_CAP");
    expect(score({ ...base, units: 3 }, now).flags).not.toContain("OVER_UNIT_CAP");
  });

  it("ignores cleared events", () => {
    const s = score({ ...base, events: [{ type: "TAX_AUCTION", active: false }] }, now);
    expect(s.motivation).toBe(0);
  });
});

describe("lead rules", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const b = { units: 1, events: [] as { type: string; recordedAt?: string; yearsBehind?: number; amount?: number }[] };
  it("flags LLC and trust owners but not people", () => {
    expect(score({ ...b, owner: { name: "SEASIDE HOLDINGS LLC" } }, now).flags).toContain("ENTITY_OWNER");
    expect(score({ ...b, owner: { name: "SMITH JOHN TR" } }, now).flags).toContain("ENTITY_OWNER");
    expect(score({ ...b, owner: { name: "HARVEY,DIANE" } }, now).flags).not.toContain("ENTITY_OWNER");
  });
  it("meets the rules with 10+ years owned or 3+ years behind on taxes, and 85%+ equity", () => {
    expect(score({ ...b, acquiredYear: 2010 }, now).flags).toContain("MEETS_RULES");
    expect(score({ ...b, acquiredYear: 2022, events: [{ type: "TAX_DEFAULT", yearsBehind: 3 }] }, now).flags).toContain("MEETS_RULES");
    expect(score({ ...b, acquiredYear: 2022, events: [{ type: "TAX_DEFAULT", yearsBehind: 1 }] }, now).flags).not.toContain("MEETS_RULES");
    expect(score({ ...b, acquiredYear: 2000, fin: { equityPct: 60 } }, now).flags).not.toContain("MEETS_RULES");
  });
  it("ignores pre-foreclosures filed more than a year ago", () => {
    expect(score({ ...b, events: [{ type: "NOD", recordedAt: "2025-06-01" }] }, now).motivation).toBe(0);
    expect(score({ ...b, events: [{ type: "NOD", recordedAt: "2026-05-01" }] }, now).motivation).toBe(15);
  });
});
