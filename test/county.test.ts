import { describe, expect, it } from "vitest";
import { addValueEstimates, buildRecords, deedYear } from "@/lib/sources/montereyGis";
import { noticesToRecords, parseTrusteeNotices, toIsoDate } from "@/lib/sources/trusteeNotices";
import { normApn } from "@/lib/ingest";
import { score } from "@/lib/score";

const now = new Date("2026-12-09T12:00:00Z");

describe("Monterey GIS join", () => {
  // Rows shaped like the county's real responses (field names and formats copied from its service).
  const rows = {
    phys: [
      { APN: "012422066000", BLDNG_TYPE: "Single Family Residence", NUM_BDRM: 3, NUM_BATH_F: 2, NUM_BATH_H: 0, BLDG_SQFT: 1450, YEAR_BUILT: 1978, LAND_SQFT: 6000 },
      { APN: "012422067000", BLDNG_TYPE: "Duplex", NUM_BDRM: 4, NUM_BATH_F: 2, NUM_BATH_H: 1, BLDG_SQFT: 2000, YEAR_BUILT: 1962, LAND_SQFT: 7000 },
      { APN: "001011004000", BLDNG_TYPE: "Comm-Shell", NUM_BDRM: 0, BLDG_SQFT: 3862, YEAR_BUILT: 1947 },
    ],
    situs: [
      { APN: "012422066000", SEQ: 0, SITUS1: "12 EXAMPLE ST", SITUS_CITY: "SALINAS", SITUS_ZIP: " " },
      { APN: "012422067000", SEQ: 0, SITUS1: "14 EXAMPLE ST", SITUS_CITY: "SALINAS", SITUS_ZIP: "93901" },
    ],
    assess: [
      { APN: "012422066000", CUR_DOC_NUM: "2018021154  ", LAND_USE: "1C  ", LAND_VAL: 240359, STRUCT_VALUE: 206461 },
      { APN: "012422067000", CUR_DOC_NUM: "199025661247", LAND_USE: "2C  ", LAND_VAL: 64648, STRUCT_VALUE: 215539 },
    ],
    points: [{ apn: "012422066000", lat: 36.67, lng: -121.65 }],
  };

  it("keeps homes only and joins address, building and deed year", () => {
    const recs = buildRecords(rows, now);
    expect(recs).toHaveLength(2);
    const [a, b] = recs;
    expect(a).toMatchObject({ apn: "012422066000", address: "12 EXAMPLE ST", city: "Salinas", zip: null, type: "SFR", units: 1, beds: 3, baths: 2, sqft: 1450, yearBuilt: 1978, acquiredYear: 2018, lat: 36.67 });
    expect(a.fin?.assessedValue).toBe(446820);
    expect(b).toMatchObject({ type: "MFR", units: 2, baths: 2.5, acquiredYear: 1990 });
  });

  it("reads the deed year from the document number", () => {
    expect(deedYear("2013057572  ", now)).toBe(2013);
    expect(deedYear("19999824012 ", now)).toBe(1999);
    expect(deedYear("", now)).toBeNull();
    expect(deedYear("2999000001", now)).toBeNull();
  });

  it("estimates value from recent sales in the same city", () => {
    const recs = Array.from({ length: 6 }, (_, i) => ({
      apn: String(i), county: "Monterey", city: "Salinas", sqft: 1000, acquiredYear: 2026, fin: { assessedValue: 600_000 + i * 10_000 },
    }));
    recs.push({ apn: "old", county: "Monterey", city: "Salinas", sqft: 1500, acquiredYear: 1995, fin: { assessedValue: 150_000 } });
    const avm = addValueEstimates(recs as any, now);
    expect(avm.byCity.Salinas).toBe(630);
    expect((recs[6] as any).fin.estValue).toBe(945_000);
  });

  it("scores a county-only home from ownership length when there is no loan data", () => {
    const s = score({ units: 1, acquiredYear: 1990, events: [{ type: "TAX_DEFAULT", yearsBehind: 2 }], fin: { estValue: 700_000 } }, now);
    expect(s.reasons.join(" ")).toMatch(/owned 36 years, likely high equity/);
    expect(s.deal).toBe(35);
  });
});

describe("normApn", () => {
  it("pads 9-digit Monterey APNs", () => {
    expect(normApn("011-012-005", "Monterey")).toBe("011012005000");
    expect(normApn("011-012-005-000", "Monterey County")).toBe("011012005000");
    expect(normApn("011-012-005", "San Joaquin")).toBe("011012005");
  });
});

describe("trustee sale notices", () => {
  const text = `LEGAL NOTICES
NOTICE OF TRUSTEE'S SALE T.S. No. 2026-1227 APN: 011- 012005-000 YOU ARE IN DEFAULT UNDER A DEED OF TRUST DATED 11/9/2005.
Trustor: JANE Q EXAMPLE, A SINGLE WOMAN Duly Appointed Trustee: S.B.S. TRUST DEED NETWORK, A CALIFORNIA CORPORATION
Recorded 11/15/2005 as Instrument No. 2005123456 Date of Sale: 6/30/2026 at 10:00 AM Place of Sale: At the main entrance
Amount of unpaid balance and other charges: $412,130.66 Street Address or other common designation of real property: 123 EXAMPLE AVE, SALINAS, CA 93901
NOTICE OF TRUSTEE SALE TS No. CA-26-998 A.P.N.: 261-141-020-000 on July 14, 2026 at 10:00 AM ... total amount of the unpaid balance of the obligation $ 298,004.12`;

  it("pulls APN, sale date, balance, trustee, borrower and address", () => {
    const [a, b] = parseTrusteeNotices(text);
    expect(a).toMatchObject({ apn: "011012005000", tsNumber: "2026-1227", saleDate: "2026-06-30", unpaid: 412130.66, city: "SALINAS", zip: "93901" });
    expect(a.trustor).toBe("JANE Q EXAMPLE, A SINGLE WOMAN");
    expect(a.trustee).toMatch(/^S\.B\.S\. TRUST DEED NETWORK/);
    expect(a.address).toBe("123 EXAMPLE AVE");
    expect(b).toMatchObject({ apn: "261141020000", tsNumber: "CA-26-998", saleDate: "2026-07-14", unpaid: 298004.12 });
  });

  it("turns notices into sale events with the balance as the loan", () => {
    const [r] = noticesToRecords(parseTrusteeNotices(text), "Monterey");
    expect(r.events?.[0]).toMatchObject({ type: "NOTICE_OF_SALE", saleDate: "2026-06-30", docNumber: "TS-2026-1227" });
    expect(r.fin?.loanBalance).toBe(412130.66);
  });

  it("reads both date styles", () => {
    expect(toIsoDate("6/30/2026")).toBe("2026-06-30");
    expect(toIsoDate("July 4, 2026")).toBe("2026-07-04");
  });
});
