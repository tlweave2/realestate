import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/sources/csv";
import { parseTaxListCsv } from "@/lib/sources/taxList";
import { mapProperty } from "@/lib/sources/realestateapi";
import { normApn, normCounty } from "@/lib/ingest";

describe("parseCsv", () => {
  it("matches loose headers and builds events", () => {
    const csv = [
      "Parcel Number,Property Address,City,Zip,Property Type,Bedrooms,Bathrooms,Living Sqft,Owner 1 Full Name,Pre-Foreclosure Date,Tax Delinquent Year,Lien Count,Estimated Value",
      "011-234-005,12 Main St,Salinas,93901,Single Family,3,2,1400,JANE DOE,2026-11-01,2023,2,550000",
      "011-234-006,14 Main St,Salinas,93901,Duplex,4,2,1900,JOHN DOE,,,,",
      ",no apn,Salinas,93901,SFR,,,,,,,,",
    ].join("\n");
    const { records, problems } = parseCsv(csv, { county: "Monterey" });
    expect(records).toHaveLength(2);
    expect(problems[0]).toMatch(/APN/);
    const [a, b] = records;
    expect(a).toMatchObject({ apn: "011-234-005", county: "Monterey", type: "SFR", units: 1, beds: 3, sqft: 1400 });
    expect(a.owner?.name).toBe("JANE DOE");
    expect(a.events?.map((e) => e.type)).toEqual(["NOD", "TAX_DEFAULT", "INVOLUNTARY_LIEN", "INVOLUNTARY_LIEN"]);
    expect(b).toMatchObject({ type: "MFR", units: 2 });
  });

  it("puts every phone column on the owner and skips blanks and junk", () => {
    const csv = [
      "APN,Owner Name,Phone 1,Phone 2,Mobile,Wireless 1,Phone Type",
      "011-234-005,JANE DOE,(831) 555-0101,,831.555.0102,n/a,Landline",
    ].join("\n");
    const [r] = parseCsv(csv, { county: "Monterey" }).records;
    expect(r.owner?.phones).toEqual(["(831) 555-0101", "831.555.0102"]);
  });
});

describe("labels", () => {
  it("finds a friendly first name in county-style owner names", async () => {
    const { firstName } = await import("@/lib/labels");
    expect(firstName("DOE JANE A")).toBe("Jane");
    expect(firstName("Jane Doe")).toBe("Jane");
    expect(firstName("DOE, JOHN")).toBe("John");
    expect(firstName("SMITH JOHN & MARY TR")).toBe("John");
    expect(firstName("ACME HOLDINGS LLC")).toBeNull();
  });
});

describe("parseTaxListCsv", () => {
  const csv = "apn,owner,amount,address\n011-234-005,JANE DOE,12345.67,\n";
  it("makes tax default events without touching property type", () => {
    const [r] = parseTaxListCsv(csv, { county: "Monterey", kind: "default", defaultedFiscalYear: 2024 });
    expect(r.type).toBeUndefined();
    expect(r.address).toBeNull();
    expect(r.events?.[0]).toMatchObject({ type: "TAX_DEFAULT", amount: 12345.67, recordedAt: "2024-07-01" });
  });
  it("makes tax auction events", () => {
    const [r] = parseTaxListCsv(csv, { county: "Monterey", kind: "auction", saleDate: "2027-03-01" });
    expect(r.events?.[0]).toMatchObject({ type: "TAX_AUCTION", saleDate: "2027-03-01", yearsBehind: 5 });
  });
});

describe("mapProperty (RealEstateAPI)", () => {
  it("maps a distressed record", () => {
    const r = mapProperty({
      id: 9, apn: "011-234-005", address: { street: "12 Main St", city: "Salinas", zip: "93901", county: "Monterey", state: "CA" },
      propertyType: "SFR", unitsCount: 1, bedrooms: 3, bathrooms: 2, squareFeet: 1400,
      preForeclosure: true, taxLien: true, owner1FirstName: "Jane", owner1LastName: "Doe",
      estimatedValue: 550000, equityPercent: 60, openMortgageBalance: 220000,
    });
    expect(r).toMatchObject({ apn: "011-234-005", county: "Monterey", type: "SFR", beds: 3 });
    expect(r?.owner?.name).toBe("Jane Doe");
    expect(r?.events?.map((e) => e.type)).toEqual(["NOD", "TAX_LIEN"]);
    expect(r?.fin).toMatchObject({ estValue: 550000, equityPct: 60, loanBalance: 220000 });
  });
  it("drops homes over the unit cap and records with no county", () => {
    expect(mapProperty({ id: 1, apn: "1", unitsCount: 5, address: { county: "Monterey" } })).toBeNull();
    expect(mapProperty({ id: 2, apn: "2", address: {} })).toBeNull();
  });
});

describe("normalizers", () => {
  it("normalizes APN and county", () => {
    expect(normApn("011-234-005-000")).toBe("011234005000");
    expect(normCounty("monterey county")).toBe("Monterey");
  });
});

describe("address matching and lead-sheet columns", () => {
  it("gives the same key to the same street address written different ways", async () => {
    const { addressKey } = await import("@/lib/ingest");
    expect(addressKey("19 Ocean Pines Ln # N")).toBe(addressKey("19 OCEAN PINES LANE N, Pebble Beach, CA"));
    expect(addressKey("1260 3rd Street")).toBe("1260 3RD ST");
    expect(addressKey("1260 THIRD STREET")).toBe("1260 3RD ST");
    expect(addressKey("PO Box 12")).toBeNull();
  });
  it("imports rows with an address but no APN, with notes, relatives and condition", () => {
    const csv = [
      "Address,City,ZIP,State,County,Owner,Phone 1,Relatives,Notes,Condition,Condition Signs,Lead,Tax Years Behind,Tax Amount,Owned Since",
      '1260 3rd St,Monterey,93940,CA,Monterey,"HARVEY,DIANE",831-645-9111,"Amy Harvey [daughter]: 831-555-0110 || Bob Harvey [heir]",12/3 no answer || texted,2,ROOF;TRASH,yes,4,"$8,022",1983-05-01',
    ].join("\n");
    const { records, problems } = parseCsv(csv, { county: "Monterey" });
    expect(problems).toEqual([]);
    const [r] = records;
    expect(r.apn).toBe("");
    expect(r.makeLead).toBe(true);
    expect(r.notes).toEqual(["12/3 no answer", "texted"]);
    expect(r.condition).toBe(2);
    expect(r.conditionSigns).toEqual(["ROOF", "TRASH"]);
    expect(r.acquiredYear).toBe(1983);
    expect(r.events).toEqual([{ type: "TAX_DEFAULT", amount: 8022, yearsBehind: 4 }]);
    expect(r.relatives).toEqual([
      { name: "Amy Harvey", relation: "relative", note: "daughter", phones: ["831-555-0110"] },
      { name: "Bob Harvey", relation: "heir", note: null, phones: [] },
    ]);
  });
});
