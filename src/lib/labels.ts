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
