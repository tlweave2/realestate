import Link from "next/link";
import { sql } from "@/db";
import { EVENT_LABEL, HOT, STAGES, stageLabel } from "@/lib/labels";

export const dynamic = "force-dynamic";

type Row = {
  id: number; apn: string; county: string; address: string | null; city: string | null; zip: string | null;
  units: number; beds: number | null; baths: number | null; sqft: number | null;
  total: number | null; motivation: number | null; deal: number | null; quality: number | null; flags: string[] | null;
  stage: string; next_follow_up: string | null; signals: string[] | null; next_sale: string | null; tax_owed: number | null;
};

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function Leads({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const one = (k: string) => (Array.isArray(q[k]) ? q[k]![0] : q[k]) ?? "";
  const county = one("county"), stage = one("stage"), signal = one("signal"), text = one("q"), city = one("city");
  // Owners: people only by default; LLC-, trust- and company-owned homes have their own view.
  const owners = ["people", "entities", "all"].includes(one("owners")) ? one("owners") : "people";
  const rules = one("rules") !== "any"; // default: only homes that meet the lead rules
  const minScore = Number(one("min")) || 0;
  const page = Math.max(1, Number(one("page")) || 1);
  const per = 100;

  const counties = await sql<{ county: string }[]>`select distinct county from properties order by county`;
  const cities = await sql<{ city: string; n: number }[]>`
    select initcap(p.city) city, count(*)::int n from properties p join leads l on l.property_id = p.id
    where p.city is not null and l.stage not in ('DEAD', 'CLOSED') ${county ? sql`and p.county = ${county}` : sql``}
    group by initcap(p.city) order by n desc`;
  const rows = await sql<Row[]>`
    select p.id, p.apn, p.county, p.address, p.city, p.zip, p.units, p.beds, p.baths, p.sqft,
           s.total, s.motivation, s.deal, s.quality, s.flags,
           l.stage, l.next_follow_up::text,
           (select array_agg(distinct e.type::text) from distress_events e where e.property_id = p.id and e.active) as signals,
           (select min(e.sale_date)::text from distress_events e where e.property_id = p.id and e.active and e.sale_date >= current_date) as next_sale,
           (select sum(e.amount) from distress_events e where e.property_id = p.id and e.active and e.type = 'TAX_DEFAULT') as tax_owed
    from properties p
    join leads l on l.property_id = p.id
    left join scores s on s.property_id = p.id
    where true
      ${county ? sql`and p.county = ${county}` : sql``}
      ${city ? sql`and initcap(p.city) = ${city}` : sql``}
      ${owners === "people" ? sql`and not coalesce(s.flags, '[]'::jsonb) ? 'ENTITY_OWNER'` : owners === "entities" ? sql`and s.flags ? 'ENTITY_OWNER'` : sql``}
      ${rules ? sql`and s.flags ? 'MEETS_RULES'` : sql``}
      ${stage ? sql`and l.stage = ${stage}` : sql`and l.stage not in ('DEAD', 'CLOSED')`}
      ${signal ? sql`and exists (select 1 from distress_events e where e.property_id = p.id and e.active and e.type = ${signal})` : sql``}
      ${minScore ? sql`and coalesce(s.total, 0) >= ${minScore}` : sql``}
      ${text ? sql`and (p.address ilike ${"%" + text + "%"} or p.apn ilike ${"%" + text.replace(/[^0-9A-Za-z]/g, "") + "%"}
                   or exists (select 1 from property_owners po join owners o on o.id = po.owner_id
                              where po.property_id = p.id and o.name ilike ${"%" + text + "%"}))` : sql``}
    order by s.total desc nulls last, tax_owed desc nulls last, p.id
    limit ${per + 1} offset ${(page - 1) * per}`;
  const more = rows.length > per;
  const shown = rows.slice(0, per);
  const link = (p: number) => {
    const u = new URLSearchParams(Object.entries({ county, city, owners: owners === "people" ? "" : owners, rules: rules ? "" : "any", stage, signal, q: text, min: minScore ? String(minScore) : "" }).filter(([, v]) => v));
    u.set("page", String(p));
    return `/?${u}`;
  };

  return (
    <>
      <h1>Leads, ranked</h1>
      <form className="inline">
        <label>County
          <select name="county" defaultValue={county}>
            <option value="">All</option>
            {counties.map((c) => <option key={c.county}>{c.county}</option>)}
          </select>
        </label>
        <label>City
          <select name="city" defaultValue={city}>
            <option value="">All</option>
            {cities.map((c) => <option key={c.city} value={c.city}>{c.city} ({c.n})</option>)}
          </select>
        </label>
        <label>Owners
          <select name="owners" defaultValue={owners}>
            <option value="people">People only</option>
            <option value="entities">LLC, trust and company</option>
            <option value="all">All</option>
          </select>
        </label>
        <label>Rules
          <select name="rules" defaultValue={rules ? "" : "any"}>
            <option value="">Meets my rules</option>
            <option value="any">Everything</option>
          </select>
        </label>
        <label>Stage
          <select name="stage" defaultValue={stage}>
            <option value="">Open (not dead or closed)</option>
            {STAGES.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}
          </select>
        </label>
        <label>Signal
          <select name="signal" defaultValue={signal}>
            <option value="">Any</option>
            {Object.entries(EVENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>Min score<input name="min" type="number" min={0} max={100} defaultValue={minScore || ""} style={{ width: 80 }} /></label>
        <label>Search<input name="q" placeholder="Address, APN or owner" defaultValue={text} /></label>
        <button>Filter</button>
      </form>

      {shown.length === 0 ? (
        <div className="card">No leads match yet. <Link href="/import">Import a list</Link> to get started.</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Score</th><th>Address</th><th>Signals</th><th>Home</th>
              <th className="num">Motivation</th><th className="num">Deal</th><th className="num">Condition</th><th className="num">Back taxes</th>
              <th>Stage</th><th>Follow up</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="score">{r.total ?? "–"}</td>
                <td>
                  <Link href={`/properties/${r.id}`}>{r.address ?? `APN ${r.apn}`}</Link>
                  <div className="muted">{[r.city, r.zip].filter(Boolean).join(" ")} · {r.county}</div>
                </td>
                <td>
                  {(r.signals ?? []).map((t) => <span key={t} className={`badge ${HOT.has(t) ? "hot" : ""}`}>{EVENT_LABEL[t] ?? t}</span>)}
                  {r.next_sale && <div className="muted">Sale {r.next_sale}</div>}
                  {(r.flags ?? []).map((f) => <span key={f} className="badge warn">{f.replace(/_/g, " ").toLowerCase()}</span>)}
                </td>
                <td className="muted">
                  {r.units > 1 ? `${r.units} units · ` : ""}{r.beds ?? "?"} bd / {r.baths ?? "?"} ba{r.sqft ? ` · ${r.sqft.toLocaleString()} sqft` : ""}
                </td>
                <td className="num">{r.motivation ?? "–"}</td>
                <td className="num">{r.deal ?? "–"}</td>
                <td className="num">{r.quality ?? "–"}</td>
                <td className="num">{r.tax_owed ? "$" + Math.round(r.tax_owed).toLocaleString("en-US") : ""}</td>
                <td>{stageLabel(r.stage)}</td>
                <td>{r.next_follow_up ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">
        {page > 1 && <Link href={link(page - 1)}>← Previous</Link>} {more && <Link href={link(page + 1)}>Next →</Link>}
      </p>
    </>
  );
}
