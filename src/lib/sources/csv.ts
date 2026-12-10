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
  taxYearsBehind: ["taxyearsbehind", "yearsdelinquent", "yrstaxdelinquent", "yearstaxdelinquent", "yearsbehind"],
  acquiredYear: ["acquiredyear", "purchaseyear", "ownedsince", "saleyear", "lastsaleyear"],
  deceased: ["ownerdeceased", "deceased"],
  lead: ["lead", "islead", "makelead"],
  notes: ["notes", "callnotes", "lognotes"],
  followUp: ["followup", "followupdate", "nextfollowup"],
  condition: ["condition", "conditionscore"],
  conditionSigns: ["conditionsigns", "signs"],
  relatives: ["relatives", "relativesheirs", "heirs"],
};

/** "Jane Doe [daughter]: 831-555-0101, 831-555-0102 || Bob Doe [heir]" -> contacts. */
export function parseRelatives(v?: string) {
  if (!v) return [];
  return v.split("||").map((part) => {
    const m = part.trim().match(/^([^\[:]+?)\s*(?:\[([^\]]+)\])?\s*(?::\s*(.*))?$/);
    if (!m || !m[1].trim()) return null;
    const phones = (m[3] ?? "").split(/[,;]/).map((x) => x.trim()).filter((x) => x.replace(/\D/g, "").length >= 10);
    // The bracket holds the relation: "heir" or "owner" as is; anything else ("son", "sister, 64") is a relative, kept as a note.
    const rel = (m[2] ?? "").trim();
    const kind = /^(heir|owner)$/i.test(rel) ? rel.toLowerCase() : "relative";
    return { name: m[1].trim(), relation: kind, note: kind === "relative" && rel && !/^relative$/i.test(rel) ? rel : null, phones };
  }).filter((x): x is NonNullable<typeof x> => !!x);
}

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
    const apn = get(row, "apn") ?? "";
    const county = get(row, "county") || defaults.county;
    // No APN is fine when there's a street address: the home is matched by address instead.
    if ((!apn && !/^\d/.test(get(row, "address") ?? "")) || !county) { problems.push(`row ${i + 2}: missing ${!county ? "county" : "APN or street address"}`); return; }
    const typeRaw = get(row, "type");
    const units = num(get(row, "units")) ?? unitsFromType(typeRaw) ?? 1;
    const events: NormalizedEvent[] = [];
    const pfDate = isoDate(get(row, "preForeclosureDate"));
    if (pfDate || bool(get(row, "preForeclosure"))) events.push({ type: "NOD", recordedAt: pfDate });
    const auction = isoDate(get(row, "auctionDate"));
    if (auction) events.push({ type: "NOTICE_OF_SALE", saleDate: auction });
    const tdYear = num(get(row, "taxDelinquentYear"));
    const tdBehind = num(get(row, "taxYearsBehind"));
    if (tdYear || tdBehind || bool(get(row, "taxDelinquent")) || num(get(row, "taxAmount")))
      events.push({ type: "TAX_DEFAULT", amount: num(get(row, "taxAmount")), yearsBehind: tdBehind ?? (tdYear ? Math.max(1, new Date().getFullYear() - tdYear) : 1) });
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
        name: ownerName, mailAddress: get(row, "mailAddress"), yearsOwned: num(get(row, "yearsOwned")), deceased: bool(get(row, "deceased")) ?? undefined,
        phones: phoneCols.map((h) => row[h]?.trim() ?? "").filter((v) => v.replace(/\D/g, "").length >= 10),
      } : null,
      fin: { estValue: num(get(row, "estValue")), arv: num(get(row, "arv")), loanBalance: num(get(row, "loanBalance")), equityPct: num(get(row, "equityPct")) },
      events,
      acquiredYear: (() => { const y = Number((get(row, "acquiredYear") ?? "").match(/(18|19|20)\d\d/)?.[0]); return y || null; })(),
      makeLead: bool(get(row, "lead")) ?? undefined,
      notes: (get(row, "notes") ?? "").split("||").map((x) => x.trim()).filter(Boolean),
      followUp: isoDate(get(row, "followUp")),
      condition: (() => { const c = num(get(row, "condition")); return c && c >= 1 && c <= 5 ? Math.round(c) : null; })(),
      conditionSigns: (get(row, "conditionSigns") ?? "").split(/[;,]/).map((x) => x.trim().toUpperCase()).filter(Boolean),
      relatives: parseRelatives(get(row, "relatives")),
    });
  });
  return { records, problems, mapped: map };
}
