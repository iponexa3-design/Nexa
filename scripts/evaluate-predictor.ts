/**
 * Walk-forward back-test of the listing-gain indicator on data/ipo-history.json.
 * For each month from TEST_FROM, the model is trained only on IPOs listed
 * before that month, then scored on the month's IPOs: no look-ahead.
 *
 *   npx tsx scripts/evaluate-predictor.ts [testFrom=2025-01-01] [lambda=8]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { FEATURES, listingGain, predict, trainModel, type HistoryRecord, type IpoKind } from "../src/services/listing-predictor";

// Feature experiments: KEEP_SME=total,weak,hot  /  KEEP_MAINBOARD=...
for (const type of ["MAINBOARD", "SME"] as const) {
  const keep = process.env[`KEEP_${type}`];
  if (keep) FEATURES[type].splice(0, FEATURES[type].length, ...FEATURES[type].filter((f) => keep.split(",").includes(f.key)));
}

const TEST_FROM = process.argv[2] ?? "2025-01-01";
const LAMBDA = Number(process.argv[3] ?? 8);
const WEIGHT = process.argv[4] === undefined ? undefined : Number(process.argv[4]);
const NEIGHBOURS = process.argv[5] === undefined ? undefined : Number(process.argv[5]);
const history = JSON.parse(readFileSync("data/ipo-history.json", "utf8")) as HistoryRecord[];

interface Result {
  symbol: string;
  listingDate: string;
  type: IpoKind;
  actual: number;
  predicted: number;
  low: number;
  high: number;
  chance: number;
  score: number;
  baseMean: number;
  baseBucket: number;
  total: number | null;
}

function bucketOf(total: number | null): number {
  if (total === null) return -1;
  return total < 2 ? 0 : total < 10 ? 1 : total < 50 ? 2 : total < 150 ? 3 : 4;
}

const results: Result[] = [];
const months = [...new Set(history.filter((r) => r.listingDate >= TEST_FROM).map((r) => r.listingDate.slice(0, 7)))].sort();
for (const month of months) {
  const cutoff = `${month}-01`;
  const train = history.filter((r) => r.listingDate < cutoff);
  for (const type of ["MAINBOARD", "SME"] as const) {
    const model = trainModel(type, train, LAMBDA);
    if (!model) continue;
    const trainGains = train.flatMap((r) => (r.type === type && listingGain(r) !== null ? [{ g: listingGain(r)!, b: bucketOf(r.subscription.total) }] : []));
    const mean = trainGains.reduce((s, r) => s + r.g, 0) / trainGains.length;
    const bucketMedian = (b: number) => {
      const values = trainGains.filter((r) => r.b === b).map((r) => r.g).sort((x, y) => x - y);
      return values.length ? values[Math.floor(values.length / 2)] : mean;
    };
    for (const record of history.filter((r) => r.type === type && r.listingDate.startsWith(month))) {
      const actual = listingGain(record);
      if (actual === null || record.subscription.total === null) continue;
      const p = predict(model, record, { regressionWeight: WEIGHT, neighbours: NEIGHBOURS });
      results.push({
        symbol: record.symbol,
        listingDate: record.listingDate,
        type,
        actual,
        predicted: p.expectedGain,
        low: p.low,
        high: p.high,
        chance: p.chanceOfGain,
        score: p.score,
        baseMean: mean,
        baseBucket: bucketMedian(bucketOf(record.subscription.total)),
        total: record.subscription.total,
      });
    }
  }
}

const fmt = (n: number, d = 1) => n.toFixed(d);

// Optional: last GMP before listing (JSON [{symbol, listing_date, price, last_gmp}]) to compare against.
const gmpFile = process.env.GMP_FILE;
const gmpBySymbol = new Map<string, number>(
  gmpFile
    ? (JSON.parse(readFileSync(gmpFile, "utf8")) as Array<{ symbol: string; listing_date: string; price: number; last_gmp: number }>).map((g) => [
        `${g.symbol}|${g.listing_date}`,
        (g.last_gmp / g.price) * 100,
      ])
    : [],
);
function corr(a: number[], b: number[]) {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  const cov = a.reduce((s, v, i) => s + (v - ma) * (b[i] - mb), 0);
  const va = Math.sqrt(a.reduce((s, v) => s + (v - ma) ** 2, 0));
  const vb = Math.sqrt(b.reduce((s, v) => s + (v - mb) ** 2, 0));
  return cov / (va * vb);
}

console.log(`Walk-forward test from ${TEST_FROM}, lambda ${LAMBDA}, regression weight ${WEIGHT ?? "default"}, neighbours ${NEIGHBOURS ?? "default"}`);

/** Saved for the site's "How accurate is the indicator?" section. */
export interface BacktestSummary {
  testFrom: string;
  generatedAt: string;
  types: Array<{
    type: IpoKind;
    tested: number;
    mae: number;
    maeSimple: number;
    directionRight: number;
    alwaysGainRate: number;
    insideRange: number;
    bands: Array<{ from: number; to: number; ipos: number; avgGain: number; inProfit: number }>;
  }>;
  gmp: { ipos: number; maeModel: number; maeGmp: number; directionModel: number; directionGmp: number } | null;
}
const summary: BacktestSummary = { testFrom: TEST_FROM, generatedAt: new Date().toISOString(), types: [], gmp: null };

for (const type of ["MAINBOARD", "SME"] as const) {
  const rows = results.filter((r) => r.type === type);
  if (rows.length === 0) continue;
  const bands: BacktestSummary["types"][number]["bands"] = [];
  const mae = (key: "predicted" | "baseMean" | "baseBucket") => rows.reduce((s, r) => s + Math.abs(r.actual - r[key]), 0) / rows.length;
  const direction = rows.filter((r) => (r.predicted > 0) === (r.actual > 0)).length / rows.length;
  const coverage = rows.filter((r) => r.actual >= r.low && r.actual <= r.high).length / rows.length;
  const brier = rows.reduce((s, r) => s + (r.chance - (r.actual > 0 ? 1 : 0)) ** 2, 0) / rows.length;
  const baseRate = rows.filter((r) => r.actual > 0).length / rows.length;
  console.log(`\n${type}: ${rows.length} IPOs tested`);
  console.log(`  Avg error (MAE): model ${fmt(mae("predicted"))}% | subscription-bucket ${fmt(mae("baseBucket"))}% | plain average ${fmt(mae("baseMean"))}%`);
  console.log(`  Correlation with actual: model ${fmt(corr(rows.map((r) => r.predicted), rows.map((r) => r.actual)), 2)} | bucket ${fmt(corr(rows.map((r) => r.baseBucket), rows.map((r) => r.actual)), 2)}`);
  console.log(`  Gain/loss direction right: ${fmt(direction * 100, 0)}% (always-gain would be ${fmt(baseRate * 100, 0)}%)`);
  console.log(`  Actual inside predicted range: ${fmt(coverage * 100, 0)}%   Brier (chance of gain): ${fmt(brier, 3)} vs ${fmt(baseRate * (1 - baseRate), 3)} base`);
  console.log("  By score band:   band | IPOs | avg actual | % listed in profit");
  for (const [lo, hi] of [[0, 20], [20, 40], [40, 60], [60, 80], [80, 101]]) {
    const band = rows.filter((r) => r.score >= lo && r.score < hi);
    if (band.length === 0) continue;
    bands.push({ from: lo, to: Math.min(hi, 100), ipos: band.length, avgGain: band.reduce((s, r) => s + r.actual, 0) / band.length, inProfit: band.filter((r) => r.actual > 0).length / band.length });
    console.log(`    ${String(lo).padStart(3)}-${String(Math.min(hi, 100)).padEnd(3)} | ${String(band.length).padStart(4)} | ${fmt(band.reduce((s, r) => s + r.actual, 0) / band.length).padStart(7)}% | ${fmt((band.filter((r) => r.actual > 0).length / band.length) * 100, 0)}%`);
  }
  summary.types.push({ type, tested: rows.length, mae: mae("predicted"), maeSimple: mae("baseBucket"), directionRight: direction, alwaysGainRate: baseRate, insideRange: coverage, bands });
}

if (gmpBySymbol.size > 0) {
  const matched = results.flatMap((r) => {
    const gmp = gmpBySymbol.get(`${r.symbol}|${r.listingDate}`);
    return gmp === undefined ? [] : [{ ...r, gmp }];
  });
  console.log(`\nModel vs GMP on the same ${matched.length} IPOs (GMP = last quote before listing):`);
  if (matched.length > 0) {
    const maeOf = (pick: (r: (typeof matched)[number]) => number) => matched.reduce((s, r) => s + Math.abs(r.actual - pick(r)), 0) / matched.length;
    const dirOf = (pick: (r: (typeof matched)[number]) => number) => matched.filter((r) => (pick(r) > 0) === (r.actual > 0)).length / matched.length;
    console.log(`  Avg error: model ${fmt(maeOf((r) => r.predicted))}% | GMP ${fmt(maeOf((r) => r.gmp))}%`);
    console.log(`  Direction right: model ${fmt(dirOf((r) => r.predicted) * 100, 0)}% | GMP ${fmt(dirOf((r) => r.gmp) * 100, 0)}%`);
    console.log(`  Correlation: model ${fmt(corr(matched.map((r) => r.predicted), matched.map((r) => r.actual)), 2)} | GMP ${fmt(corr(matched.map((r) => r.gmp), matched.map((r) => r.actual)), 2)}`);
    summary.gmp = { ipos: matched.length, maeModel: maeOf((r) => r.predicted), maeGmp: maeOf((r) => r.gmp), directionModel: dirOf((r) => r.predicted), directionGmp: dirOf((r) => r.gmp) };
  }
}

if (process.env.SAVE_SUMMARY) {
  writeFileSync("data/indicator-backtest.json", JSON.stringify(summary, null, 2));
  console.log("Saved data/indicator-backtest.json");
}
