import Link from "next/link";
import { sql } from "@/db";
import LeadMap, { type Pin } from "@/components/LeadMap";

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function MapPage({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const all = q.show === "all";
  const min = Number(q.min) || 0;
  const rows = await sql<{ id: number; lat: number; lng: number; total: number | null; address: string | null; city: string | null; apn: string }[]>`
    select p.id, p.lat, p.lng, s.total, p.address, p.city, p.apn
    from properties p left join scores s on s.property_id = p.id
    where p.lat is not null and p.lng is not null
      ${all ? sql`` : sql`and exists (select 1 from leads l where l.property_id = p.id and l.stage not in ('DEAD','CLOSED'))`}
      ${min ? sql`and coalesce(s.total, 0) >= ${min}` : sql``}
    order by s.total desc nulls last limit 3000`;
  const pins: Pin[] = rows.map((r) => ({ id: r.id, lat: r.lat, lng: r.lng, total: r.total, label: r.address ?? `APN ${r.apn}`, sub: r.city ?? "" }));
  return (
    <>
      <h1>Map</h1>
      <form className="inline">
        <label>Show
          <select name="show" defaultValue={all ? "all" : ""}><option value="">Open leads</option><option value="all">Every stored home (top 3,000)</option></select>
        </label>
        <label>Min score<input name="min" type="number" min={0} max={100} defaultValue={min || ""} style={{ width: 70 }} /></label>
        <button>Show</button>
        <span className="muted">{pins.length} on the map. Red 60+, orange 45+, yellow 30+.</span>
      </form>
      {pins.length === 0 && <p className="muted">No homes with map points yet. Homes from the county feed come with points; <Link href="/data">see Data</Link>.</p>}
      <LeadMap pins={pins} />
    </>
  );
}
