/**
 * Hold-out check: trains on all IPOs except the latest N listed, predicts
 * those N, and prints each prediction next to the real listing.
 *
 *   npx tsx scripts/holdout-latest.ts [N=20]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { listingGain, predict, trainModel, type HistoryRecord } from "../src/services/listing-predictor";

const N = Number(process.argv[2] ?? 20);
const history = (JSON.parse(readFileSync("data/ipo-history.json", "utf8")) as HistoryRecord[])
  .filter((r) => listingGain(r) !== null && r.subscription.total !== null)
  .sort((a, b) => a.listingDate.localeCompare(b.listingDate) || a.symbol.localeCompare(b.symbol));

const latest = history.slice(-N);
const cutoff = latest[0].listingDate;
// Train only on IPOs listed before the first hold-out IPO, so nothing from the test period leaks in.
const train = history.filter((r) => r.listingDate < cutoff);
const models = { MAINBOARD: trainModel("MAINBOARD", train), SME: trainModel("SME", train) };

const pct = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
const rows = latest.map((record) => {
  const model = models[record.type]!;
  const p = predict(model, record);
  const actual = listingGain(record)!;
  return {
    company: record.company.replace(/\s+limited$/i, ""),
    type: record.type,
    listingDate: record.listingDate,
    price: record.price,
    listingOpen: record.listing!.open,
    subscription: record.subscription.total!,
    score: p.score,
    predicted: p.expectedGain,
    low: p.low,
    high: p.high,
    chance: p.chanceOfGain,
    actual,
    error: actual - p.expectedGain,
    inRange: actual >= p.low && actual <= p.high,
    direction: (p.expectedGain > 0) === (actual > 0),
  };
});

console.log(`Trained on ${train.length} IPOs listed before ${cutoff}; testing the latest ${N}.\n`);
console.log("Listed     | Type | IPO                              | Sub     | Score | Predicted (range)          | Actual   | Miss");
for (const r of rows) {
  console.log(
    `${r.listingDate} | ${r.type === "SME" ? "SME " : "MAIN"} | ${r.company.slice(0, 32).padEnd(32)} | ${(r.subscription.toFixed(1) + "x").padStart(7)} | ${String(r.score).padStart(5)} | ${pct(r.predicted).padStart(7)} (${pct(r.low)} to ${pct(r.high)})`.padEnd(110) +
      ` | ${pct(r.actual).padStart(8)} | ${(Math.abs(r.error).toFixed(1) + (r.inRange ? " ✓" : "")).padStart(7)}`,
  );
}
const mae = rows.reduce((s, r) => s + Math.abs(r.error), 0) / rows.length;
console.log(`\nAverage miss: ${mae.toFixed(1)} points | gain/loss called right: ${rows.filter((r) => r.direction).length}/${rows.length} | actual inside range: ${rows.filter((r) => r.inRange).length}/${rows.length}`);
writeFileSync("data/indicator-holdout.json", JSON.stringify({ trainedOn: train.length, cutoff, rows }, null, 2));
