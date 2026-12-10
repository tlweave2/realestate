export const EVENT_LABEL: Record<string, string> = {
  NOD: "Pre-foreclosure (NOD)",
  NOTICE_OF_SALE: "Notice of sale",
  AUCTION: "Auction",
  TAX_DEFAULT: "Tax delinquent",
  TAX_AUCTION: "Tax auction",
  TAX_LIEN: "Tax lien",
  INVOLUNTARY_LIEN: "Lien",
  JUDGMENT: "Judgment",
  PROBATE: "Probate",
  REO: "Bank owned",
};
export const HOT = new Set(["NOD", "NOTICE_OF_SALE", "AUCTION", "TAX_AUCTION"]);
export const STAGES = ["NEW", "RESEARCHING", "CONTACTED", "APPOINTMENT", "OFFER", "UNDER_CONTRACT", "ASSIGNED", "CLOSED", "DEAD"] as const;
export const stageLabel = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");
export const money = (n?: number | null) => (n == null ? "–" : "$" + Math.round(n).toLocaleString("en-US"));
export const DEAL_STATUSES = ["offer made", "under contract", "assigned", "closed", "dead"] as const;
export const scoreColor = (t?: number | null) => (t == null ? "#9aa3b2" : t >= 60 ? "#c0392b" : t >= 45 ? "#e67e22" : t >= 30 ? "#f1c40f" : "#7f8c9d");

type OutcomeDef = { label: string; followUpDays: number | null; contacted?: boolean; phoneStatus?: "WRONG" | "DNC" };
/** One-tap call results. followUpDays sets the lead's next follow-up (null leaves it); phoneStatus marks the number dialed. */
export const CALL_OUTCOMES = {
  NO_ANSWER: { label: "No answer", followUpDays: 2 },
  VOICEMAIL: { label: "Left voicemail", followUpDays: 3 },
  NEEDS_TEXT: { label: "Needs a text", followUpDays: 0 },
  TEXT_SENT: { label: "Text sent", followUpDays: 2 },
  CALL_BACK: { label: "Call back", followUpDays: 1, contacted: true },
  TALKED: { label: "Talked", followUpDays: 7, contacted: true },
  NOT_INTERESTED: { label: "Not interested", followUpDays: 90, contacted: true },
  WRONG_NUMBER: { label: "Wrong number", followUpDays: null, phoneStatus: "WRONG" },
  DNC: { label: "Do not call this number", followUpDays: null, phoneStatus: "DNC" },
} satisfies Record<string, OutcomeDef>;
export type CallOutcome = keyof typeof CALL_OUTCOMES;
export const PHONE_STATUS_LABEL: Record<string, string> = { UNKNOWN: "not tried", GOOD: "good", WRONG: "wrong number", DNC: "do not call" };

/** Links for researching a home and its owner. */
export const streetViewUrl = (p: { lat?: number | null; lng?: number | null; address?: string | null; city?: string | null; state?: string | null }) =>
  p.lat != null && p.lng != null
    ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat},${p.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.address, p.city, p.state].filter(Boolean).join(", "))}`;
export const peopleSearchUrl = (name: string, city?: string | null, state = "CA") =>
  `https://www.truepeoplesearch.com/results?name=${encodeURIComponent(name)}&citystatezip=${encodeURIComponent([city, state].filter(Boolean).join(", "))}`;
export const obituarySearchUrl = (name: string, city?: string | null) =>
  `https://www.google.com/search?q=${encodeURIComponent(`"${name}" obituary ${city ?? ""}`.trim())}`;

/** Owner names in county records are often "SMITH JOHN A" or "SMITH JOHN & MARY TR"; this makes a friendly first name. */
export function firstName(owner?: string | null) {
  if (!owner) return null;
  if (/\b(LLC|INC|TRUST|TR|CORP|CO|BANK|ESTATE)\b/i.test(owner) && !/,/.test(owner)) {
    const parts = owner.replace(/\b(TR|TRUST|ESTATE|ET AL|ETAL)\b.*$/i, "").trim().split(/\s+/);
    if (parts.length < 2 || /\b(LLC|INC|CORP|BANK)\b/i.test(owner)) return null;
    return cap(parts[1]);
  }
  const t = owner.trim();
  if (t.includes(",")) return cap(t.split(",")[1].trim().split(/\s+/)[0]);
  const parts = t.split(/\s+/);
  // All caps usually means county order (LAST FIRST); mixed case usually means First Last.
  return cap(t === t.toUpperCase() && parts.length > 1 ? parts[1] : parts[0]);
}
const cap = (w?: string) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : null);
