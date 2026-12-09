import Link from "next/link";
import { sql } from "@/db";
import { money } from "@/lib/labels";

export const dynamic = "force-dynamic";

type Row = { id: number; property_id: number; address: string | null; apn: string; city: string | null; buyer: string | null;
  offer: number | null; contract_price: number | null; assignment_fee: number | null; close_date: string | null; status: string };

export default async function Deals() {
  const rows = await sql<Row[]>`
    select d.id, p.id as property_id, p.address, p.apn, p.city, b.name as buyer, d.offer, d.contract_price, d.assignment_fee,
           d.close_date::text, d.status
    from deals d join leads l on l.id = d.lead_id join properties p on p.id = l.property_id left join buyers b on b.id = d.buyer_id
    order by case d.status when 'closed' then 3 when 'dead' then 4 else 1 end, d.close_date nulls last, d.id desc`;
  const year = String(new Date().getFullYear());
  const closed = rows.filter((r) => r.status === "closed");
  const sum = (a: Row[]) => a.reduce((t, r) => t + (r.assignment_fee ?? 0), 0);
  const pending = rows.filter((r) => r.status === "under contract" || r.status === "assigned");
  return (
    <>
      <h1>Deals</h1>
      <div className="stats">
        <div className="card"><div className="muted">Fees closed this year</div><b>{money(sum(closed.filter((r) => r.close_date?.startsWith(year))))}</b></div>
        <div className="card"><div className="muted">Fees closed, all time</div><b>{money(sum(closed))}</b></div>
        <div className="card"><div className="muted">Fees pending</div><b>{money(sum(pending))}</b> <span className="muted">{pending.length} deals</span></div>
        <div className="card"><div className="muted">Offers out</div><b>{rows.filter((r) => r.status === "offer made").length}</b></div>
      </div>
      {rows.length === 0 ? <p className="muted">No deals yet. Save an offer from a home's page to start one.</p> : (
        <table>
          <thead><tr><th>Home</th><th>Status</th><th>Buyer</th><th className="num">Offer</th><th className="num">Contract</th><th className="num">Fee</th><th>Close</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/properties/${r.property_id}`}>{r.address ?? `APN ${r.apn}`}</Link> <span className="muted">{r.city}</span></td>
              <td>{r.status}</td><td>{r.buyer ?? <span className="muted">none yet</span>}</td>
              <td className="num">{money(r.offer)}</td><td className="num">{money(r.contract_price)}</td>
              <td className="num">{money(r.assignment_fee)}</td><td>{r.close_date ?? ""}</td>
            </tr>))}
          </tbody>
        </table>
      )}
    </>
  );
}
