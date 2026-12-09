import { describe, expect, it } from "vitest";
import { lookupDetail } from "@/lib/sources/realestateapi";

describe("RealEstateAPI detail fill-in", () => {
  it("maps a nested detail response onto our APN", async () => {
    let sent: any;
    const f = (async (_u: string, init: any) => {
      sent = JSON.parse(init.body);
      return new Response(JSON.stringify({ data: {
        id: 77, preForeclosure: true, estimatedValue: 650000, openMortgageBalance: 400000, equityPercent: 38,
        propertyInfo: { address: { street: "12 Example St", city: "Salinas", zip: "93901", state: "CA" }, bedrooms: 3, bathrooms: 2, livingSquareFeet: 1450, unitsCount: 1 },
        ownerInfo: { owner1FullName: "Jane Q Example", absenteeOwner: true, mailAddress: { street: "1 Other Rd", city: "Fresno", state: "CA", zip: "93701" } },
        lotInfo: { apn: "011-012-005-000" },
      } }), { status: 200 });
    }) as typeof fetch;
    const rec = await lookupDetail("k", "011012005000", "Monterey", "CA", f);
    expect(sent).toEqual({ apn: "011012005000", county: "Monterey", state: "CA" });
    expect(rec).toMatchObject({ apn: "011012005000", address: "12 Example St", sqft: 1450, owner: { name: "Jane Q Example", absentee: true } });
    expect(rec?.fin).toMatchObject({ loanBalance: 400000, estValue: 650000 });
    expect(rec?.events?.[0].type).toBe("NOD");
  });

  it("returns null when the API has no record", async () => {
    const f = (async () => new Response(JSON.stringify({ data: {} }), { status: 200 })) as unknown as typeof fetch;
    expect(await lookupDetail("k", "1", "Monterey", "CA", f)).toBeNull();
  });
});
