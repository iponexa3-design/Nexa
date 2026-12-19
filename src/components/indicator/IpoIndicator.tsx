import type { Indicator } from "@/services/ipo-indicator-service";
import { formatDateTime, formatShortDate } from "@/utils/format";

export const pct = (value: number, digits = 1) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(digits)}%`;
export const times = (value: number | null) =>
  value === null ? "—" : `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)}x`;
export const tone = (value: number) => (value > 0.5 ? "text-emerald-700" : value < -0.5 ? "text-rose-700" : "text-slate-600");

export interface ScoreBand {
  label: string;
  /** Ring / bar colour. */
  stroke: string;
  /** Text colour for the label. */
  text: string;
  /** Soft background for chips. */
  soft: string;
}

export function scoreBand(score: number): ScoreBand {
  if (score >= 80) return { label: "Strong", stroke: "#059669", text: "text-emerald-700", soft: "bg-emerald-50 ring-emerald-200" };
  if (score >= 60) return { label: "Good", stroke: "#10b981", text: "text-emerald-700", soft: "bg-emerald-50 ring-emerald-200" };
  if (score >= 40) return { label: "Average", stroke: "#64748b", text: "text-slate-700", soft: "bg-slate-50 ring-slate-200" };
  if (score >= 20) return { label: "Weak", stroke: "#f59e0b", text: "text-amber-700", soft: "bg-amber-50 ring-amber-200" };
  return { label: "Poor", stroke: "#f43f5e", text: "text-rose-700", soft: "bg-rose-50 ring-rose-200" };
}

/** Circular 0–100 gauge. Dashed when the score is provisional (bidding still open). */
export function ScoreGauge({ score, provisional, size = 96 }: { score: number; provisional: boolean; size?: number }) {
  const band = scoreBand(score);
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={radius} fill="none" stroke="#e8eeed" strokeWidth="9" />
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke={band.stroke}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(score / 100) * circumference} ${circumference}`}
          opacity={provisional ? 0.45 : 1}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[28px] font-black leading-none tabular-nums text-slate-900">{score}</span>
        <span className={`mt-0.5 text-[11px] font-bold uppercase tracking-[0.08em] ${band.text}`}>{band.label}</span>
      </div>
      <span className="sr-only">
        Score {score} out of 100, {band.label}
        {provisional ? ", provisional" : ""}
      </span>
    </div>
  );
}

/** Likely range of listing gain, with zero and the estimate marked. */
export function RangeBar({ low, high, expected }: { low: number; high: number; expected: number }) {
  const min = Math.min(low, expected, -10);
  const max = Math.max(high, expected, 20);
  const pad = (max - min) * 0.06;
  const from = min - pad;
  const span = max + pad - from;
  const at = (value: number) => `${((value - from) / span) * 100}%`;
  return (
    <div>
      <div className="relative h-2.5 rounded-full bg-slate-100">
        <div
          className="absolute inset-y-0 rounded-full bg-gradient-to-r from-emerald-200 to-emerald-400"
          style={{ left: at(low), width: `${((high - low) / span) * 100}%` }}
        />
        <div className="absolute -top-1 bottom-[-4px] w-px bg-slate-400" style={{ left: at(0) }} title="Issue price" />
        <div
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-slate-900 shadow"
          style={{ left: at(expected) }}
        />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] tabular-nums text-slate-500">
        <span>{pct(low, 0)}</span>
        <span>Likely range</span>
        <span>{pct(high, 0)}</span>
      </div>
    </div>
  );
}

/** Subscription by category on a log scale (1x, 10x, 100x read evenly). */
export function SubscriptionBars({ indicator, ipoType }: { indicator: Indicator; ipoType: "MAINBOARD" | "SME" }) {
  const s = indicator.subscription;
  const rows: Array<[string, number | null]> =
    ipoType === "MAINBOARD"
      ? [
          ["QIB", s.qib],
          ["Big HNI", s.niiBig],
          ["Small HNI", s.niiSmall],
          ["Retail", s.retail],
          ["Total", s.total],
        ]
      : [
          ["HNI", s.nii],
          ["Individual", s.retail],
          ["Total", s.total],
        ];
  const width = (value: number) => `${Math.max(2, Math.min(100, (Math.log10(1 + value) / Math.log10(301)) * 100))}%`;
  return (
    <dl className="space-y-1.5">
      {rows.filter(([label, value]) => value !== null || label === "Total").map(([label, value]) => (
        <div key={label} className="grid grid-cols-[72px_1fr_48px] items-center gap-2 text-xs">
          <dt className={label === "Total" ? "font-bold text-slate-900" : "text-slate-600"}>{label}</dt>
          <div className="h-1.5 rounded-full bg-slate-100">
            {value !== null ? (
              <div className={`h-full rounded-full ${label === "Total" ? "bg-slate-900" : "bg-[#2f7f86]"}`} style={{ width: width(value) }} />
            ) : null}
          </div>
          <dd className={`text-right tabular-nums ${label === "Total" ? "font-bold text-slate-900" : "font-semibold text-slate-700"}`}>
            {times(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Expanded explanation: what moved the score, similar past IPOs, inputs. */
export function IndicatorDetails({ indicator, ipoType }: { indicator: Indicator; ipoType: "MAINBOARD" | "SME" }) {
  const { prediction, applications, market } = indicator;
  const biggest = Math.max(5, ...prediction.reasons.map((reason) => Math.abs(reason.effect)));
  const moodRows: Array<[string, number | null]> =
    ipoType === "MAINBOARD"
      ? [["Nifty 50", market.nifty30d], ["Smallcap 100", market.smallcap30d]]
      : [["SME Emerge", market.smeIndex30d], ["Smallcap 100", market.smallcap30d]];

  return (
    <div className="grid gap-6 text-xs leading-5 text-slate-700 lg:grid-cols-[1fr_1.4fr_0.9fr]">
      <section>
        <h4 className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">What moved the estimate</h4>
        {prediction.reasons.length === 0 ? (
          <p className="text-slate-500">Close to a typical IPO on every factor.</p>
        ) : (
          <ul className="space-y-2">
            {prediction.reasons.map((reason) => (
              <li key={reason.label}>
                <div className="flex justify-between gap-3">
                  <span>{reason.label}</span>
                  <span className={`font-bold tabular-nums ${tone(reason.effect)}`}>{pct(reason.effect)}</span>
                </div>
                <div className="relative mt-1 h-1 rounded-full bg-slate-100">
                  <div
                    className={`absolute inset-y-0 rounded-full ${reason.effect >= 0 ? "left-1/2 bg-emerald-500" : "right-1/2 bg-rose-400"}`}
                    style={{ width: `${(Math.abs(reason.effect) / biggest) * 50}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[11px] text-slate-500">Compared with a typical past IPO of the same type.</p>
      </section>

      <section>
        <h4 className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Most similar past IPOs</h4>
        <table className="w-full">
          <thead className="text-[10px] uppercase tracking-[0.06em] text-slate-400">
            <tr>
              <th className="pb-1 text-left font-semibold">IPO</th>
              <th className="pb-1 text-left font-semibold">Listed</th>
              <th className="pb-1 text-right font-semibold">Subscribed</th>
              <th className="pb-1 text-right font-semibold">Listing</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {prediction.similar.map((item) => (
              <tr key={`${item.symbol}-${item.listingDate}`}>
                <td className="py-1 pr-2 font-medium text-slate-800">{item.company.replace(/\s+limited$/i, "")}</td>
                <td className="py-1 pr-2 text-slate-500">{formatShortDate(item.listingDate)} {item.listingDate.slice(2, 4)}</td>
                <td className="py-1 text-right tabular-nums">{times(item.subscription)}</td>
                <td className={`py-1 text-right font-bold tabular-nums ${tone(item.gain)}`}>{pct(item.gain)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-slate-500">
          The estimate is the middle of the {ipoType === "SME" ? "SME" : "Mainboard"} IPOs most like this one, out of{" "}
          {prediction.trainedOn} listed since 2021.
        </p>
      </section>

      <section className="space-y-3">
        <div>
          <h4 className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Market, last 30 days</h4>
          <ul className="space-y-0.5">
            {moodRows.map(([label, value]) => (
              <li key={label} className="flex justify-between gap-3">
                <span>{label}</span>
                <span className={`font-semibold tabular-nums ${value === null ? "" : tone(value)}`}>{value === null ? "—" : pct(value)}</span>
              </li>
            ))}
          </ul>
        </div>
        {ipoType === "SME" && applications.total !== null ? (
          <p>
            Applications: <strong className="tabular-nums">{applications.total.toLocaleString("en-IN")}</strong>
          </p>
        ) : null}
        {indicator.leadManagers.length > 0 ? (
          <p>
            <span className="text-slate-500">Lead managers:</span> {indicator.leadManagers.join(", ")}
          </p>
        ) : null}
        <p className="text-[11px] text-slate-500">
          NSE data as of {formatDateTime(indicator.fetchedAt)} IST.
          {prediction.missingInputs > 0 ? ` ${prediction.missingInputs} input(s) missing; typical values used.` : ""}
        </p>
      </section>
    </div>
  );
}
