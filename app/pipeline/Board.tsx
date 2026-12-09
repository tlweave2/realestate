"use client";
import Link from "next/link";
import { useOptimistic, useTransition } from "react";
import { moveLead } from "@/lib/actions";
import { EVENT_LABEL, HOT, STAGES, scoreColor, stageLabel } from "@/lib/labels";

export type Card = {
  leadId: number; propertyId: number; address: string; city: string | null; stage: string;
  followUp: string | null; total: number | null; signals: string[] | null; lastTouch: string | null;
};

export default function Board({ cards, stages }: { cards: Card[]; stages: readonly string[] }) {
  const [, start] = useTransition();
  const [items, move] = useOptimistic(cards, (cur: Card[], m: { leadId: number; stage: string }) =>
    cur.map((c) => (c.leadId === m.leadId ? { ...c, stage: m.stage } : c)));
  const today = new Date().toISOString().slice(0, 10);

  const go = (leadId: number, stage: string) => start(async () => { move({ leadId, stage }); await moveLead(leadId, stage); });

  return (
    <div className="board">
      {stages.map((st) => {
        const col = items.filter((c) => c.stage === st);
        return (
          <div key={st} className="col" onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { const id = Number(e.dataTransfer.getData("text/plain")); if (id) go(id, st); }}>
            <div className="colhead">{stageLabel(st)} <span className="muted">{col.length}</span></div>
            {col.slice(0, 150).map((c) => (
              <div key={c.leadId} className="kcard" draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", String(c.leadId))}
                style={{ borderLeftColor: scoreColor(c.total) }}>
                <div><b>{c.total ?? "–"}</b> <Link href={`/properties/${c.propertyId}`}>{c.address}</Link></div>
                <div className="muted">{c.city}</div>
                <div>{(c.signals ?? []).slice(0, 3).map((t) => <span key={t} className={`badge ${HOT.has(t) ? "hot" : ""}`}>{EVENT_LABEL[t] ?? t}</span>)}</div>
                {c.followUp && <div className={c.followUp <= today ? "due" : "muted"}>Follow up {c.followUp}</div>}
                <select value={c.stage} onChange={(e) => go(c.leadId, e.target.value)} aria-label="Move to stage">
                  {STAGES.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}
                </select>
              </div>
            ))}
            {col.length > 150 && <div className="muted">+{col.length - 150} more on the Leads page</div>}
          </div>
        );
      })}
    </div>
  );
}
