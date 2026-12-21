import { dayLabel, type Timing } from "@/components/board/timing";
import type { ScoreBandRecord } from "@/components/indicator/track-record";
import type { GmpTrackerRow } from "@/services/gmp-tracker";
import type { Indicator } from "@/services/ipo-indicator-service";
import { APPLY_FROM, CONSIDER_FROM } from "@/services/score-calls";

export { APPLY_FROM, CONSIDER_FROM };

export type VerdictKind = "apply" | "consider" | "avoid" | "wait" | "closed" | "upcoming" | "nodata";

export interface Verdict {
  kind: VerdictKind;
  /** One or two words for the pill. */
  label: string;
  /** One plain sentence: why, or what to do next. */
  reason: string;
}

const pct = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(0)}%`;
const share = (value: number) => `${Math.round(value * 100)}%`;

/** Decision for a score once it is final (or close to final). */
export function scoreVerdict(score: number, band: ScoreBandRecord | null): Verdict {
  const record = band ? `${share(band.inProfit)} of past IPOs with this score listed in profit, average ${pct(band.avgGain)}.` : "";
  if (score >= APPLY_FROM) return { kind: "apply", label: "Apply", reason: record || "Strong demand; past IPOs like this mostly listed well." };
  if (score >= CONSIDER_FROM) return { kind: "consider", label: "Consider", reason: record || "Modest gain likely." };
  return { kind: "avoid", label: "Avoid", reason: record || "Past IPOs like this listed around issue price." };
}

/**
 * What to do now. Until 3 pm on the last day the score is provisional
 * (institutions bid late), so the advice is to wait; after that the score decides.
 */
export function verdictOf(row: GmpTrackerRow, indicator: Indicator | undefined, timing: Timing, band: ScoreBandRecord | null): Verdict {
  if (row.category === "upcoming") {
    return { kind: "upcoming", label: "Upcoming", reason: row.openDate ? `Bidding opens ${dayLabel(row.openDate)}.` : "Dates not announced yet." };
  }
  // Closed at 5 pm today: keep showing the final call until midnight.
  if (timing.closedToday && indicator) {
    const call = scoreVerdict(indicator.prediction.score, band);
    return { ...call, reason: `Final call at the 5 pm close. ${call.reason}` };
  }
  if (timing.biddingOver) {
    return {
      kind: "closed",
      label: "Closed",
      reason: indicator ? `Bidding closed. Expected listing ${pct(indicator.prediction.expectedGain)}.` : "Bidding closed.",
    };
  }
  if (!indicator) return { kind: "nodata", label: "No data", reason: "No NSE subscription data yet." };
  if (!timing.decisionOpen) {
    return {
      kind: "wait",
      label: "Wait",
      reason: timing.closesToday
        ? "Decide after 3 pm today, once institutions have bid. Bidding closes at 5 pm."
        : `Decide after 3 pm on ${row.closeDate ? dayLabel(row.closeDate) : "the last day"}, once institutions have bid.`,
    };
  }
  return scoreVerdict(indicator.prediction.score, band);
}

export const VERDICT_STYLE: Record<VerdictKind, { pill: string; dot: string }> = {
  apply: { pill: "bg-emerald-600 text-white shadow-[0_6px_16px_-6px_rgba(5,150,105,0.6)]", dot: "bg-emerald-600" },
  consider: { pill: "bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300", dot: "bg-amber-500" },
  avoid: { pill: "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200", dot: "bg-rose-500" },
  wait: { pill: "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200", dot: "bg-sky-500" },
  closed: { pill: "bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200", dot: "bg-slate-400" },
  upcoming: { pill: "bg-slate-50 text-slate-500 ring-1 ring-inset ring-slate-200", dot: "bg-slate-300" },
  nodata: { pill: "bg-slate-50 text-slate-500 ring-1 ring-inset ring-slate-200", dot: "bg-slate-300" },
};
