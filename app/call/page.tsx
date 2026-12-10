// Call screen: the best lead to call right now, its numbers, a short script and one-tap outcomes.
// Logging an outcome pushes the lead's follow-up date out, so the next lead shows up. Nothing is removed.
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { eq, inArray } from "drizzle-orm";
import { db, schema as s, sql } from "@/db";
import CallPanel from "@/components/CallPanel";
import { EVENT_LABEL, firstName, money, streetViewUrl } from "@/lib/labels";

export const dynamic = "force-dynamic";

const TODAY = sql`(now() at time zone 'America/Los_Angeles')::date`;
const CALLER = process.env.CALLER_NAME || "Logan";

type Row = { property_id: number; lead_id: number; address: string | null; apn: string; city: string | null; total: number | null; owner: string | null; signals: string[] | null; tax_owed: number | null };

async function skip(form: FormData) {
  "use server";
  await db.insert(s.activities).values({ leadId: Number(form.get("leadId")), kind: "note", outcome: "skipped", body: "Skipped on the Call screen" });
  revalidatePath("/call");
}

export default async function Call({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const city = (await searchParams).city ?? "";
  // Leads due for a call: not dead or closed, not do-not-contact, follow-up due (or never set),
  // at least one number that isn't wrong or do-not-call, and not already called or skipped today.
  const queue = await sql<Row[]>`
    select p.id property_id, l.id lead_id, p.address, p.apn, p.city, sc.total,
      (select o.name from property_owners po join owners o on o.id = po.owner_id where po.property_id = p.id limit 1) owner,
      (select array_agg(distinct e.type::text) from distress_events e where e.property_id = p.id and e.active) signals,
      (select sum(e.amount) from distress_events e where e.property_id = p.id and e.active and e.type = 'TAX_DEFAULT') tax_owed
    from leads l join properties p on p.id = l.property_id left join scores sc on sc.property_id = p.id
    where l.stage not in ('DEAD', 'CLOSED') and not l.do_not_contact
      and not coalesce(sc.flags, '[]'::jsonb) ? 'ENTITY_OWNER' ${city ? sql`and initcap(p.city) = ${city}` : sql``}
      and (l.next_follow_up is null or l.next_follow_up <= ${TODAY})
      and exists (select 1 from property_owners po join contacts c on c.owner_id = po.owner_id
                  where po.property_id = p.id and c.phone is not null and c.phone_status not in ('WRONG', 'DNC'))
      and not exists (select 1 from activities a where a.lead_id = l.id
                      and (a.created_at at time zone 'UTC' at time zone 'America/Los_Angeles')::date = ${TODAY}
                      and (a.kind in ('call', 'text') or a.outcome = 'skipped'))
    order by sc.total desc nulls last, p.id
    limit 11`;
  const [{ n: noPhone }] = await sql<{ n: number }[]>`
    select count(*)::int n from leads l where l.stage not in ('DEAD', 'CLOSED') and not l.do_not_contact
      and not exists (select 1 from property_owners po join contacts c on c.owner_id = po.owner_id
                      where po.property_id = l.property_id and c.phone is not null and c.phone_status not in ('WRONG', 'DNC'))`;

  const cities = await sql<{ city: string }[]>`
    select distinct initcap(p.city) city from properties p join leads l on l.property_id = p.id
    where p.city is not null and l.stage not in ('DEAD', 'CLOSED') order by 1`;
  const cur = queue[0];
  if (!cur) {
    return (
      <>
        <h1>Call</h1>
        <p>No one left to call today. Leads come back here when their follow-up date arrives.</p>
        {noPhone > 0 && <p className="muted">{noPhone} open lead{noPhone === 1 ? " has" : "s have"} no working phone number yet. Open one from <Link href="/">Leads</Link> to look the owner up and add numbers.</p>}
      </>
    );
  }

  const ownerRows = await db.select({ o: s.owners }).from(s.propertyOwners).innerJoin(s.owners, eq(s.owners.id, s.propertyOwners.ownerId)).where(eq(s.propertyOwners.propertyId, cur.property_id));
  const owners = ownerRows.map((r) => r.o);
  const contacts = await db.select().from(s.contacts).where(inArray(s.contacts.ownerId, owners.map((o) => o.id))).orderBy(s.contacts.id);
  const [p] = await db.select().from(s.properties).where(eq(s.properties.id, cur.property_id));
  const last = await sql<{ kind: string; outcome: string | null; body: string | null; at: string }[]>`
    select kind, outcome, body, to_char(created_at at time zone 'UTC' at time zone 'America/Los_Angeles', 'Mon DD') at
    from activities where lead_id = ${cur.lead_id} order by created_at desc limit 3`;
  const name = firstName(cur.owner);
  const street = cur.address ?? `the property at APN ${cur.apn}`;

  return (
    <>
      <h1>Call <span className="muted">{queue.length > 10 ? "10+" : queue.length} due today{city ? ` in ${city}` : ""}</span></h1>
      <form className="inline" style={{ marginBottom: 10 }}>
        <label>City
          <select name="city" defaultValue={city}>
            <option value="">All cities</option>
            {cities.map((c) => <option key={c.city} value={c.city}>{c.city}</option>)}
          </select>
        </label>
        <button className="small">Go</button>
      </form>
      <div className="grid">
        <div className="card">
          <h2 style={{ marginTop: 0 }}><Link href={`/properties/${cur.property_id}`}>{cur.address ?? `APN ${cur.apn}`}</Link> <span className="score">{cur.total ?? "–"}</span></h2>
          <p className="muted">{cur.city} · <a href={streetViewUrl(p)} target="_blank" rel="noreferrer">Street View</a>
            {cur.tax_owed ? ` · ${money(cur.tax_owed)} back taxes` : ""}</p>
          <p>{(cur.signals ?? []).map((t) => <span key={t} className="badge hot">{EVENT_LABEL[t] ?? t}</span>)}</p>
          <div className="script">
            Hi, is this {name ?? "the owner"}? This is {CALLER}, I'm local here. I'm calling about {street}.
            I buy houses as-is for cash. Is there any reason you would want to sell?
          </div>
          <p className="muted"><b>Goal: set a meeting.</b> Cover the big 4 in order: <b>Motivation</b> (why sell?), <b>Timeline</b> (how soon?),
            <b>Condition</b> (what needs work?), <b>Price</b> (what would work for you?). Then: &ldquo;Can I come by and take a look this week?&rdquo;
            If it&rsquo;s a relative: ask who is handling the house now.</p>
          {last.length > 0 && <p className="muted">Last: {last.map((a) => `${a.at} ${a.outcome ?? a.kind}`).join(" · ")}</p>}
          <form action={skip}><input type="hidden" name="leadId" value={cur.lead_id} /><button className="small plain">Skip for today</button></form>
        </div>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Numbers</h2>
          <CallPanel propertyId={cur.property_id} leadId={cur.lead_id} city={cur.city} owners={owners} contacts={contacts} />
        </div>
      </div>

      {queue.length > 1 && (
        <>
          <h2>Up next</h2>
          <table><tbody>{queue.slice(1, 11).map((r) => (
            <tr key={r.lead_id}><td className="score">{r.total ?? "–"}</td>
              <td><Link href={`/properties/${r.property_id}`}>{r.address ?? `APN ${r.apn}`}</Link><div className="muted">{r.city}</div></td>
              <td>{r.owner}</td><td className="num">{r.tax_owed ? money(r.tax_owed) : ""}</td></tr>
          ))}</tbody></table>
        </>
      )}
      {noPhone > 0 && <p className="muted">{noPhone} more open lead{noPhone === 1 ? " has" : "s have"} no working phone number yet.</p>}
    </>
  );
}
