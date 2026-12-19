import { VERDICT_STYLE, type Verdict } from "@/components/board/verdict";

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
