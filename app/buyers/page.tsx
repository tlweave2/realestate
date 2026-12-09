import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { rescore } from "@/lib/rescore";
import { money } from "@/lib/labels";

export const dynamic = "force-dynamic";

const list = (v: FormDataEntryValue | null) => String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

async function addBuyer(form: FormData) {
  "use server";
  const name = String(form.get("name") ?? "").trim();
  if (!name) return;
  await db.insert(s.buyers).values({
    name,
    phone: (form.get("phone") as string) || null,
    email: (form.get("email") as string) || null,
    buyBox: {
      zips: list(form.get("zips")),
      cities: list(form.get("cities")),
      maxPrice: Number(form.get("maxPrice")) || undefined,
      minBeds: Number(form.get("minBeds")) || undefined,
    },
  });
  await rescore(); // buyer matches feed the quality score
  revalidatePath("/buyers");
}

async function removeBuyer(form: FormData) {
  "use server";
  await db.delete(s.buyers).where(eq(s.buyers.id, Number(form.get("id"))));
  await rescore();
  revalidatePath("/buyers");
}

export default async function Buyers() {
  const rows = await db.select().from(s.buyers).orderBy(s.buyers.name);
  return (
    <>
      <h1>Cash buyers</h1>
      <div className="card">
        <form action={addBuyer} className="inline">
          <label>Name<input name="name" required /></label>
          <label>Phone<input name="phone" /></label>
          <label>Email<input name="email" type="email" /></label>
          <label>Zips (comma separated)<input name="zips" placeholder="93901, 93905" /></label>
          <label>Cities<input name="cities" placeholder="Salinas, Seaside" /></label>
          <label>Max price<input name="maxPrice" type="number" step="5000" style={{ width: 110 }} /></label>
          <label>Min beds<input name="minBeds" type="number" min={0} style={{ width: 70 }} /></label>
          <button>Add buyer</button>
        </form>
        <p className="muted">A buy box needs at least one zip or city to match any home.</p>
      </div>
      {rows.length === 0 ? <p className="muted">No buyers yet.</p> : (
        <table>
          <thead><tr><th>Name</th><th>Contact</th><th>Areas</th><th>Max price</th><th>Min beds</th><th></th></tr></thead>
          <tbody>{rows.map((b) => (
            <tr key={b.id}>
              <td>{b.name}</td>
              <td className="muted">{[b.phone, b.email].filter(Boolean).join(" · ")}</td>
              <td>{[...(b.buyBox.zips ?? []), ...(b.buyBox.cities ?? [])].join(", ")}</td>
              <td>{money(b.buyBox.maxPrice)}</td>
              <td>{b.buyBox.minBeds ?? ""}</td>
              <td>
                <form action={removeBuyer}><input type="hidden" name="id" value={b.id} /><button style={{ background: "#fff", color: "#a2281b", borderColor: "#e4c4c0" }}>Remove</button></form>
              </td>
            </tr>))}
          </tbody>
        </table>
      )}
    </>
  );
}
