import Link from "next/link";
import { sql } from "@/db";
import { EVENT_LABEL, HOT, stageLabel } from "@/lib/labels";

export const dynamic = "force-dynamic";

type Row = { id: number; address: string; city: string | null; total: number | null; stage: string; when: string | null; detail: string | null };

function List({ rows, empty, whenLabel }: { rows: Row[]; empty: string; whenLabel: string }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <table>
      <thead><tr><th>Score</th><th>Home</th><th>{whenLabel}</th><th>Stage</th><th>Why</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}>
          <td className="score">{r.total ?? "–"}</td>
          <td><Link href={`/properties/${r.id}`}>{r.address}</Link><div className="muted">{r.city}</div></td>
          <td>{r.when}</td>
          <td>{stageLabel(r.stage)}</td>
          <td>{r.detail?.split(",").map((t) => <span key={t} className={`badge ${HOT.has(t) ? "hot" : ""}`}>{EVENT_LABEL[t] ?? t}</span>)}</td>
        </tr>))}
      </tbody>
    </table>
  );
}

export default async function Today() {
  const base = sql`
    select p.id, coalesce(p.address, 'APN ' || p.apn) address, p.city, s.total, l.stage,
      (select string_agg(distinct e.type::text, ',') from distress_events e where e.property_id = p.id and e.active) detail
    from leads l join properties p on p.id = l.property_id left join scores s on s.property_id = p.id`;

  const [due, sales, fresh, stale] = await Promise.all([
    sql<Row[]>`select * from (${base}) x join (select property_id pid, next_follow_up::text "when" from leads
                 where next_follow_up <= current_date and not do_not_contact and stage not in ('DEAD','CLOSED')) f on f.pid = x.id
               order by "when", total desc nulls last limit 200`,
    sql<Row[]>`select * from (${base}) x join (select property_id pid, min(sale_date)::text "when" from distress_events
                 where active and sale_date between current_date + 6 and current_date + 45
                   and type in ('NOTICE_OF_SALE','AUCTION','TAX_AUCTION') group by property_id) f on f.pid = x.id
               where stage not in ('DEAD','CLOSED') order by "when" limit 200`,
    sql<Row[]>`select * from (${base}) x join (select property_id pid, max(recorded_at)::text "when" from distress_events
                 where active and recorded_at >= current_date - 14 group by property_id) f on f.pid = x.id
               where stage = 'NEW' order by total desc nulls last limit 100`,
    sql<Row[]>`select * from (${base}) x join (select l.property_id pid, coalesce(max(a.created_at), l.updated_at)::date::text "when"
                 from leads l left join activities a on a.lead_id = l.id
                 where l.stage in ('CONTACTED','APPOINTMENT','OFFER') group by l.property_id, l.updated_at
                 having coalesce(max(a.created_at), l.updated_at) < now() - interval '14 days') f on f.pid = x.id
               order by "when" limit 100`,
  ]);

  return (
    <>
      <h1>Today</h1>
      <div className="stats">
        <div className="stat"><b>{due.length}</b>follow-ups due</div>
        <div className="stat"><b>{sales.length}</b>sales in 6 to 45 days</div>
        <div className="stat"><b>{fresh.length}</b>new signals this fortnight</div>
        <div className="stat"><b>{stale.length}</b>leads gone quiet</div>
      </div>
      <h2>Follow-ups due or overdue</h2>
      <List rows={due} empty="Nothing due. Set follow-up dates on a home's page." whenLabel="Due" />
      <h2>Foreclosure and tax sales coming up</h2>
      <p className="muted">Sales 5 days out or less are left off: in California the owner can only reinstate until 5 business days before the sale.</p>
      <List rows={sales} empty="No sales in the next 45 days." whenLabel="Sale date" />
      <h2>New signals in the last 14 days, not yet worked</h2>
      <List rows={fresh} empty="Nothing new. Pull from RealEstateAPI or import a county list." whenLabel="Recorded" />
      <h2>Contacted leads with no activity for 14 days</h2>
      <List rows={stale} empty="Every lead in play has been touched in the last two weeks." whenLabel="Last touch" />
    </>
  );
}
