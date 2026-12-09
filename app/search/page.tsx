import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sql } from "@/db";
import { EVENT_LABEL, HOT, money, scoreColor, stageLabel } from "@/lib/labels";
import { findOrFetch, readParams, searchProperties } from "@/lib/query";
import { gisEnabled } from "@/lib/sources/montereyGis";

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

async function lookup(form: FormData) {
  "use server";
  const apn = String(form.get("apn") ?? "").trim();
  if (!apn) return;
  let id: number | null = null, msg = "";
  try {
    const { detail, fetched } = await findOrFetch(apn, String(form.get("county") || "Monterey"));
    if (detail) id = detail.id;
    else msg = fetched ? "The county has no home within the unit cap at that APN." : gisEnabled() ? "Not found." : "Not stored yet, and the county feed is off.";
  } catch (e) { msg = (e as Error).message; }
  if (id) redirect(`/properties/${id}`);
  redirect(`/search?msg=${encodeURIComponent(msg)}&lookup=${encodeURIComponent(apn)}`);
}

async function addLead(form: FormData) {
  "use server";
  const id = Number(form.get("propertyId"));
  await sql`insert into leads (property_id) values (${id}) on conflict do nothing`;
  revalidatePath("/search");
}

export default async function SearchPage({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const one = (k: string) => (Array.isArray(q[k]) ? q[k]![0] : q[k]) ?? "";
  const params = readParams(one);
  const r = await searchProperties(params);
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from properties`;
  const qs = (page?: number) => {
    const u = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (typeof v === "string" && v && k !== "page" && k !== "msg" ? [[k, v]] : [])));
    if (page) u.set("page", String(page));
    return u.toString();
  };

  return (
    <>
      <h1>Search all homes</h1>
      <p className="muted">{n.toLocaleString()} homes stored. Ranked by score. Only homes with a lead are worked in the pipeline; add one from here.</p>
      <div className="grid">
        <form className="card inline">
          <label>Search<input name="q" placeholder="Address, APN or owner" defaultValue={one("q")} /></label>
          <label>City<input name="city" defaultValue={one("city")} style={{ width: 120 }} /></label>
          <label>ZIP<input name="zip" defaultValue={one("zip")} style={{ width: 80 }} /></label>
          <label>Signal
            <select name="signal" defaultValue={one("signal")}>
              <option value="">Any</option>
              {Object.entries(EVENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Min score<input name="min" type="number" min={0} max={100} defaultValue={one("min")} style={{ width: 70 }} /></label>
          <label>Min beds<input name="beds" type="number" min={0} defaultValue={one("beds")} style={{ width: 60 }} /></label>
          <label style={{ flexDirection: "row", alignItems: "center" }}><input type="checkbox" name="distressed" value="1" defaultChecked={one("distressed") === "1"} /> Distressed only</label>
          <button>Search</button>
          <a href={`/export?${qs()}`}>Download CSV</a>
        </form>
        <form action={lookup} className="card inline">
          <label>Look up an APN<input name="apn" placeholder="001-011-004-000" defaultValue={one("lookup")} /></label>
          <input type="hidden" name="county" value="Monterey" />
          <button>Look up</button>
          <span className="muted" style={{ flexBasis: "100%" }}>
            {gisEnabled() ? "If it isn't stored, this asks the county's public map and saves it." : "County feed is off, so this only finds stored homes."}
          </span>
          {one("msg") && <span className="badge warn">{one("msg")}</span>}
        </form>
      </div>

      {r.rows.length === 0 ? <div className="card">Nothing matches. Try fewer filters, or load homes from the Data page.</div> : (
        <table>
          <thead><tr><th>Score</th><th>Address</th><th>Owner</th><th>Home</th><th className="num">Value</th><th>Signals</th><th>Lead</th></tr></thead>
          <tbody>{r.rows.map((p) => (
            <tr key={p.id}>
              <td><b style={{ color: scoreColor(p.total) }}>{p.total ?? "–"}</b></td>
              <td><Link href={`/properties/${p.id}`}>{p.address ?? `APN ${p.apn}`}</Link><br /><span className="muted">{p.city} {p.zip}</span></td>
              <td>{p.owner ?? <span className="muted">not known</span>}</td>
              <td>{p.units > 1 ? `${p.units} units · ` : ""}{p.beds ?? "?"}bd/{p.baths ?? "?"}ba{p.sqft ? ` · ${p.sqft.toLocaleString()} sf` : ""}{p.year_built ? ` · ${p.year_built}` : ""}</td>
              <td className="num">{money(p.est_value)}{p.value_source === "county-avm" ? <span className="muted"> est</span> : null}</td>
              <td>{(p.signals ?? []).map((sg) => <span key={sg} className={`badge ${HOT.has(sg) ? "hot" : ""}`}>{EVENT_LABEL[sg] ?? sg}</span>)}
                {p.next_sale && <span className="muted"> sale {p.next_sale}</span>}</td>
              <td>{p.stage ? stageLabel(p.stage) : (
                <form action={addLead}><input type="hidden" name="propertyId" value={p.id} /><button className="small">Add</button></form>
              )}</td>
            </tr>))}
          </tbody>
        </table>
      )}
      <p>{r.page > 1 && <Link href={`/search?${qs(r.page - 1)}`}>Previous</Link>} {r.more && <Link href={`/search?${qs(r.page + 1)}`}>Next</Link>}</p>
    </>
  );
}
