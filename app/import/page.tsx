import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { runImport } from "@/lib/ingest";
import { rescore } from "@/lib/rescore";
import { parseCsv } from "@/lib/sources/csv";
import { parseTaxListCsv } from "@/lib/sources/taxList";
import { noticesToRecords, parseTrusteeNotices } from "@/lib/sources/trusteeNotices";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

// A county PDF goes through scripts/parse_tax_list.py (python3 + pdfplumber are in the Docker image).
async function pdfToCsv(file: File, layout: string) {
  const dir = await mkdtemp(join(tmpdir(), "taxlist-"));
  try {
    const path = join(dir, "list.pdf");
    await writeFile(path, Buffer.from(await file.arrayBuffer()));
    const { stdout } = await promisify(execFile)("python3", ["-I", join(process.cwd(), "scripts/parse_tax_list.py"), layout, path], { maxBuffer: 64 * 1024 * 1024, timeout: 300_000 });
    return stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const dynamic = "force-dynamic";

async function importCsv(form: FormData) {
  "use server";
  const file = form.get("file") as File | null;
  if (!file || !file.size) return;
  const county = String(form.get("county") || "Monterey");
  const { records, problems } = parseCsv(await file.text(), { county, state: "CA" });
  const res = await runImport(records, String(form.get("source") || "csv"), file.name);
  if (problems.length) {
    // Rows with no APN never reach runImport; note them on the import row so they show on this page.
    const [last] = await db.select({ id: s.imports.id, errors: s.imports.errors }).from(s.imports).orderBy(desc(s.imports.id)).limit(1);
    await db.update(s.imports).set({ skipped: res.skipped + problems.length, errors: [...problems, ...last.errors].slice(0, 200) }).where(eq(s.imports.id, last.id));
  }
  await rescore();
  revalidatePath("/import");
  redirect("/import");
}

async function importTax(form: FormData) {
  "use server";
  const file = form.get("file") as File | null;
  if (!file || !file.size) return;
  const layout = ["default", "default_situs", "auction"].includes(String(form.get("kind"))) ? String(form.get("kind")) : "default";
  const kind = layout === "auction" ? "auction" : "default";
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  let text: string;
  try {
    text = isPdf ? await pdfToCsv(file, layout) : await file.text();
  } catch (e) {
    await db.insert(s.imports).values({ source: `county-tax-${kind}`, file: file.name, errors: [`Couldn't read the PDF: ${(e as Error).message.slice(0, 300)}`] });
    revalidatePath("/import");
    redirect("/import");
  }
  const records = parseTaxListCsv(text, {
    county: String(form.get("county") || "Monterey"),
    kind,
    defaultedFiscalYear: Number(form.get("fy")) || undefined,
    saleDate: (form.get("saleDate") as string) || undefined,
    listDate: (form.get("listDate") as string) || undefined,
  });
  // Tax lists only carry APN, owner and amount, so they still create a lead for each parcel;
  // a richer source (assessor file, CSV, RealEstateAPI) fills in the rest by APN later.
  await runImport(records, `county-tax-${kind}`, file.name);
  await rescore();
  revalidatePath("/import");
  redirect("/import");
}

async function importNotices(form: FormData) {
  "use server";
  const text = String(form.get("text") ?? "");
  const notices = parseTrusteeNotices(text);
  if (notices.length) await runImport(noticesToRecords(notices, String(form.get("county") || "Monterey")), "trustee-notice", `${notices.length} pasted notices`);
  else await db.insert(s.imports).values({ source: "trustee-notice", file: "pasted text", errors: ["No trustee sale notices with an APN were found in the pasted text."] });
  await rescore();
  revalidatePath("/import");
  redirect("/import");
}

export default async function Import() {
  const recent = await db.select().from(s.imports).orderBy(desc(s.imports.createdAt)).limit(20);
  return (
    <>
      <h1>Import</h1>
      <div className="grid">
        <div className="card">
          <h2>Property list (CSV)</h2>
          <p className="muted">PropStream, PropertyRadar or a hand-made sheet. Columns are matched by name; APN is required. Homes over the unit cap are skipped.</p>
          <form action={importCsv} className="inline">
            <label>File<input type="file" name="file" accept=".csv,text/csv" required /></label>
            <label>County<input name="county" defaultValue="Monterey" /></label>
            <label>Source name<input name="source" defaultValue="csv" /></label>
            <button>Import</button>
          </form>
        </div>
        <div className="card">
          <h2>County tax list</h2>
          <p className="muted">
            The county&apos;s PDF as published, or a CSV with columns apn, owner, amount, address. Pick the list type that matches the PDF.
          </p>
          <form action={importTax} className="inline">
            <label>File<input type="file" name="file" accept=".pdf,application/pdf,.csv,text/csv" required /></label>
            <label>County<input name="county" defaultValue="Monterey" /></label>
            <label>List
              <select name="kind"><option value="default">Tax default</option><option value="default_situs">Tax default, with addresses</option><option value="auction">Tax auction</option></select>
            </label>
            <label>Defaulted fiscal year<input name="fy" type="number" placeholder="2024" style={{ width: 90 }} /></label>
            <label>Auction date<input name="saleDate" type="date" /></label>
            <label>List date<input name="listDate" type="date" /></label>
            <button>Import</button>
          </form>
        </div>
        <div className="card">
          <h2>Trustee sale notices (paste)</h2>
          <p className="muted">
            Paste "Notice of Trustee's Sale" legal notices, from a newspaper's legal notices page or a trustee's site. Each becomes a
            notice-of-sale signal with the sale date, and the unpaid balance is used as the loan. Many notices can go in at once.
          </p>
          <form action={importNotices}>
            <textarea name="text" rows={6} style={{ width: "100%" }} required placeholder="NOTICE OF TRUSTEE'S SALE T.S. No. ... APN: ..." />
            <div className="inline"><label>County<input name="county" defaultValue="Monterey" /></label><button>Import notices</button></div>
          </form>
        </div>
      </div>

      <h2>Recent imports</h2>
      {recent.length === 0 ? <p className="muted">Nothing imported yet.</p> : (
        <table>
          <thead><tr><th>When</th><th>Source</th><th>File</th><th className="num">Added</th><th className="num">Updated</th><th className="num">Skipped</th><th>Errors</th></tr></thead>
          <tbody>{recent.map((r) => (
            <tr key={r.id}>
              <td>{r.createdAt.toLocaleString("en-US", { timeZone: "America/Los_Angeles" })}</td>
              <td>{r.source}</td><td>{r.file}</td>
              <td className="num">{r.added}</td><td className="num">{r.updated}</td><td className="num">{r.skipped}</td>
              <td className="muted">{r.errors.length ? r.errors.slice(0, 3).join("; ") + (r.errors.length > 3 ? ` (+${r.errors.length - 3} more)` : "") : ""}</td>
            </tr>))}
          </tbody>
        </table>
      )}
    </>
  );
}
