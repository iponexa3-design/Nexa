import Link from "next/link";
import { AutoRefresh } from "@/components/board/AutoRefresh";
import { IpoCard } from "@/components/board/IpoCard";
import { currentTime, timingOf, type Timing } from "@/components/board/timing";
import { APPLY_FROM, CONSIDER_FROM, VERDICT_STYLE, verdictOf, type Verdict } from "@/components/board/verdict";
import { VerdictPill } from "@/components/board/VerdictPill";
import { IndicatorAccuracy } from "@/components/indicator/IndicatorAccuracy";
import { pct, scoreBand, tone } from "@/components/indicator/IpoIndicator";
import { bandFor, readBacktest, readHoldout, type BacktestSummary } from "@/components/indicator/track-record";
import { getIndicators, type Indicator } from "@/services/ipo-indicator-service";
import { getGmpTrackerData } from "@/services/ipo-query-service";
import type { GmpTrackerRow } from "@/services/gmp-tracker";
import { formatDateTime } from "@/utils/format";

type TypeFilter = "all" | "MAINBOARD" | "SME";

const TYPES: Array<{ key: TypeFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "MAINBOARD", label: "Mainboard" },
  { key: "SME", label: "SME" },
];

const SECTIONS: Array<{ key: GmpTrackerRow["category"]; title: string; sortBy: "closeDate" | "listingDate" | "openDate" }> = [
  { key: "open", title: "Bidding now", sortBy: "closeDate" },
  { key: "closed", title: "Awaiting listing", sortBy: "listingDate" },
  { key: "upcoming", title: "Upcoming", sortBy: "openDate" },
];

interface Entry {
  row: GmpTrackerRow;
  indicator: Indicator | undefined;
  timing: Timing;
  verdict: Verdict;
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

/** Personal IPO board: a clear apply / avoid call for every IPO not yet listed. */
export default async function HomePage(props: PageProps<"/">) {
  const [data, params] = await Promise.all([getGmpTrackerData(), props.searchParams]);
  const typeParam = first(params.type).toUpperCase() as TypeFilter;
  const type: TypeFilter = typeParam === "MAINBOARD" || typeParam === "SME" ? typeParam : "all";
  // ?details=all opens every "Why this score?" panel.
  const openAll = first(params.details).toLowerCase() === "all";

  const now = currentTime();
  const rows = activeRows(data.rows, now).filter((row) => type === "all" || row.ipoType === type);
  const indicators = getIndicators(rows);
  const backtest = readBacktest();
  const holdout = readHoldout();

  const sections = SECTIONS.map((section) => ({
    ...section,
    entries: rows
      .filter((row) => row.category === section.key)
      .sort((a, b) => Date.parse(a[section.sortBy] ?? "9999") - Date.parse(b[section.sortBy] ?? "9999"))
      .map((row): Entry => {
        const indicator = indicators[row.slug];
        const timing = timingOf(row, now);
        const band = indicator ? bandFor(backtest, row.ipoType, indicator.prediction.score) : null;
        return { row, indicator, timing, verdict: verdictOf(row, indicator, timing, band) };
      }),
  }));
  const biddingNow = sections.find((section) => section.key === "open")?.entries ?? [];
  // When the live NSE scores were last fetched (they refresh every 10 minutes while bidding).
  const scoresAt = Object.values(indicators).reduce<string | null>((latest, item) => (latest === null || item.fetchedAt > latest ? item.fetchedAt : latest), null);

  return (
    <div className="min-h-screen">
      <AutoRefresh />
      <div className="bg-[#0b2226] bg-[radial-gradient(ellipse_at_85%_-10%,rgba(56,150,150,0.45),transparent_55%)] text-white">
        <div className="mx-auto max-w-[1080px] px-4 pb-28 pt-6 sm:px-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-[#3a9c9c] to-[#174a52] text-sm font-black ring-1 ring-white/20">N</span>
              <span className="text-lg font-black tracking-tight">IPONexa</span>
            </div>
            <span className="text-right text-xs leading-5 text-white/60">
              {scoresAt ? (
                <>
                  <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 align-middle" aria-hidden="true" />
                  Scores updated {formatTime(scoresAt)}
                </>
              ) : data.dataUpdatedAt ? (
                `Updated ${formatDateTime(data.dataUpdatedAt)} IST`
              ) : (
                "No data yet"
              )}
            </span>
          </div>
          <h1 className="mt-10 text-3xl font-black tracking-tight sm:text-[40px]">IPO listing score</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-white/65">
            Apply or skip, for every IPO, from live NSE subscription and how 900+ past IPOs listed.
          </p>
          <div className="mt-3 flex gap-4 text-xs font-semibold text-[#8fd0cc]">
            <a href="#track-record" className="hover:text-white">Track record →</a>
          </div>
        </div>
      </div>

      <div className="mx-auto -mt-20 max-w-[1080px] px-4 pb-16 sm:px-6">
        <DecisionBoard entries={biddingNow} type={type} />
        <HowToDecide backtest={backtest} />

        {data.liveFeedUnavailable ? (
          <p role="status" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            No saved IPO data and the data feed is unavailable right now.
          </p>
        ) : null}

        {sections.map((section) =>
          section.entries.length === 0 ? null : (
            <section key={section.key} className="mt-10">
              <h2 className="mb-4 text-lg font-black text-slate-900">
                {section.title} <span className="ml-1 text-sm font-bold text-slate-400">{section.entries.length}</span>
              </h2>
              <div className="grid gap-5">
                {section.entries.map((entry) => (
                  <IpoCard key={entry.row.slug} row={entry.row} indicator={entry.indicator} timing={entry.timing} verdict={entry.verdict} open={openAll} />
                ))}
              </div>
            </section>
          ),
        )}

        <IndicatorAccuracy summary={backtest} holdout={holdout} open={openAll} />

        <footer className="mt-10 border-t border-slate-200 pt-5 text-xs leading-5 text-slate-500">
          Scores use official NSE subscription data and are an estimate from past patterns, not a guarantee. Listing gain is
          at the listing-day open, before charges, and assumes allotment. GMP is unofficial and shown for reference only.
        </footer>
      </div>
    </div>
  );
}

/** Every IPO in one glance: when, score, expected gain, and the call. */
function DecisionBoard({ entries, type }: { entries: Entry[]; type: TypeFilter }) {
  return (
    <div className="overflow-hidden rounded-3xl bg-white shadow-[0_24px_48px_-24px_rgba(11,34,38,0.35)] ring-1 ring-slate-200/70">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
        <h2 className="text-base font-black text-slate-900">Should I apply?</h2>
        <nav aria-label="IPO type" className="inline-flex rounded-full bg-slate-100 p-0.5">
          {TYPES.map((item) => (
            <Link
              key={item.key}
              href={item.key === "all" ? "/" : `/?type=${item.key}`}
              aria-current={type === item.key ? "page" : undefined}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                type === item.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
      {entries.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-slate-500">No IPO is open for bidding right now.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {entries.map(({ row, indicator, timing, verdict }) => {
            const score = indicator?.prediction.score;
            return (
              <li key={row.slug}>
                <a href={`#${row.slug}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-5 py-3 transition hover:bg-slate-50 sm:grid-cols-[1fr_64px_80px_112px] sm:px-6">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-slate-900">{row.companyName.replace(/\s+limited$/i, "")}</div>
                    <div className={`text-xs ${timing.urgent ? "font-semibold text-amber-700" : "text-slate-500"}`}>
                      {row.ipoType === "SME" ? "SME · " : ""}
                      {timing.closedToday ? (
                        <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">Closed · final call</span>
                      ) : (
                        timing.label
                      )}
                    </div>
                  </div>
                  <div className="hidden text-right sm:block">
                    {score === undefined ? (
                      <span className="text-sm text-slate-300">—</span>
                    ) : (
                      <span className={`text-lg font-black tabular-nums ${scoreBand(score).text}`}>{score}</span>
                    )}
                    <div className="text-[10px] uppercase tracking-[0.08em] text-slate-400">Score</div>
                  </div>
                  <div className="hidden text-right sm:block">
                    {indicator ? (
                      <span className={`text-sm font-bold tabular-nums ${tone(indicator.prediction.expectedGain)}`}>{pct(indicator.prediction.expectedGain)}</span>
                    ) : (
                      <span className="text-sm text-slate-300">—</span>
                    )}
                    <div className="text-[10px] uppercase tracking-[0.08em] text-slate-400">Expected</div>
                  </div>
                  <div className="row-span-2 flex justify-end sm:row-span-1">
                    <VerdictPill verdict={verdict} size="sm" />
                  </div>
                  {indicator ? (
                    <div className="text-xs tabular-nums text-slate-500 sm:hidden">
                      Score <strong className={scoreBand(indicator.prediction.score).text}>{indicator.prediction.score}</strong> · Expected{" "}
                      <strong className={tone(indicator.prediction.expectedGain)}>{pct(indicator.prediction.expectedGain)}</strong>
                    </div>
                  ) : null}
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Combined record of the score bands in [from, to). */
function bandStats(backtest: BacktestSummary | null, from: number, to: number) {
  const bands = backtest?.types.find((item) => item.type === "MAINBOARD")?.bands.filter((band) => band.from >= from && band.from < to) ?? [];
  const ipos = bands.reduce((sum, band) => sum + band.ipos, 0);
  if (ipos === 0) return null;
  return {
    avgGain: bands.reduce((sum, band) => sum + band.avgGain * band.ipos, 0) / ipos,
    inProfit: bands.reduce((sum, band) => sum + band.inProfit * band.ipos, 0) / ipos,
  };
}

/** The four calls, each with how past Mainboard IPOs in that range listed. */
function HowToDecide({ backtest }: { backtest: BacktestSummary | null }) {
  const record = (from: number, to: number) => {
    const stats = bandStats(backtest, from, to);
    return stats ? `Past IPOs: avg ${pct(stats.avgGain, 0)}, ${Math.round(stats.inProfit * 100)}% in profit` : "";
  };
  const items: Array<{ kind: keyof typeof VERDICT_STYLE; title: string; body: string; record: string }> = [
    { kind: "apply", title: `Apply · score ${APPLY_FROM}+`, body: "Strong demand.", record: record(APPLY_FROM, 101) },
    { kind: "consider", title: `Consider · ${CONSIDER_FROM}–${APPLY_FROM - 1}`, body: "Small gain likely.", record: record(CONSIDER_FROM, APPLY_FROM) },
    { kind: "avoid", title: `Avoid · below ${CONSIDER_FROM}`, body: "Flat or loss likely.", record: record(0, CONSIDER_FROM) },
    { kind: "wait", title: "Wait", body: "Score is live until 3 pm on the last day, when institutions bid.", record: "" },
  ];
  return (
    <div className="mt-5 grid gap-x-6 gap-y-4 rounded-3xl bg-white/70 px-5 py-4 ring-1 ring-slate-200/70 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
      {items.map((item) => (
        <div key={item.kind} className="flex gap-2.5">
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${VERDICT_STYLE[item.kind].dot}`} aria-hidden="true" />
          <div className="text-xs leading-5">
            <div className="text-[13px] font-bold text-slate-900">{item.title}</div>
            <div className="text-slate-600">{item.body}</div>
            {item.record ? <div className="tabular-nums text-slate-500">{item.record}</div> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Only issues that still matter: listed IPOs and undated announcements are
 * left out, and so are issues closed over 30 days ago that never got a
 * listing date (withdrawn or stuck in the feed).
 */
function activeRows(rows: GmpTrackerRow[], now: number): GmpTrackerRow[] {
  const staleBefore = now - 30 * 86_400_000;
  return rows.filter(
    (row) =>
      row.category !== "listed" &&
      row.openDate !== null &&
      !(row.listingDate === null && row.closeDate !== null && Date.parse(row.closeDate) < staleBefore),
  );
}

/** "4:50 pm IST" today, else "20 Dec, 4:50 pm IST". */
function formatTime(value: string): string {
  const date = new Date(value);
  const options = { timeZone: "Asia/Kolkata" } as const;
  const time = date.toLocaleTimeString("en-IN", { ...options, hour: "numeric", minute: "2-digit" });
  const day = date.toLocaleDateString("en-CA", options);
  const today = new Date(currentTime()).toLocaleDateString("en-CA", options);
  return day === today ? `${time} IST` : `${date.toLocaleDateString("en-IN", { ...options, day: "numeric", month: "short" })}, ${time} IST`;
}
