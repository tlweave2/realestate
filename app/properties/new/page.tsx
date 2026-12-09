import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { normApn, normCounty, upsertRecord, type NormalizedRecord } from "@/lib/ingest";
import { rescore } from "@/lib/rescore";
import { EVENT_LABEL } from "@/lib/labels";
import { MAX_UNITS } from "@/lib/score";

export const dynamic = "force-dynamic";

const num = (v: FormDataEntryValue | null) => (v == null || v === "" ? null : Number(v));
const str = (v: FormDataEntryValue | null) => (v == null || String(v).trim() === "" ? null : String(v).trim());

async function add(form: FormData) {
  "use server";
  const county = normCounty(str(form.get("county")) ?? "Monterey");
  const apnIn = str(form.get("apn"));
  // A home found driving around may have no APN yet; give it a placeholder that won't clash.
  const apn = apnIn ? normApn(apnIn, county) : `MANUAL${Date.now()}`;
  const signal = str(form.get("signal"));
  const rec: NormalizedRecord = {
    apn, county,
    address: str(form.get("address")), city: str(form.get("city")), zip: str(form.get("zip")),
    type: (str(form.get("type")) as NormalizedRecord["type"]) ?? "SFR",
    units: num(form.get("units")) ?? 1, beds: num(form.get("beds")), baths: num(form.get("baths")),
    sqft: num(form.get("sqft")), yearBuilt: num(form.get("yearBuilt")),
    vacant: form.get("vacant") === "on",
    owner: str(form.get("owner")) ? { name: str(form.get("owner"))! } : null,
    fin: num(form.get("estValue")) ? { estValue: num(form.get("estValue")), valueSource: "manual" } : null,
    events: signal ? [{ type: signal as never, saleDate: str(form.get("saleDate")), amount: num(form.get("amount")), recordedAt: new Date().toISOString().slice(0, 10) }] : [],
  };
  const r = await upsertRecord(rec, "manual", { createLead: true });
  if (r === "skipped") redirect(`/properties/new?err=${encodeURIComponent(`Skipped: over the ${MAX_UNITS}-unit cap.`)}`);
  const [p] = await db.select({ id: s.properties.id }).from(s.properties).where(and(eq(s.properties.apn, apn), eq(s.properties.county, county)));
  await rescore([p.id]);
  redirect(`/properties/${p.id}`);
}

export default async function NewProperty({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const { err } = await searchParams;
  return (
    <>
      <h1>Add a home</h1>
      <p className="muted">For a lead from driving for dollars, a referral or a call. If the APN is already stored, this adds to that home.</p>
      {err && <p className="badge warn">{err}</p>}
      <form action={add} className="card inline">
        <label>Address<input name="address" required /></label>
        <label>City<input name="city" /></label>
        <label>ZIP<input name="zip" style={{ width: 80 }} /></label>
        <label>County<input name="county" defaultValue="Monterey" style={{ width: 110 }} /></label>
        <label>APN<input name="apn" placeholder="optional" /></label>
        <label>Type<select name="type"><option value="SFR">Single family</option><option value="CONDO">Condo</option><option value="TOWNHOME">Townhome</option><option value="MFR">2 to {MAX_UNITS} units</option></select></label>
        <label>Units<input name="units" type="number" min={1} max={MAX_UNITS} defaultValue={1} style={{ width: 60 }} /></label>
        <label>Beds<input name="beds" type="number" step={1} style={{ width: 60 }} /></label>
        <label>Baths<input name="baths" type="number" step={0.5} style={{ width: 60 }} /></label>
        <label>Sq ft<input name="sqft" type="number" style={{ width: 80 }} /></label>
        <label>Year built<input name="yearBuilt" type="number" style={{ width: 80 }} /></label>
        <label>Owner<input name="owner" /></label>
        <label>Value<input name="estValue" type="number" step={1000} style={{ width: 110 }} /></label>
        <label style={{ flexDirection: "row", alignItems: "center" }}><input type="checkbox" name="vacant" /> Looks vacant</label>
        <label>Signal
          <select name="signal"><option value="">None</option>{Object.entries(EVENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label>Sale date<input name="saleDate" type="date" /></label>
        <label>Amount owed<input name="amount" type="number" step={100} style={{ width: 110 }} /></label>
        <button>Add home</button>
      </form>
    </>
  );
}
