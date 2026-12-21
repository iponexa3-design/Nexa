import type { Timing } from "@/components/board/timing";
import { VERDICT_STYLE, type Verdict } from "@/components/board/verdict";
import { VerdictWithStatus } from "@/components/board/VerdictPill";
import { IndicatorDetails, RangeBar, ScoreGauge, SubscriptionBars, pct, tone } from "@/components/indicator/IpoIndicator";
import type { GmpTrackerRow } from "@/services/gmp-tracker";
import type { Indicator } from "@/services/ipo-indicator-service";
import { formatCurrency, formatPriceBand, formatShortDate, formatSignedCurrency } from "@/utils/format";

export const rupees = (value: number) => formatCurrency(Math.round(value)).replace(/\.00$/, "");
const signedRupees = (value: number) => formatSignedCurrency(Math.round(value)).replace(/\.00$/, "");

interface IpoCardProps {
  row: GmpTrackerRow;
  indicator: Indicator | undefined;
  timing: Timing;
  verdict: Verdict;
  open: boolean;
}

export function IpoCard({ row, indicator, timing, verdict, open }: IpoCardProps) {
  const price = row.issuePrice !== null ? rupees(row.issuePrice) : formatPriceBand(row.priceBandLow, row.priceBandHigh).replace(/\.00/g, "");
  const facts = [price, row.lotSize ? `Lot ${row.lotSize}` : null, row.minimumInvestment ? `Min ${rupees(row.minimumInvestment)}` : null].filter(Boolean);
  return (
    <article
      id={row.slug}
      className="scroll-mt-6 overflow-hidden rounded-3xl bg-white shadow-[0_1px_2px_rgba(15,42,47,0.05),0_12px_32px_-16px_rgba(15,42,47,0.18)] ring-1 ring-slate-200/70"
    >
      <header className="flex items-start justify-between gap-4 px-5 pt-5 sm:px-6">
        <div className="min-w-0">
          <h3 className="text-lg font-bold leading-snug text-slate-900">{row.companyName.replace(/\s+limited$/i, "")}</h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] ${row.ipoType === "SME" ? "bg-[#f5ecdc] text-[#7a5525]" : "bg-[#e3efee] text-[#174a52]"}`}>
              {row.ipoType === "SME" ? "SME" : "Mainboard"}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 ${
                timing.closedToday ? "text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400" : timing.urgent ? "font-semibold text-amber-700" : "font-semibold text-slate-600"
              }`}
            >
              {timing.urgent ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" aria-hidden="true" /> : null}
              {timing.label}
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="tabular-nums">{facts.join(" · ")}</span>
          </div>
        </div>
        <VerdictWithStatus verdict={verdict} row={row} timing={timing} />
      </header>

      <p className="mx-5 mt-4 flex items-start gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[13px] leading-5 text-slate-700 sm:mx-6">
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${VERDICT_STYLE[verdict.kind].dot}`} aria-hidden="true" />
        {verdict.reason}
      </p>

      {indicator ? <IndicatorBody row={row} indicator={indicator} open={open} /> : <Pending row={row} />}
    </article>
  );
}

function IndicatorBody({ row, indicator, open }: { row: GmpTrackerRow; indicator: Indicator; open: boolean }) {
  const { prediction } = indicator;
  const provisional = indicator.biddingOpen;
  const basis = row.basisPrice;
  const listingAt = basis ? basis * (1 + prediction.expectedGain / 100) : null;
  const perLot = basis && row.lotSize ? (basis * row.lotSize * prediction.expectedGain) / 100 : null;

  return (
    <>
      <div className="grid gap-6 px-5 py-5 sm:px-6 lg:grid-cols-[1.35fr_1fr] lg:gap-10">
        <div>
          <div className="flex items-center gap-5">
            <div className="text-center">
              <ScoreGauge score={prediction.score} provisional={provisional} size={84} />
              <div className={`mt-1 text-[10px] font-semibold uppercase tracking-[0.08em] ${provisional ? "text-sky-700" : "text-slate-400"}`}>
                {provisional ? "Live score" : "Final score"}
              </div>
            </div>
            <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
              <div className="col-span-2 sm:col-span-1">
                <dt className="text-[11px] font-medium text-slate-500">Expected listing</dt>
                <dd className={`text-3xl font-black tracking-tight tabular-nums ${tone(prediction.expectedGain)}`}>{pct(prediction.expectedGain)}</dd>
                {listingAt ? <dd className="text-xs tabular-nums text-slate-500">≈ {rupees(listingAt)} per share</dd> : null}
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Profit per lot</dt>
                <dd className={`text-xl font-bold tabular-nums ${perLot === null ? "text-slate-400" : tone(perLot)}`}>{perLot === null ? "—" : signedRupees(perLot)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Chance of gain</dt>
                <dd className="text-xl font-bold tabular-nums text-slate-900">{Math.round(prediction.chanceOfGain * 100)}%</dd>
              </div>
            </dl>
          </div>
          <div className="mt-5">
            <RangeBar low={prediction.low} high={prediction.high} expected={prediction.expectedGain} />
          </div>
        </div>

        <div>
          <div className="mb-2 flex justify-between text-[11px] font-medium text-slate-500">
            <span>Subscription so far (NSE)</span>
            <span className="text-slate-400">{new Date(indicator.fetchedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}</span>
          </div>
          <SubscriptionBars indicator={indicator} ipoType={row.ipoType} />
          <LastGmp row={row} />
        </div>
      </div>

      <details open={open} className="group border-t border-slate-100">
        <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 sm:px-6 [&::-webkit-details-marker]:hidden">
          Why this score?
          <span aria-hidden="true" className="transition group-open:rotate-180">⌄</span>
        </summary>
        <div className="border-t border-slate-100 bg-[#fafcfb] px-5 py-5 sm:px-6">
          <IndicatorDetails indicator={indicator} ipoType={row.ipoType} />
        </div>
      </details>
    </>
  );
}

function LastGmp({ row }: { row: GmpTrackerRow }) {
  if (row.gmp === null) return null;
  const stale = row.gmpFreshness !== "CURRENT";
  return (
    <div className="mt-4 flex items-center justify-between text-xs">
      <span className="text-slate-500">
        {stale ? "Last GMP" : "GMP"}
        {row.gmpSourceUpdatedAt ? ` · ${formatShortDate(row.gmpSourceUpdatedAt)}` : ""}
        {stale ? <span className="ml-1 text-amber-700">(old, unofficial)</span> : null}
      </span>
      <span className={`font-bold tabular-nums ${tone(row.gmp)}`}>
        {signedRupees(row.gmp)}
        {row.gmpPercentage !== null ? <span className="ml-1 font-semibold">({pct(row.gmpPercentage)})</span> : null}
      </span>
    </div>
  );
}

function Pending({ row }: { row: GmpTrackerRow }) {
  if (row.gmp === null) return <div className="h-5" />;
  return (
    <div className="px-5 pb-5 sm:w-80 sm:px-6">
      <LastGmp row={row} />
    </div>
  );
}
