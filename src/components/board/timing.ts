import type { GmpTrackerRow } from "@/services/gmp-tracker";

const IST = "Asia/Kolkata";
const dayOf = (value: string | number) => new Date(value).toLocaleDateString("en-CA", { timeZone: IST });
export const dayLabel = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short" });

export interface Timing {
  /** Short status line, e.g. "Closes today, 5 pm". */
  label: string;
  urgent: boolean;
  /** Bidding closes today and is still open. */
  closesToday: boolean;
  /** Last bidding day, 3–5 pm IST: institutions have bid, so the score is close to final. */
  decisionOpen: boolean;
  /** Bidding is over (closed earlier, or after 5 pm on the close date). */
  biddingOver: boolean;
  /** Bidding closed at 5 pm today: the final call stays on the board until midnight. */
  closedToday: boolean;
}

const base = { urgent: false, closesToday: false, decisionOpen: false, biddingOver: false, closedToday: false };

/** Where the IPO is in its timeline, relative to `now`. */
export function timingOf(row: GmpTrackerRow, now: number): Timing {
  const today = dayOf(now);
  if (row.category === "open") {
    if (!row.closeDate) return { ...base, label: "Bidding open" };
    if (dayOf(row.closeDate) === today) {
      const at = (time: string) => Date.parse(`${today}T${time}:00+05:30`);
      if (now >= at("17:00")) return { ...base, label: "Closed today, 5 pm", biddingOver: true, closedToday: true };
      return { ...base, label: "Closes today, 5 pm", urgent: true, closesToday: true, decisionOpen: now >= at("15:00") };
    }
    return { ...base, label: `Closes ${dayLabel(row.closeDate)}` };
  }
  if (row.category === "closed") {
    if (!row.listingDate) return { ...base, label: "Awaiting listing date", biddingOver: true };
    const listsToday = dayOf(row.listingDate) === today;
    return { ...base, label: listsToday ? "Lists today" : `Lists ${dayLabel(row.listingDate)}`, biddingOver: true };
  }
  return { ...base, label: row.openDate ? `Opens ${dayLabel(row.openDate)}` : "Dates not announced" };
}

/** The current time; kept out of components so render stays pure. */
export function currentTime(): number {
  return Date.now();
}
