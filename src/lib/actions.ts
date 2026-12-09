"use server";
// Server actions shared by several screens.
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { STAGES } from "./labels";

type Stage = (typeof STAGES)[number];
const ORDER = STAGES as readonly string[];

export async function moveLead(leadId: number, stage: string) {
  if (!ORDER.includes(stage)) return;
  await db.update(s.leads).set({ stage: stage as Stage, updatedAt: new Date() }).where(eq(s.leads.id, leadId));
  revalidatePath("/pipeline");
  revalidatePath("/");
}

/** Saves an offer from the calculator: creates or updates the lead's open deal and moves the lead to Offer if it was earlier. */
export async function saveOffer(leadId: number, propertyId: number, offer: number) {
  if (!Number.isFinite(offer) || offer <= 0) return;
  const [deal] = await db.select().from(s.deals).where(eq(s.deals.leadId, leadId));
  if (deal) await db.update(s.deals).set({ offer }).where(eq(s.deals.id, deal.id));
  else await db.insert(s.deals).values({ leadId, offer, status: "offer made" });
  const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, leadId));
  if (lead && ORDER.indexOf(lead.stage) < ORDER.indexOf("OFFER"))
    await db.update(s.leads).set({ stage: "OFFER", updatedAt: new Date() }).where(eq(s.leads.id, leadId));
  await db.insert(s.activities).values({ leadId, kind: "note", body: `Offer calculated: $${Math.round(offer).toLocaleString("en-US")}`, outcome: "offer" });
  revalidatePath(`/properties/${propertyId}`);
  revalidatePath("/deals");
}

const num = (v: FormDataEntryValue | null) => (v == null || v === "" ? null : Number(v));

export async function saveDeal(form: FormData) {
  const leadId = Number(form.get("leadId"));
  const dealId = num(form.get("dealId"));
  const values = {
    buyerId: num(form.get("buyerId")),
    offer: num(form.get("offer")),
    contractPrice: num(form.get("contractPrice")),
    assignmentFee: num(form.get("assignmentFee")),
    closeDate: (form.get("closeDate") as string) || null,
    status: String(form.get("status") || "open"),
  };
  if (dealId) await db.update(s.deals).set(values).where(eq(s.deals.id, dealId));
  else await db.insert(s.deals).values({ leadId, ...values });
  // Keep the pipeline in step with the deal.
  const stage: Stage | null = values.status === "closed" ? "CLOSED" : values.status === "assigned" ? "ASSIGNED"
    : values.status === "under contract" ? "UNDER_CONTRACT" : values.status === "dead" ? "DEAD" : null;
  if (stage) await db.update(s.leads).set({ stage, updatedAt: new Date() }).where(eq(s.leads.id, leadId));
  revalidatePath("/deals");
  const pid = form.get("propertyId");
  if (pid) revalidatePath(`/properties/${pid}`);
}
