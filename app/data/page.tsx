import { revalidatePath } from "next/cache";
import { sql } from "@/db";
import { runImport } from "@/lib/ingest";
import { rescore } from "@/lib/rescore";
import { jobState, startJob } from "@/lib/jobs";
import { discover, discoverPlan } from "@/lib/discover";
import { fetchCounty, gisEnabled } from "@/lib/sources/montereyGis";
import { countDistressed, fetchDistressed } from "@/lib/sources/realestateapi";

export const dynamic = "force-dynamic";

async function syncCounty() {
  "use server";
  if (!gisEnabled()) return;
  startJob("county", async (log) => {
    const { recs } = await fetchCounty(fetch, log);
    log(`saving ${recs.length} homes...`);
    const r = await runImport(recs, "county-gis", "Monterey parcels", { createLead: false });
    log(`added ${r.added}, updated ${r.updated}, skipped ${r.skipped}`);
    log(`scored ${await rescore()}`);
  });
  revalidatePath("/data");
}

async function findTargets() {
  "use server";
  startJob("discover", (log) => discover(log));
  revalidatePath("/data");
}

async function rescoreAll() {
  "use server";
  startJob("rescore", async (log) => log(`scored ${await rescore()}`));
  revalidatePath("/data");
}

async function reapiCount(form: FormData) {
  "use server";
  const key = process.env.REAPI_KEY;
  if (!key) return;
  startJob("reapi", async (log) => {
    const c = await countDistressed(key, { county: String(form.get("county")), state: "CA" });
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    log(`matches: ${JSON.stringify(c)}. Pulling all would be up to ${total} records.`);
  });
  revalidatePath("/data");
}

async function reapiPull(form: FormData) {
  "use server";
  const key = process.env.REAPI_KEY;
  const max = Number(form.get("max"));
  // Costs money per record, so it needs a number and a ticked box every time.
  if (!key || !(max > 0) || form.get("ok") !== "on") return;
  startJob("reapi", async (log) => {
    const recs = await fetchDistressed(key, { county: String(form.get("county")), state: "CA" }, Math.min(max, 5000));
    const r = await runImport(recs, "realestateapi", `${form.get("county")}, CA`);
    log(`pulled ${recs.length}; added ${r.added}, updated ${r.updated}, skipped ${r.skipped}`);
    log(`scored ${await rescore()}`);
  });
  revalidatePath("/data");
}

const when = (d?: Date) => d?.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }) ?? "";

function JobLine({ name }: { name: string }) {
  const j = jobState(name);
  if (!j.startedAt) return null;
  return (
    <div className="muted">
      {j.running ? `Running since ${when(j.startedAt)}. Reload to see progress.` : `Last run ${when(j.startedAt)} to ${when(j.finishedAt)}.`}
      {j.error && <div className="badge warn">Error: {j.error}</div>}
      {j.log.length > 0 && <pre style={{ whiteSpace: "pre-wrap" }}>{j.log.slice(-8).join("\n")}</pre>}
    </div>
  );
}

export default async function Data() {
  const bySource = await sql<{ source: string; n: number; last: string }[]>`
    select source, count(distinct property_id)::int as n, max(fetched_at)::text as last from raw_records group by source order by n desc`;
  const [t] = await sql<{ homes: number; leads: number; signals: number; mapped: number }[]>`
    select (select count(*)::int from properties) as homes, (select count(*)::int from leads) as leads,
           (select count(*)::int from distress_events where active) as signals,
           (select count(*)::int from properties where lat is not null) as mapped`;
  return (
    <>
      <h1>Data</h1>
      <div className="stats">
        <div className="card"><div className="muted">Homes stored</div><b>{t.homes.toLocaleString()}</b></div>
        <div className="card"><div className="muted">Leads</div><b>{t.leads.toLocaleString()}</b></div>
        <div className="card"><div className="muted">Active distress signals</div><b>{t.signals.toLocaleString()}</b></div>
        <div className="card"><div className="muted">On the map</div><b>{t.mapped.toLocaleString()}</b></div>
      </div>

      <div className="card">
        <h2>Find targets</h2>
        <p className="muted">Runs every source that's switched on, then rescores. It also runs on its own each week when deployed.</p>
        <ul>
          {(() => { const pl = discoverPlan(); return <>
            <li>County tax default, power to sell and auction lists (free): {pl.countyLists ? "on, new PDFs are read each run" : "off (COUNTY_LISTS_ENABLED)"}</li>
            <li>County parcels (free): {pl.county ? "on" : "off"}</li>
            <li>RealEstateAPI distress search: {!pl.reapiKey ? "no key yet" : pl.reapiMaxPerRun ? `on, up to ${pl.reapiMaxPerRun} billed records a run` : "key set, counts only (REAPI_MAX_PER_RUN is 0)"}</li>
            <li>RealEstateAPI owner and loan fill-in: {!pl.reapiKey ? "no key yet" : pl.reapiEnrichMax ? `on, up to ${pl.reapiEnrichMax} billed lookups a run` : "off (REAPI_ENRICH_MAX is 0)"}</li>
          </>; })()}
        </ul>
        <form action={findTargets}><button>Find targets now</button></form>
        <JobLine name="discover" />
      </div>

      <div className="grid">
        <div className="card">
          <h2>Monterey County parcels (free)</h2>
          <p className="muted">Every home up to the unit cap from the county's public map service: address, beds, baths, size, year built, units, assessed value, deed year and map point. No owner names or loans. It takes a few minutes, paced at about one request a second.</p>
          {gisEnabled() ? (
            <form action={syncCounty}><button>Sync county now</button></form>
          ) : (
            <p className="badge warn">Off. The county website's terms say its information is for personal, non-commercial use. Set COUNTY_GIS_ENABLED=true once you've decided to use it, or once the county answers a data request.</p>
          )}
          <JobLine name="county" />
        </div>

        <div className="card">
          <h2>RealEstateAPI (paid, optional)</h2>
          {process.env.REAPI_KEY ? (
            <>
              <p className="muted">Owners, loans, equity and pre-foreclosure flags. Counting is free; pulling is billed per record.</p>
              <form action={reapiCount} className="inline">
                <label>County<input name="county" defaultValue="Monterey" /></label><button>Count matches</button>
              </form>
              <form action={reapiPull} className="inline">
                <label>County<input name="county" defaultValue="Monterey" /></label>
                <label>Most records<input name="max" type="number" min={1} max={5000} required style={{ width: 90 }} /></label>
                <label style={{ flexDirection: "row", alignItems: "center" }}><input type="checkbox" name="ok" required /> I know this is billed per record</label>
                <button>Pull</button>
              </form>
              <JobLine name="reapi" />
            </>
          ) : <p className="muted">Not set up. Add REAPI_KEY as a secret once there's an account; nothing here costs money until then.</p>}
        </div>

        <div className="card">
          <h2>Scores</h2>
          <p className="muted">Scores update on every import and every edit. This reruns them all, for example after changing buyers.</p>
          <form action={rescoreAll}><button>Rescore everything</button></form>
          <JobLine name="rescore" />
        </div>
      </div>

      <h2>Where the data came from</h2>
      <table>
        <thead><tr><th>Source</th><th className="num">Homes</th><th>Last loaded</th></tr></thead>
        <tbody>{bySource.map((r) => <tr key={r.source}><td>{r.source}</td><td className="num">{r.n.toLocaleString()}</td><td>{r.last?.slice(0, 16)}</td></tr>)}</tbody>
      </table>
    </>
  );
}
