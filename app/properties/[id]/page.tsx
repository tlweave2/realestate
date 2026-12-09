import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { desc, eq, inArray } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { matchesBox, rescore } from "@/lib/rescore";
import { saveDeal } from "@/lib/actions";
import { DEAL_STATUSES, EVENT_LABEL, HOT, STAGES, money, stageLabel, streetViewUrl } from "@/lib/labels";
import { saveCondition } from "@/lib/calls";
import { CONDITION_SIGNS } from "@/lib/score";
import OfferCalc from "@/components/OfferCalc";
import CallPanel from "@/components/CallPanel";

export const dynamic = "force-dynamic";

const num = (v: FormDataEntryValue | null) => (v == null || v === "" ? null : Number(v));

async function saveLead(form: FormData) {
  "use server";
  const id = Number(form.get("propertyId"));
  await db.update(s.leads).set({
    stage: form.get("stage") as (typeof STAGES)[number],
    nextFollowUp: (form.get("nextFollowUp") as string) || null,
    doNotContact: form.get("doNotContact") === "on",
    updatedAt: new Date(),
  }).where(eq(s.leads.propertyId, id));
  revalidatePath(`/properties/${id}`);
}

async function saveNumbers(form: FormData) {
  "use server";
  const id = Number(form.get("propertyId"));
  const fin = { arv: num(form.get("arv")), repairEstimate: num(form.get("repairEstimate")), loanBalance: num(form.get("loanBalance")) };
  await db.insert(s.finances).values({ propertyId: id, ...fin, asOf: new Date() })
    .onConflictDoUpdate({ target: s.finances.propertyId, set: { ...fin, asOf: new Date() } });
  await rescore([id]);
  revalidatePath(`/properties/${id}`);
}

async function makeLead(form: FormData) {
  "use server";
  const id = Number(form.get("propertyId"));
  await db.insert(s.leads).values({ propertyId: id }).onConflictDoNothing();
  revalidatePath(`/properties/${id}`);
}

async function logActivity(form: FormData) {
  "use server";
  const id = Number(form.get("propertyId"));
  const leadId = Number(form.get("leadId"));
  const body = String(form.get("body") ?? "").trim();
  if (!body) return;
  await db.insert(s.activities).values({ leadId, kind: String(form.get("kind")), body, outcome: (form.get("outcome") as string) || null });
  revalidatePath(`/properties/${id}`);
}

export default async function Property({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [p] = await db.select().from(s.properties).where(eq(s.properties.id, id));
  if (!p) notFound();

  const [[lead], [sc], [fin], owners, events, raw] = await Promise.all([
    db.select().from(s.leads).where(eq(s.leads.propertyId, id)),
    db.select().from(s.scores).where(eq(s.scores.propertyId, id)),
    db.select().from(s.finances).where(eq(s.finances.propertyId, id)),
    db.select({ o: s.owners }).from(s.propertyOwners).innerJoin(s.owners, eq(s.owners.id, s.propertyOwners.ownerId)).where(eq(s.propertyOwners.propertyId, id)),
    db.select().from(s.distressEvents).where(eq(s.distressEvents.propertyId, id)).orderBy(desc(s.distressEvents.recordedAt)),
    db.select({ source: s.rawRecords.source, fetchedAt: s.rawRecords.fetchedAt }).from(s.rawRecords).where(eq(s.rawRecords.propertyId, id)).orderBy(desc(s.rawRecords.fetchedAt)).limit(10),
  ]);
  const contacts = owners.length ? await db.select().from(s.contacts).where(inArray(s.contacts.ownerId, owners.map(({ o }) => o.id))).orderBy(s.contacts.id) : [];
  const acts = lead ? await db.select().from(s.activities).where(eq(s.activities.leadId, lead.id)).orderBy(desc(s.activities.createdAt)) : [];
  const [deal] = lead ? await db.select().from(s.deals).where(eq(s.deals.leadId, lead.id)).orderBy(desc(s.deals.id)).limit(1) : [];
  const allBuyers = await db.select().from(s.buyers).orderBy(s.buyers.name);
  const price = deal?.contractPrice ?? fin?.estValue ?? null;
  const matches = allBuyers.filter((b) => matchesBox(p, price, b.buyBox ?? {}));
  const mao = fin?.arv != null ? fin.arv * 0.7 - (fin.repairEstimate ?? 0) : null;

  return (
    <>
      <h1>{p.address ?? `APN ${p.apn}`}</h1>
      <p className="muted">{[p.city, p.zip].filter(Boolean).join(" ")} · {p.county} County, {p.state} · APN {p.apn}
        {" · "}<a href={streetViewUrl(p)} target="_blank" rel="noreferrer">Street View</a></p>

      <div className="grid">
        <div className="card">
          <h2>Score {sc?.total ?? "–"}</h2>
          <p className="muted">Motivation {sc?.motivation ?? "–"} · Deal {sc?.deal ?? "–"} · Condition {sc?.quality ?? "–"}</p>
          {(sc?.flags ?? []).map((f) => <span key={f} className="badge warn">{f.replace(/_/g, " ").toLowerCase()}</span>)}
          <ul className="reasons">{(sc?.reasons ?? []).map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>

        <div className="card">
          <h2>Home</h2>
          <p>{p.type === "OTHER" ? "Type not known yet" : p.type} · {p.units} unit{p.units > 1 ? "s" : ""} · {p.beds ?? "?"} bd / {p.baths ?? "?"} ba
            {p.sqft ? ` · ${p.sqft.toLocaleString()} sqft` : ""}{p.yearBuilt ? ` · built ${p.yearBuilt}` : ""}</p>
          {p.buildingType && <p className="muted">County: {p.buildingType}{p.landUse ? `, land use ${p.landUse}` : ""}{p.acquiredYear ? `, current deed ${p.acquiredYear}` : ""}</p>}
          <p className="muted">{p.vacant ? "Vacant · " : ""}{p.ownerOccupied === true ? "Owner lives there" : p.ownerOccupied === false ? "Not owner occupied" : "Occupancy unknown"}</p>
          <h2>Owner</h2>
          {owners.length === 0 ? <p className="muted">Not known yet</p> : owners.map(({ o }) => (
            <p key={o.id}>{o.name}{o.mailAddress ? <><br /><span className="muted">Mail: {o.mailAddress}</span></> : null}
              <br /><span className="muted">{[o.absentee && "absentee", o.outOfState && "out of state", o.deceased && "deceased", o.yearsOwned && `owned ${o.yearsOwned} yrs`].filter(Boolean).join(" · ")}</span></p>
          ))}
        </div>

        <div className="card">
          <h2>Numbers</h2>
          <p>Value {money(fin?.estValue)}{fin?.valueSource === "county-avm" ? " (rough estimate from recent county sales)" : ""}
            {fin?.assessedValue != null ? <><br /><span className="muted">Assessed {money(fin.assessedValue)}</span></> : null}<br />ARV {money(fin?.arv)} · Loan {money(fin?.loanBalance)}<br />
            Equity {fin?.equityPct != null ? `${Math.round(fin.equityPct)}%` : "–"} · Repairs {money(fin?.repairEstimate)}<br />
            <b>Max offer (70% of ARV minus repairs): {money(mao)}</b></p>
          <form action={saveNumbers} className="inline">
            <input type="hidden" name="propertyId" value={id} />
            <label>ARV<input name="arv" type="number" step="1000" defaultValue={fin?.arv ?? ""} style={{ width: 110 }} /></label>
            <label>Repairs<input name="repairEstimate" type="number" step="500" defaultValue={fin?.repairEstimate ?? ""} style={{ width: 100 }} /></label>
            <label>Loan<input name="loanBalance" type="number" step="1000" defaultValue={fin?.loanBalance ?? ""} style={{ width: 110 }} /></label>
            <button>Save and rescore</button>
          </form>
        </div>
      </div>

      <div className="grid" style={{ marginTop: 14 }}>
        <div className="card">
          <h2>Call</h2>
          <CallPanel propertyId={id} leadId={lead?.id ?? null} city={p.city} owners={owners.map(({ o }) => o)} contacts={contacts} />
          {!lead && <p className="muted">Add this home as a lead to log calls.</p>}
        </div>
        <div className="card">
          <h2>Condition</h2>
          <p className="muted">What you see driving by or on <a href={streetViewUrl(p)} target="_blank" rel="noreferrer">Street View</a>. Rougher houses score higher.</p>
          <form action={saveCondition}>
            <input type="hidden" name="propertyId" value={id} />
            {Object.entries(CONDITION_SIGNS).map(([k, v]) => (
              <label key={k} style={{ flexDirection: "row", alignItems: "center", fontSize: 14, color: "inherit" }}>
                <input type="checkbox" name="sign" value={k} defaultChecked={(p.conditionSigns ?? []).includes(k)} /> {v.label}
              </label>
            ))}
            <div className="inline" style={{ display: "flex", gap: 8, alignItems: "flex-end", marginTop: 8 }}>
              <label>Overall 1 (rough) to 5 (like new)
                <select name="condition" defaultValue={p.condition ?? ""}>
                  <option value="">Not seen yet</option>
                  {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <button>Save condition</button>
            </div>
          </form>
        </div>
      </div>

      <div className="grid" style={{ marginTop: 14 }}>
        <OfferCalc leadId={lead?.id ?? null} propertyId={id} arv={fin?.arv ?? fin?.estValue ?? null} repairs={fin?.repairEstimate ?? null} loan={fin?.loanBalance ?? null} />
        <div className="card">
          <h2>Buyers who fit</h2>
          {matches.length === 0 ? <p className="muted">No buyer's buy box fits this home yet. Add buy boxes on Buyers.</p> : (
            <ul>{matches.map((b) => <li key={b.id}><b>{b.name}</b>{b.phone ? ` · ${b.phone}` : ""}{b.email ? ` · ${b.email}` : ""}</li>)}</ul>
          )}
        </div>
      </div>

      <h2>Distress signals</h2>
      {events.length === 0 ? <p className="muted">None recorded.</p> : (
        <table>
          <thead><tr><th>Signal</th><th>Recorded</th><th>Sale date</th><th className="num">Amount</th><th>Years behind</th><th>Source</th><th>Status</th></tr></thead>
          <tbody>{events.map((e) => (
            <tr key={e.id}>
              <td><span className={`badge ${HOT.has(e.type) ? "hot" : ""}`}>{EVENT_LABEL[e.type] ?? e.type}</span></td>
              <td>{e.recordedAt ?? ""}</td><td>{e.saleDate ?? ""}</td>
              <td className="num">{money(e.amount)}</td><td>{e.yearsBehind ?? ""}</td>
              <td className="muted">{e.source}</td><td>{e.active ? "Active" : "Cleared"}</td>
            </tr>))}
          </tbody>
        </table>
      )}

      {lead && (
        <div className="grid" style={{ marginTop: 14 }}>
          <div className="card">
            <h2>Pipeline</h2>
            <form action={saveLead} className="inline">
              <input type="hidden" name="propertyId" value={id} />
              <label>Stage
                <select name="stage" defaultValue={lead.stage}>{STAGES.map((st) => <option key={st} value={st}>{stageLabel(st)}</option>)}</select>
              </label>
              <label>Next follow up<input name="nextFollowUp" type="date" defaultValue={lead.nextFollowUp ?? ""} /></label>
              <label style={{ flexDirection: "row", alignItems: "center" }}><input name="doNotContact" type="checkbox" defaultChecked={lead.doNotContact} /> Do not contact</label>
              <button>Save</button>
            </form>
          </div>
          <div className="card">
            <h2>Log activity</h2>
            <form action={logActivity} className="inline">
              <input type="hidden" name="propertyId" value={id} />
              <input type="hidden" name="leadId" value={lead.id} />
              <label>Type
                <select name="kind">{["call", "text", "mail", "visit", "note"].map((k) => <option key={k}>{k}</option>)}</select>
              </label>
              <label>Outcome<input name="outcome" placeholder="no answer, talked, ..." /></label>
              <label style={{ flex: 1 }}>Notes<textarea name="body" rows={2} /></label>
              <button>Add</button>
            </form>
            {acts.map((a) => (
              <p key={a.id}><span className="badge">{a.kind}</span>{a.outcome ? <b>{a.outcome}: </b> : null}{a.body}
                <br /><span className="muted">{a.createdAt.toLocaleString("en-US", { timeZone: "America/Los_Angeles" })}</span></p>
            ))}
          </div>
        </div>
      )}

      {!lead && (
        <form action={makeLead} className="card inline" style={{ marginTop: 14 }}>
          <input type="hidden" name="propertyId" value={id} />
          <span>This home isn't a lead yet.</span><button>Add as a lead</button>
        </form>
      )}

      {lead && (
        <div className="card" style={{ marginTop: 14 }}>
          <h2>Deal</h2>
          <form action={saveDeal} className="inline">
            <input type="hidden" name="leadId" value={lead.id} />
            <input type="hidden" name="propertyId" value={id} />
            {deal && <input type="hidden" name="dealId" value={deal.id} />}
            <label>Status
              <select name="status" defaultValue={deal?.status ?? "offer made"}>{DEAL_STATUSES.map((d) => <option key={d}>{d}</option>)}</select>
            </label>
            <label>Buyer
              <select name="buyerId" defaultValue={deal?.buyerId ?? ""}>
                <option value="">None yet</option>
                {allBuyers.map((b) => <option key={b.id} value={b.id}>{b.name}{matches.includes(b) ? " (fits)" : ""}</option>)}
              </select>
            </label>
            <label>Offer<input name="offer" type="number" step={1000} defaultValue={deal?.offer ?? ""} style={{ width: 110 }} /></label>
            <label>Contract price<input name="contractPrice" type="number" step={1000} defaultValue={deal?.contractPrice ?? ""} style={{ width: 110 }} /></label>
            <label>Assignment fee<input name="assignmentFee" type="number" step={500} defaultValue={deal?.assignmentFee ?? ""} style={{ width: 110 }} /></label>
            <label>Close date<input name="closeDate" type="date" defaultValue={deal?.closeDate ?? ""} /></label>
            <button>Save deal</button>
          </form>
          {p.ownerOccupied !== false && events.some((e) => e.active && (e.type === "NOD" || e.type === "NOTICE_OF_SALE")) && (
            <p className="badge warn">Owner may live here and is in foreclosure. California Civil Code 1695 sets contract rules and a cancel period for buying from them. Check with a real estate attorney before signing.</p>
          )}
        </div>
      )}

      {raw.length > 0 && <p className="muted">Sources: {raw.map((r) => `${r.source} (${r.fetchedAt.toISOString().slice(0, 10)})`).join(", ")}</p>}
    </>
  );
}
