import { pct, scoreBand, tone } from "@/components/indicator/IpoIndicator";
import type { BacktestSummary, HoldoutSummary } from "@/components/indicator/track-record";

const share = (value: number) => `${Math.round(value * 100)}%`;

/** Walk-forward test results, so the score is read with the right level of trust. */
export function IndicatorAccuracy({ summary, holdout, open = false }: { summary: BacktestSummary | null; holdout: HoldoutSummary | null; open?: boolean }) {
  if (!summary) return null;
  const since = new Date(`${summary.testFrom}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

  return (
    <section id="track-record" className="mt-12">
      <div className="mb-5">
        <h2 className="text-xl font-black text-slate-900">Track record</h2>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          Every IPO listed since {since}, scored using only the IPOs that had listed before it, exactly as it would have
          worked live. Higher scores really did list higher.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {summary.types.map((type) => {
          const maxGain = Math.max(...type.bands.map((band) => Math.abs(band.avgGain)), 10);
          return (
            <div key={type.type} className="rounded-2xl bg-white p-5 ring-1 ring-slate-200/80">
              <div className="flex items-baseline justify-between">
                <h3 className="font-bold text-slate-900">{type.type === "SME" ? "SME" : "Mainboard"}</h3>
                <span className="text-xs text-slate-500">{type.tested} IPOs tested</span>
              </div>
              <dl className="mt-4 grid grid-cols-3 gap-2">
                <Stat label="Gain / loss right" value={share(type.directionRight)} />
                <Stat label="Average miss" value={`${type.mae.toFixed(1)} pts`} />
                <Stat label="Inside range" value={share(type.insideRange)} />
              </dl>
              <div className="mt-5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">How each score band actually listed</div>
              <ul className="mt-2 space-y-2">
                {type.bands.map((band) => {
                  const style = scoreBand(band.from);
                  return (
                    <li key={band.from} className="grid grid-cols-[88px_1fr_60px_64px] items-center gap-3 text-xs">
                      <span className="font-semibold text-slate-700">
                        {band.from}–{band.to} <span className={`font-bold ${style.text}`}>{style.label}</span>
                      </span>
                      <div className="relative h-2 rounded-full bg-slate-100">
                        <div
                          className="absolute inset-y-0 rounded-full"
                          style={{
                            background: style.stroke,
                            left: band.avgGain >= 0 ? "20%" : `${20 - (Math.abs(band.avgGain) / maxGain) * 20}%`,
                            width: `${(Math.abs(band.avgGain) / maxGain) * (band.avgGain >= 0 ? 80 : 20)}%`,
                          }}
                        />
                        <div className="absolute -top-0.5 bottom-[-2px] left-[20%] w-px bg-slate-400" />
                      </div>
                      <span className={`text-right font-bold tabular-nums ${tone(band.avgGain)}`}>{pct(band.avgGain)}</span>
                      <span className="text-right tabular-nums text-slate-500">{share(band.inProfit)} profit</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>

      {summary.gmp ? (
        <p className="mt-4 text-xs text-slate-500">
          Against the last GMP on the same {summary.gmp.ipos} recent IPOs: average miss {summary.gmp.maeModel.toFixed(1)} pts
          (score) vs {summary.gmp.maeGmp.toFixed(1)} pts (GMP).
        </p>
      ) : null}

      {holdout ? <HoldoutTable holdout={holdout} open={open} /> : null}

      <p className="mt-4 text-xs leading-5 text-slate-500">
        Built only from official NSE data: subscription by category, applications, issue size and the lead managers&apos;
        record. An estimate from past patterns, not a guarantee or advice; figures exclude charges and assume allotment.
      </p>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-[#f3f7f6] px-3 py-2.5">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-lg font-black tabular-nums text-slate-900">{value}</dd>
    </div>
  );
}

/** The latest listed IPOs, predicted by a model that never saw them, next to their real listing. */
function HoldoutTable({ holdout, open }: { holdout: HoldoutSummary; open: boolean }) {
  const { rows } = holdout;
  const mae = rows.reduce((sum, row) => sum + Math.abs(row.error), 0) / rows.length;
  return (
    <details open={open} className="group mt-4 rounded-2xl bg-white ring-1 ring-slate-200/80">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <div>
          <div className="font-bold text-slate-900">Latest {rows.length} IPOs: score vs real listing</div>
          <div className="mt-0.5 text-xs text-slate-500">
            Never seen by the model · average miss {mae.toFixed(1)} pts · {rows.filter((row) => row.inRange).length}/{rows.length} inside range ·{" "}
            {rows.filter((row) => row.direction).length}/{rows.length} gain/loss right
          </div>
        </div>
        <span aria-hidden="true" className="text-[#174a52] transition group-open:rotate-180">⌄</span>
      </summary>
      <div className="overflow-x-auto border-t border-slate-100 px-5 pb-4">
        <table className="w-full min-w-[640px] text-xs">
          <thead className="text-[10px] uppercase tracking-[0.06em] text-slate-400">
            <tr>
              <th className="py-2 text-left font-semibold">IPO</th>
              <th className="py-2 text-left font-semibold">Listed</th>
              <th className="py-2 text-right font-semibold">Subscribed</th>
              <th className="py-2 text-right font-semibold">Score</th>
              <th className="py-2 text-right font-semibold">Expected</th>
              <th className="py-2 text-right font-semibold">Range</th>
              <th className="py-2 text-right font-semibold">Real listing</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={`${row.company}-${row.listingDate}`}>
                <td className="py-1.5 pr-2 font-medium text-slate-800">
                  {row.company} {row.type === "SME" ? <span className="text-[10px] text-slate-400">SME</span> : null}
                </td>
                <td className="py-1.5 pr-2 text-slate-500">{row.listingDate.slice(5).split("-").reverse().join("/")}</td>
                <td className="py-1.5 text-right tabular-nums">{row.subscription.toFixed(1)}x</td>
                <td className={`py-1.5 text-right font-bold tabular-nums ${scoreBand(row.score).text}`}>{row.score}</td>
                <td className={`py-1.5 text-right font-semibold tabular-nums ${tone(row.predicted)}`}>{pct(row.predicted)}</td>
                <td className="py-1.5 text-right tabular-nums text-slate-500">
                  {pct(row.low, 0)} to {pct(row.high, 0)}
                </td>
                <td className={`py-1.5 text-right font-bold tabular-nums ${tone(row.actual)}`}>
                  {pct(row.actual)}
                  <span className={`ml-1.5 ${row.inRange ? "text-emerald-600" : "text-slate-300"}`}>{row.inRange ? "✓" : "·"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
