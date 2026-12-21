import type { Timing } from "@/components/board/timing";
import { VERDICT_STYLE, type Verdict } from "@/components/board/verdict";
import type { GmpTrackerRow } from "@/services/gmp-tracker";

export function VerdictPill({ verdict, size = "md" }: { verdict: Verdict; size?: "sm" | "md" }) {
  const style = VERDICT_STYLE[verdict.kind];
  return (
    <span
      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-black uppercase tracking-[0.08em] ${style.pill} ${
        size === "md" ? "min-w-[104px] px-4 py-2 text-sm" : "min-w-[84px] px-3 py-1 text-[11px]"
      }`}
    >
      {verdict.kind === "wait" ? <span aria-hidden="true">◷</span> : null}
      {verdict.label}
    </span>
  );
}

/** Where the IPO stands: shown in small letters under the decision. */
export function ipoStatus(row: GmpTrackerRow, timing: Timing): { label: string; tone: string } {
  if (timing.biddingOver) return { label: "Closed", tone: "text-slate-400" };
  if (row.category === "open") return { label: "Open", tone: "text-emerald-600" };
  return { label: "Upcoming", tone: "text-sky-600" };
}

/** The decision, with the IPO's status (Open / Closed / Upcoming) underneath. */
export function VerdictWithStatus({ verdict, row, timing, size = "md" }: { verdict: Verdict; row: GmpTrackerRow; timing: Timing; size?: "sm" | "md" }) {
  const status = ipoStatus(row, timing);
  return (
    <div className="flex flex-col items-center gap-1">
      <VerdictPill verdict={verdict} size={size} />
      {status.label.toLowerCase() !== verdict.label.toLowerCase() ? (
        <span className={`text-[10px] font-bold uppercase tracking-[0.1em] ${status.tone}`}>{status.label}</span>
      ) : null}
    </div>
  );
}
