"use server";
// Calling: phone numbers for owners and their relatives, one-tap call outcomes, and the condition checklist.
// A call outcome never removes a lead. It logs the call, sets the next follow-up date and, for a wrong
// number or do-not-call, marks that one number so it isn't dialed again.
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { formatPhone, phoneDigits } from "./ingest";
import { rescore } from "./rescore";
import { CALL_OUTCOMES, type CallOutcome } from "./labels";
import { CONDITION_SIGNS } from "./score";

const addDays = (n: number) => {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const refresh = (propertyId: number) => {
  revalidatePath(`/properties/${propertyId}`);
  revalidatePath("/call");
  revalidatePath("/today");
};

export async function logCall(form: FormData) {
  const propertyId = Number(form.get("propertyId"));
  const leadId = Number(form.get("leadId"));
  const contactId = Number(form.get("contactId")) || null;
  const outcome = String(form.get("outcome")) as CallOutcome;
  const o: { label: string; followUpDays: number | null; contacted?: boolean; phoneStatus?: "WRONG" | "DNC" } | undefined = CALL_OUTCOMES[outcome];
  if (!o || !leadId) return;
  const [c] = contactId ? await db.select().from(s.contacts).where(eq(s.contacts.id, contactId)) : [];
  const note = String(form.get("note") ?? "").trim();
  const who = c ? `${c.name}${c.relation !== "owner" ? ` (${c.relation})` : ""} ${c.phone ?? ""}`.trim() : "";
  await db.insert(s.activities).values({
    leadId, kind: outcome === "TEXT_SENT" ? "text" : "call", outcome: o.label.toLowerCase(),
    body: [who, note].filter(Boolean).join(" · ") || null,
  });
  if (c && o.phoneStatus) await db.update(s.contacts).set({ phoneStatus: o.phoneStatus }).where(eq(s.contacts.id, c.id));
  if (c && outcome === "TALKED" && c.phoneStatus === "UNKNOWN") await db.update(s.contacts).set({ phoneStatus: "GOOD" }).where(eq(s.contacts.id, c.id));
  const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, leadId));
  if (lead) {
    const early = lead.stage === "NEW" || lead.stage === "RESEARCHING";
    await db.update(s.leads).set({
      nextFollowUp: o.followUpDays == null ? lead.nextFollowUp : addDays(o.followUpDays),
      stage: o.contacted && early ? "CONTACTED" : lead.stage,
      updatedAt: new Date(),
    }).where(eq(s.leads.id, leadId));
  }
  refresh(propertyId);
}

export async function addContact(form: FormData) {
  const propertyId = Number(form.get("propertyId"));
  const ownerId = Number(form.get("ownerId"));
  const name = String(form.get("name") ?? "").trim();
  const phone = String(form.get("phone") ?? "").trim();
  if (!ownerId || (!name && !phone)) return;
  const [o] = await db.select().from(s.owners).where(eq(s.owners.id, ownerId));
  if (!o) return;
  const existing = await db.select().from(s.contacts).where(eq(s.contacts.ownerId, ownerId));
  if (phone && existing.some((c) => phoneDigits(c.phone) === phoneDigits(phone))) return; // already on file
  await db.insert(s.contacts).values({
    ownerId, name: name || o.name, relation: String(form.get("relation") || "owner"),
    phone: phone ? formatPhone(phone) : null, note: String(form.get("note") ?? "").trim() || null,
  });
  refresh(propertyId);
}

export async function setPhoneStatus(form: FormData) {
  const propertyId = Number(form.get("propertyId"));
  const status = String(form.get("status")) as (typeof s.phoneStatus.enumValues)[number];
  if (!s.phoneStatus.enumValues.includes(status)) return;
  await db.update(s.contacts).set({ phoneStatus: status }).where(eq(s.contacts.id, Number(form.get("contactId"))));
  refresh(propertyId);
}

export async function saveOwnerResearch(form: FormData) {
  const propertyId = Number(form.get("propertyId"));
  await db.update(s.owners).set({
    skipTraced: form.get("skipTraced") === "on",
    deceased: form.get("deceased") === "on",
    obituaryUrl: String(form.get("obituaryUrl") ?? "").trim() || null,
  }).where(eq(s.owners.id, Number(form.get("ownerId"))));
  await rescore([propertyId]);
  refresh(propertyId);
}

export async function saveCondition(form: FormData) {
  const propertyId = Number(form.get("propertyId"));
  const signs = form.getAll("sign").map(String).filter((k) => k in CONDITION_SIGNS);
  const c = form.get("condition");
  await db.update(s.properties).set({
    conditionSigns: signs, condition: c ? Math.min(5, Math.max(1, Number(c))) : null, updatedAt: new Date(),
  }).where(eq(s.properties.id, propertyId));
  await rescore([propertyId]);
  refresh(propertyId);
}
