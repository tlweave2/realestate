"use client";
// Offer calculator: max allowable offer = ARV × percent − repairs − assignment fee you want.
import { useState, useTransition } from "react";
import { saveOffer } from "@/lib/actions";

export default function OfferCalc({ leadId, propertyId, arv, repairs, loan }:
  { leadId: number | null; propertyId: number; arv: number | null; repairs: number | null; loan: number | null }) {
  const [v, setV] = useState({ arv: arv ?? 0, repairs: repairs ?? 0, pct: 70, fee: 15000, closing: 3 });
  const [saved, setSaved] = useState("");
  const [pending, start] = useTransition();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: Number(e.target.value) || 0 });
  const mao = Math.max(0, v.arv * (v.pct / 100) - v.repairs - v.fee);
  const buyerPrice = mao + v.fee;
  const closingCost = v.arv * (v.closing / 100);
  const f = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
  return (
    <div className="card calc">
      <h2>Offer calculator</h2>
      <div className="inline">
        <label>ARV<input type="number" step={1000} value={v.arv || ""} onChange={set("arv")} /></label>
        <label>Repairs<input type="number" step={500} value={v.repairs || ""} onChange={set("repairs")} /></label>
        <label>Buyer pays % of ARV<input type="number" min={50} max={90} value={v.pct} onChange={set("pct")} /></label>
        <label>Your fee<input type="number" step={1000} value={v.fee} onChange={set("fee")} /></label>
        <label>Buyer closing %<input type="number" step={0.5} value={v.closing} onChange={set("closing")} /></label>
      </div>
      <p>Offer the seller up to <b>{f(mao)}</b>. Your buyer pays {f(buyerPrice)} (plus about {f(closingCost)} to close).</p>
      {loan != null && mao < loan && <p className="badge warn">This offer is below the loan payoff of {f(loan)}, so it would need a short sale.</p>}
      {leadId ? (
        <button disabled={pending || !mao} onClick={() => start(async () => { await saveOffer(leadId, propertyId, mao); setSaved(`Saved ${f(mao)} as the offer.`); })}>
          {pending ? "Saving..." : "Save as offer"}
        </button>
      ) : <p className="muted">Add this home as a lead to save an offer.</p>}
      {saved && <span className="muted"> {saved}</span>}
    </div>
  );
}
