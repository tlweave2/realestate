import { describe, expect, it } from "vitest";
import { score } from "@/lib/score";

const now = new Date("2026-12-09T12:00:00Z");
const base = { units: 1, events: [] as any[] };

describe("score", () => {
  it("ranks a fresh NOD with high equity on a good house near the top", () => {
    const s = score({
      ...base, beds: 3, baths: 2, sqft: 1500, yearBuilt: 1985, condition: 3, ownerOccupied: true,
      events: [{ type: "NOD", recordedAt: "2026-11-20" }],
      fin: { arv: 600_000, loanBalance: 200_000 },
    }, now);
    expect(s.motivation).toBe(30);
    expect(s.deal).toBe(100);
    expect(s.quality).toBe(73); // 20 + 15 + 15 + 10 + 13
    expect(s.flags).toContain("EQUITY_PURCHASER_RULES");
    expect(s.total).toBe(Math.round(0.45 * 30 + 0.35 * 100 + 0.2 * 73));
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
    expect(s.motivation).toBe(25 + 20);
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
