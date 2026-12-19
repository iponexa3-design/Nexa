/**
 * Listing-gain indicator built only from official, free data: subscription
 * by category, issue details, lead managers and market mood. Trained on past
 * NSE IPOs (data/ipo-history.json, built by scripts/collect-ipo-history.ts).
 *
 * Two parts, fitted separately for Mainboard and SME issues:
 *  - ridge regression on standardised features: the point estimate and the
 *    reasons ("QIB demand very high: +12%");
 *  - nearest past IPOs (same features): the likely range, the chance of a
 *    gain, and examples to compare with.
 *
 * Every helper is pure so it can be back-tested walk-forward (train only on
 * IPOs listed before the one being predicted).
 */

export type IpoKind = "MAINBOARD" | "SME";

/** One IPO's inputs, as known when bidding closes. */
export interface PredictorInput {
  type: IpoKind;
  price: number;
  issueType: "FRESH" | "OFS" | "MIXED" | null;
  netOfferCr: number | null;
  subscription: {
    qib: number | null;
    nii: number | null;
    niiBig: number | null;
    niiSmall: number | null;
    retail: number | null;
    employee: number | null;
    total: number | null;
    qibFiiShare: number | null;
    qibMfShare: number | null;
  };
  bidMix: { qib: number | null; nii: number | null; individual: number | null };
  applications: { total: number | null; individual: number | null };
  lotSize: number | null;
  leadManagers: string[];
  market: { nifty30d: number | null; smallcap30d: number | null; smeIndex30d: number | null };
}

/** A past IPO with its outcome. */
export interface HistoryRecord extends PredictorInput {
  symbol: string;
  company: string;
  closeDate: string;
  listingDate: string;
  /** Lower end of the price band, to catch rows whose issue price is wrong. */
  priceBandLow?: number | null;
  listing: { open: number; high: number; low: number; close: number } | null;
}

export interface Feature {
  key: string;
  /** Plain-language name for the reasons list. */
  label: string;
  /** Reasons with the same group are shown as one line (e.g. all subscription multiples). */
  group?: string;
  value: (ipo: PredictorInput, ctx: FeatureContext) => number | null;
}

/** Lead-manager track record, computed from training IPOs only. */
export interface FeatureContext {
  leadManagerAverage: (names: string[]) => number | null;
}

const log1p = (value: number | null | undefined) =>
  value === null || value === undefined || !Number.isFinite(value) || value < 0 ? null : Math.log1p(value);

const LOG_5 = Math.log1p(5);
const LOG_50 = Math.log1p(50);
const LOG_200 = Math.log1p(200);

/** Part of log demand beyond a knee: above it (side 1) or below it (side -1); 0 on the other side. */
function hinge(knee: number, times: number | null | undefined, side: 1 | -1): number | null {
  const value = log1p(times);
  return value === null ? null : Math.max(0, side * (value - knee));
}

/** Listing gain in %, from the listing-day open. Clipped so a few extreme SME listings don't dominate. */
export function listingGain(record: HistoryRecord): number | null {
  if (!record.listing || !(record.price > 0) || !(record.listing.open > 0)) return null;
  if (!isPlausibleListing(record)) return null;
  const gain = ((record.listing.open - record.price) / record.price) * 100;
  return Math.max(-60, Math.min(150, gain));
}

/**
 * Rejects rows the source got wrong: a listing before bidding closed or
 * long after it (FPOs, re-listings), or an issue price far below the band.
 */
export function isPlausibleListing(record: Pick<HistoryRecord, "closeDate" | "listingDate" | "price" | "priceBandLow">): boolean {
  const days = (Date.parse(record.listingDate) - Date.parse(record.closeDate)) / 86_400_000;
  if (!(days >= 0 && days <= 45)) return false;
  if (record.priceBandLow && record.price < record.priceBandLow * 0.8) return false;
  return true;
}

/**
 * Chosen by walk-forward tests on 2025–2026 listings (scripts/evaluate-predictor.ts
 * with KEEP_MAINBOARD / KEEP_SME). Market mood (Nifty / Smallcap / SME index over
 * 30 days), FII share, OFS-only and bid mix did not improve predictions, so they
 * are shown as context only. For SME, lead managers' record made it worse.
 */
const DEMAND = "Subscription demand";

export const FEATURES: Record<IpoKind, Feature[]> = {
  MAINBOARD: [
    { key: "demand", group: DEMAND, label: "Overall demand", value: (i) => log1p(i.subscription.total) },
    // Listings flatten near the issue price below ~5x and climb steeply above ~50x.
    { key: "weak", group: DEMAND, label: "Weak overall demand", value: (i) => hinge(LOG_5, i.subscription.total, -1) },
    { key: "hot", group: DEMAND, label: "Very strong demand", value: (i) => hinge(LOG_50, i.subscription.total, 1) },
    { key: "qib", group: DEMAND, label: "QIB demand", value: (i) => log1p(i.subscription.qib) },
    { key: "niiBig", group: DEMAND, label: "Big HNI (bNII) demand", value: (i) => log1p(i.subscription.niiBig ?? i.subscription.nii) },
    { key: "niiSmall", group: DEMAND, label: "Small HNI (sNII) demand", value: (i) => log1p(i.subscription.niiSmall ?? i.subscription.nii) },
    { key: "retail", group: DEMAND, label: "Retail demand", value: (i) => log1p(i.subscription.retail) },
    { key: "size", label: "Issue size", value: (i) => (i.netOfferCr && i.netOfferCr > 0 ? Math.log(i.netOfferCr) : null) },
    { key: "lm", label: "Lead managers' track record", value: (i, ctx) => ctx.leadManagerAverage(i.leadManagers) },
  ],
  SME: [
    { key: "total", group: DEMAND, label: "Overall demand", value: (i) => log1p(i.subscription.total) },
    { key: "weak", group: DEMAND, label: "Weak overall demand", value: (i) => hinge(LOG_5, i.subscription.total, -1) },
    { key: "hot", group: DEMAND, label: "Very strong demand", value: (i) => hinge(LOG_50, i.subscription.total, 1) },
    { key: "blaze", group: DEMAND, label: "Extreme demand (200x+)", value: (i) => hinge(LOG_200, i.subscription.total, 1) },
    { key: "indApps", label: "Individual applications", value: (i) => log1p(i.applications.individual) },
    { key: "size", label: "Issue size", value: (i) => (i.netOfferCr && i.netOfferCr > 0 ? Math.log(i.netOfferCr) : null) },
  ],
};

/** Normalised lead-manager key: "ICICI Securities Limited" → "icici securities". */
export function leadManagerKey(name: string): string {
  return name.toLowerCase().replace(/\b(private|pvt|limited|ltd|company|co)\b/g, " ").replace(/[^a-z0-9&]+/g, " ").trim();
}

/**
 * Average listing gain of each lead manager's past IPOs, shrunk towards the
 * overall average so a manager with one or two issues isn't over-trusted.
 */
export function buildLeadManagerContext(training: Array<{ leadManagers: string[]; gain: number }>, shrink = 5): FeatureContext {
  const overall = training.length > 0 ? training.reduce((sum, row) => sum + row.gain, 0) / training.length : 0;
  const stats = new Map<string, { sum: number; count: number }>();
  for (const row of training) {
    for (const name of new Set(row.leadManagers.map(leadManagerKey))) {
      const entry = stats.get(name) ?? { sum: 0, count: 0 };
      entry.sum += row.gain;
      entry.count += 1;
      stats.set(name, entry);
    }
  }
  return {
    leadManagerAverage: (names) => {
      const known = [...new Set(names.map(leadManagerKey))].flatMap((name) => {
        const entry = stats.get(name);
        return entry ? [(entry.sum + overall * shrink) / (entry.count + shrink)] : [];
      });
      return known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : null;
    },
  };
}

export interface TrainedModel {
  type: IpoKind;
  features: Feature[];
  means: number[];
  scales: number[];
  weights: number[];
  intercept: number;
  context: FeatureContext;
  /** Standardised feature vectors and outcomes of the training IPOs (for neighbours). */
  rows: Array<{ record: HistoryRecord; x: number[]; gain: number }>;
  /** Out-of-sample residual spread, for the range when neighbours disagree. */
  residualStd: number;
}

function rawVector(ipo: PredictorInput, features: Feature[], ctx: FeatureContext): Array<number | null> {
  return features.map((feature) => {
    const value = feature.value(ipo, ctx);
    return value === null || !Number.isFinite(value) ? null : value;
  });
}

/** Solves (A) w = b by Gaussian elimination with partial pivoting. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    const p = m[col][col] || 1e-12;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = m[row][col] / p;
      for (let k = col; k <= n; k++) m[row][k] -= factor * m[col][k];
    }
  }
  return m.map((row, i) => row[n] / (row[i] || 1e-12));
}

/** Fits the indicator for one IPO type from past IPOs with known outcomes. */
export function trainModel(type: IpoKind, history: HistoryRecord[], lambda = 8): TrainedModel | null {
  const labelled = history.flatMap((record) => {
    const gain = listingGain(record);
    return record.type === type && gain !== null && record.subscription.total !== null ? [{ record, gain }] : [];
  });
  if (labelled.length < 30) return null;

  const context = buildLeadManagerContext(labelled.map(({ record, gain }) => ({ leadManagers: record.leadManagers, gain })));
  const features = FEATURES[type];
  const raw = labelled.map(({ record }) => rawVector(record, features, context));

  // Standardise with training means; missing values become the mean (0 after scaling).
  const means = features.map((_, j) => {
    const values = raw.flatMap((row) => (row[j] === null ? [] : [row[j] as number]));
    return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  });
  const scales = features.map((_, j) => {
    const values = raw.flatMap((row) => (row[j] === null ? [] : [row[j] as number]));
    const variance = values.reduce((sum, v) => sum + (v - means[j]) ** 2, 0) / Math.max(1, values.length - 1);
    return Math.sqrt(variance) || 1;
  });
  const standardise = (row: Array<number | null>) => row.map((v, j) => (v === null ? 0 : (v - means[j]) / scales[j]));
  const x = raw.map(standardise);
  // Fit on gains limited to the 5th–95th percentile, so a handful of extreme
  // listings don't pull every coefficient (and the neighbour weights) off.
  const sortedGains = labelled.map(({ gain }) => gain).sort((a, b) => a - b);
  const floor = quantile(sortedGains, 0.05);
  const ceiling = quantile(sortedGains, 0.95);
  const y = labelled.map(({ gain }) => Math.min(ceiling, Math.max(floor, gain)));
  const intercept = y.reduce((a, b) => a + b, 0) / y.length;

  const k = features.length;
  const xtx = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => x.reduce((s, row) => s + row[i] * row[j], 0) + (i === j ? lambda : 0)));
  const xty = Array.from({ length: k }, (_, i) => x.reduce((s, row, r) => s + row[i] * (y[r] - intercept), 0));
  const weights = solve(xtx, xty);

  const fitted = x.map((row) => intercept + row.reduce((s, v, j) => s + v * weights[j], 0));
  const residualStd = Math.sqrt(fitted.reduce((s, f, i) => s + (y[i] - f) ** 2, 0) / Math.max(1, y.length - k - 1));

  return {
    type,
    features,
    means,
    scales,
    weights,
    intercept,
    context,
    rows: labelled.map(({ record, gain }, i) => ({ record, x: x[i], gain })),
    residualStd,
  };
}

export interface Prediction {
  /** Expected listing gain, % over issue price. */
  expectedGain: number;
  /** Likely range (roughly the middle half of outcomes for similar IPOs). */
  low: number;
  high: number;
  /** Chance of listing above the issue price, 0–1. */
  chanceOfGain: number;
  /** 0–100 relative to past IPOs of the same type (50 = typical). */
  score: number;
  /** Strongest reasons, signed in % listing gain. */
  reasons: Array<{ label: string; effect: number }>;
  similar: Array<{ company: string; symbol: string; listingDate: string; subscription: number | null; gain: number }>;
  /** How many inputs were missing (filled with typical values). */
  missingInputs: number;
  trainedOn: number;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export interface PredictOptions {
  /** Weight of the regression in the estimate; the rest is the neighbours' median. */
  regressionWeight?: number;
  neighbours?: number;
}

/**
 * The neighbours' median alone was the most accurate in walk-forward tests
 * (Mainboard 11.6 vs 13.5 points average miss for the regression alone); the
 * regression still decides which features matter for "similar" and explains it.
 */
export const DEFAULT_PREDICT_OPTIONS: Required<PredictOptions> = { regressionWeight: 0, neighbours: 20 };

export function predict(model: TrainedModel, ipo: PredictorInput, options: PredictOptions = {}): Prediction {
  const regressionWeight = options.regressionWeight ?? DEFAULT_PREDICT_OPTIONS.regressionWeight;
  const neighbours = options.neighbours ?? DEFAULT_PREDICT_OPTIONS.neighbours;
  const raw = rawVector(ipo, model.features, model.context);
  const x = raw.map((v, j) => (v === null ? 0 : (v - model.means[j]) / model.scales[j]));
  const contributions = x.map((v, j) => v * model.weights[j]);
  const expectedGain = model.intercept + contributions.reduce((a, b) => a + b, 0);

  // Neighbours: distance weighted by how much each feature matters in the model.
  const importance = model.weights.map((w) => Math.abs(w) + 1e-6);
  const near = model.rows
    .map((row) => ({ row, distance: Math.sqrt(row.x.reduce((s, v, j) => s + importance[j] * (v - x[j]) ** 2, 0)) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, neighbours);
  const gains = near.map(({ row }) => row.gain).sort((a, b) => a - b);

  // Range: neighbours' middle half, re-centred on the model estimate.
  const neighbourMedian = quantile(gains, 0.5);
  const centre = regressionWeight * expectedGain + (1 - regressionWeight) * neighbourMedian;
  const low = centre - Math.max(neighbourMedian - quantile(gains, 0.25), model.residualStd * 0.3);
  const high = centre + Math.max(quantile(gains, 0.75) - neighbourMedian, model.residualStd * 0.3);
  const positive = near.filter(({ row }) => row.gain > 0).length;
  const chanceOfGain = (positive + 1) / (near.length + 2);

  // Score: where the estimate falls among the real listing gains of past IPOs of this type.
  const below = model.rows.filter((row) => row.gain < centre).length;
  const ties = model.rows.filter((row) => row.gain === centre).length;
  const score = Math.round(((below + ties / 2) / Math.max(1, model.rows.length)) * 100);

  // One line per group, so the related subscription multiples read as a single reason.
  const grouped = new Map<string, number>();
  model.features.forEach((feature, j) => {
    if (raw[j] === null) return;
    const label = feature.group ?? feature.label;
    grouped.set(label, (grouped.get(label) ?? 0) + contributions[j]);
  });
  const reasons = [...grouped]
    .map(([label, effect]) => ({ label, effect }))
    .filter((reason) => Math.abs(reason.effect) >= 0.5)
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))
    .slice(0, 5);

  return {
    expectedGain: centre,
    low,
    high,
    chanceOfGain,
    score,
    reasons,
    similar: near.slice(0, 5).map(({ row }) => ({
      company: row.record.company,
      symbol: row.record.symbol,
      listingDate: row.record.listingDate,
      subscription: row.record.subscription.total,
      gain: row.gain,
    })),
    missingInputs: raw.filter((v) => v === null).length,
    trainedOn: model.rows.length,
  };
}
