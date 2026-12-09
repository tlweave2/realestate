import { sql } from "@/db";
import { STAGES } from "@/lib/labels";
import Board, { type Card } from "./Board";

export const dynamic = "force-dynamic";

export default async function Pipeline({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { county = "", min = "" } = await searchParams;
  const minScore = Number(min) || 0;
  const cards = await sql<Card[]>`
    select l.id as "leadId", p.id as "propertyId", coalesce(p.address, 'APN ' || p.apn) as address, p.city,
           l.stage, l.next_follow_up::text as "followUp", s.total,
           (select array_agg(distinct e.type::text) from distress_events e where e.property_id = p.id and e.active) as signals,
           (select max(a.created_at)::text from activities a where a.lead_id = l.id) as "lastTouch"
    from leads l join properties p on p.id = l.property_id left join scores s on s.property_id = p.id
    where l.stage <> 'DEAD' and not (l.stage = 'NEW' and coalesce(s.total, 0) < ${minScore || 0})
      ${county ? sql`and p.county = ${county}` : sql``}
    order by s.total desc nulls last
    limit 2000`;
  const dead = await sql<{ n: number }[]>`select count(*)::int n from leads where stage = 'DEAD'`;
  return (
    <>
      <h1>Pipeline</h1>
      <form className="inline">
        <label>New leads with score at least<input name="min" type="number" defaultValue={min} style={{ width: 80 }} /></label>
        <button>Show</button>
        <span className="muted">Drag a card to another column, or use its menu on a phone. {dead[0].n} dead leads hidden.</span>
      </form>
      <Board cards={cards} stages={STAGES.filter((s) => s !== "DEAD")} />
    </>
  );
}
