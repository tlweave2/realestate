import { eq, inArray, sql } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { score } from "./score";

export type BuyBox = { zips?: string[]; cities?: string[]; maxPrice?: number; minBeds?: number };

export function matchesBox(p: { zip?: string | null; city?: string | null; beds?: number | null }, price: number | null, b: BuyBox) {
  if (!b.zips?.length && !b.cities?.length) return false; // a box with no area matches nothing
  if (b.zips?.length && !b.zips.includes(p.zip ?? "")) return false;
  if (b.cities?.length && !b.cities.some((c) => c.toLowerCase() === (p.city ?? "").toLowerCase())) return false;
  if (b.minBeds && (p.beds ?? 0) < b.minBeds) return false;
  if (b.maxPrice && price != null && price > b.maxPrice) return false;
  return true;
}

/** Re-scores the given properties, or every property when ids is empty. Works in chunks so a
 *  countywide base load (tens of thousands of parcels) scores in one pass. Returns how many were scored. */
export async function rescore(ids?: number[]) {
  const all = ids?.length ? ids : (await db.select({ id: s.properties.id }).from(s.properties)).map((r) => r.id);
  if (!all.length) return 0;
  const buyers = await db.select().from(s.buyers);
  const CHUNK = 2000;
  for (let i = 0; i < all.length; i += CHUNK) {
    const pid = all.slice(i, i + CHUNK);
    const [props, events, fins, owners] = await Promise.all([
      db.select().from(s.properties).where(inArray(s.properties.id, pid)),
      db.select().from(s.distressEvents).where(inArray(s.distressEvents.propertyId, pid)),
      db.select().from(s.finances).where(inArray(s.finances.propertyId, pid)),
      db.select({ propertyId: s.propertyOwners.propertyId, o: s.owners })
        .from(s.propertyOwners).innerJoin(s.owners, eq(s.owners.id, s.propertyOwners.ownerId))
        .where(inArray(s.propertyOwners.propertyId, pid)),
    ]);
    const by = <T extends { propertyId: number }>(rows: T[]) => {
      const m = new Map<number, T[]>();
      for (const r of rows) m.set(r.propertyId, [...(m.get(r.propertyId) ?? []), r]);
      return m;
    };
    const ev = by(events), fin = by(fins), own = by(owners);
    const now = new Date();
    const rows = props.map((p) => {
      const f = fin.get(p.id)?.[0];
      const price = f?.estValue ?? f?.arv ?? null;
      const out = score({
        ...p,
        owner: own.get(p.id)?.[0]?.o ?? null,
        events: ev.get(p.id) ?? [],
        fin: f ?? null,
        matchesBuyer: buyers.some((b) => matchesBox(p, price, b.buyBox)),
      }, now);
      return { propertyId: p.id, ...out, scoredAt: now };
    });
    for (let j = 0; j < rows.length; j += 500) {
      await db.insert(s.scores).values(rows.slice(j, j + 500)).onConflictDoUpdate({
        target: s.scores.propertyId,
        set: {
          quality: sql`excluded.quality`, motivation: sql`excluded.motivation`, deal: sql`excluded.deal`,
          total: sql`excluded.total`, flags: sql`excluded.flags`, reasons: sql`excluded.reasons`, scoredAt: sql`excluded.scored_at`,
        },
      });
    }
  }
  return all.length;
}
