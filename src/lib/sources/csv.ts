// Generic CSV mapper. Header names are matched loosely, so exports from PropStream,
// PropertyRadar or a hand-made sheet all work without editing the file.
import Papa from "papaparse";
import type { NormalizedRecord, NormalizedEvent } from "../ingest";

const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

const ALIASES: Record<string, string[]> = {
  apn: ["apn", "parcel", "parcelnumber", "parcelid", "assessorsparcelnumber", "apnformatted"],
  county: ["county", "countyname"],
  state: ["state", "propertystate", "st"],
  address: ["address", "propertyaddress", "streetaddress", "situs", "situsaddress"],
  city: ["city", "propertycity"],
  zip: ["zip", "zipcode", "propertyzip", "postalcode"],
  type: ["propertytype", "type", "landuse", "usecode"],
  units: ["units", "unitscount", "numberofunits", "unitcount"],
  beds: ["beds", "bedrooms", "bedroomcount"],
  baths: ["baths", "bathrooms", "bathroomcount", "totalbathrooms"],
  sqft: ["sqft", "buildingsqft", "livingsqft", "squarefeet", "livingarea", "buildingsize"],
  lotSqft: ["lotsqft", "lotsize", "lotsizesqft"],
  yearBuilt: ["yearbuilt", "built"],
  vacant: ["vacant", "isvacant"],
  ownerOccupied: ["owneroccupied", "isowneroccupied"],
  ownerName: ["owner", "ownername", "owner1", "owner1fullname", "assesseename", "ownerfullname"],
  mailAddress: ["mailingaddress", "owneraddress", "mailaddress"],
  estValue: ["estvalue", "estimatedvalue", "avm", "marketvalue", "value"],
  arv: ["arv"],
  loanBalance: ["loanbalance", "openmortgagebalance", "totalloanbalance", "mortgagebalance"],
  equityPct: ["equitypct", "equitypercent", "estimatedequitypercent", "equity"],
  yearsOwned: ["yearsowned", "ownershiplength"],
  preForeclosureDate: ["preforeclosuredate", "noddate", "defaultdate", "foreclosurerecordingdate"],
  preForeclosure: ["preforeclosure", "inforeclosure", "foreclosure"],
  auctionDate: ["auctiondate", "saledate", "trusteesaledate"],
  taxDelinquentYear: ["taxdelinquentyear", "taxdelinquentsince", "delinquentyear"],
  taxDelinquent: ["taxdelinquent", "taxdefault"],
  taxAmount: ["taxamount", "amounttoredeem", "delinquentamount", "taxesowed"],
  liens: ["liens", "liencount", "involuntaryliens"],
  lienAmount: ["lienamount", "totallienamount"],
};

const num = (v?: string) => {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/[$,%\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const bool = (v?: string) => (v == null || v === "" ? null : /^(y|yes|true|1|x)$/i.test(v.trim()));
const isoDate = (v?: string) => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};
const propType = (v?: string, units?: number | null): NormalizedRecord["type"] => {
  const t = (v ?? "").toLowerCase();
  if (/condo/.test(t)) return "CONDO";
  if (/town/.test(t)) return "TOWNHOME";
  if (/duplex|triplex|multi|mfr|2-4|plex/.test(t) || (units ?? 1) > 1) return "MFR";
  if (/single|sfr|residential|^$/.test(t)) return "SFR";
  return "OTHER";
};
const PHONE_COL = /^(owner|contact)?(phone|mobile|cell|cellphone|wireless|landline)\d*(number)?\d*$/;

const unitsFromType = (v?: string) => {
  const t = (v ?? "").toLowerCase();
  if (/duplex/.test(t)) return 2;
  if (/triplex/.test(t)) return 3;
  if (/fourplex|quadruplex|4\s*units?/.test(t)) return 4;
  if (/apartment|5\+|multi-family \(5/.test(t)) return 5;
  return null;
};

export function parseCsv(text: string, defaults: { county?: string; state?: string } = {}) {
  const { data, meta } = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
  const map: Record<string, string> = {};
  for (const h of meta.fields ?? []) {
    const k = key(h);
    for (const [field, names] of Object.entries(ALIASES)) if (!map[field] && names.includes(k)) map[field] = h;
  }
  const get = (row: Record<string, string>, f: string) => (map[f] ? row[map[f]]?.trim() : undefined);
  // Every phone column (Phone 1, Phone 2, Mobile, Owner Phone, Wireless 1, ...) goes on the owner.
  const phoneCols = (meta.fields ?? []).filter((h) => PHONE_COL.test(key(h)));

  const records: NormalizedRecord[] = [];
  const problems: string[] = [];
  data.forEach((row, i) => {
    const apn = get(row, "apn");
    const county = get(row, "county") || defaults.county;
    if (!apn || !county) { problems.push(`row ${i + 2}: missing ${!apn ? "APN" : "county"}`); return; }
    const typeRaw = get(row, "type");
    const units = num(get(row, "units")) ?? unitsFromType(typeRaw) ?? 1;
    const events: NormalizedEvent[] = [];
    const pfDate = isoDate(get(row, "preForeclosureDate"));
    if (pfDate || bool(get(row, "preForeclosure"))) events.push({ type: "NOD", recordedAt: pfDate });
    const auction = isoDate(get(row, "auctionDate"));
    if (auction) events.push({ type: "NOTICE_OF_SALE", saleDate: auction });
    const tdYear = num(get(row, "taxDelinquentYear"));
    if (tdYear || bool(get(row, "taxDelinquent")))
      events.push({ type: "TAX_DEFAULT", amount: num(get(row, "taxAmount")), yearsBehind: tdYear ? Math.max(1, new Date().getFullYear() - tdYear) : 1 });
    const liens = num(get(row, "liens"));
    if (liens) for (let n = 0; n < liens; n++)
      events.push({ type: "INVOLUNTARY_LIEN", amount: n === 0 ? num(get(row, "lienAmount")) : null, docNumber: `csv-lien-${n}` });

    const ownerName = get(row, "ownerName");
    records.push({
      apn, county, state: get(row, "state") || defaults.state || "CA",
      address: get(row, "address"), city: get(row, "city"), zip: get(row, "zip"),
      type: propType(typeRaw, units), units,
      beds: num(get(row, "beds")), baths: num(get(row, "baths")), sqft: num(get(row, "sqft")),
      lotSqft: num(get(row, "lotSqft")), yearBuilt: num(get(row, "yearBuilt")),
      vacant: bool(get(row, "vacant")), ownerOccupied: bool(get(row, "ownerOccupied")),
      owner: ownerName ? {
        name: ownerName, mailAddress: get(row, "mailAddress"), yearsOwned: num(get(row, "yearsOwned")),
        phones: phoneCols.map((h) => row[h]?.trim() ?? "").filter((v) => v.replace(/\D/g, "").length >= 10),
      } : null,
      fin: { estValue: num(get(row, "estValue")), arv: num(get(row, "arv")), loanBalance: num(get(row, "loanBalance")), equityPct: num(get(row, "equityPct")) },
      events,
    });
  });
  return { records, problems, mapped: map };
}
