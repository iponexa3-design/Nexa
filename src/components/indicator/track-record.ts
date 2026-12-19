import { existsSync, readFileSync } from "node:fs";

/** Walk-forward back-test summary written by scripts/evaluate-predictor.ts. */
export interface BacktestSummary {
  testFrom: string;
  types: Array<{
    type: "MAINBOARD" | "SME";
    tested: number;
    mae: number;
    maeSimple: number;
    directionRight: number;
    alwaysGainRate: number;
    insideRange: number;
    bands: ScoreBandRecord[];
  }>;
  gmp: { ipos: number; maeModel: number; maeGmp: number; directionModel: number; directionGmp: number } | null;
}

export interface ScoreBandRecord {
  from: number;
  to: number;
  ipos: number;
  avgGain: number;
  inProfit: number;
}

/** Latest-N holdout written by scripts/holdout-latest.ts. */
export interface HoldoutSummary {
  trainedOn: number;
  cutoff: string;
  rows: Array<{
    company: string;
    type: "MAINBOARD" | "SME";
    listingDate: string;
    subscription: number;
    score: number;
    predicted: number;
    low: number;
    high: number;
    actual: number;
    error: number;
    inRange: boolean;
    direction: boolean;
  }>;
}

function readJson<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export function readBacktest(): BacktestSummary | null {
  return readJson<BacktestSummary>("data/indicator-backtest.json");
}

export function readHoldout(): HoldoutSummary | null {
  return readJson<HoldoutSummary>("data/indicator-holdout.json");
}

/** How past IPOs of this type with a similar score actually listed. */
export function bandFor(summary: BacktestSummary | null, type: "MAINBOARD" | "SME", score: number): ScoreBandRecord | null {
  const bands = summary?.types.find((item) => item.type === type)?.bands ?? [];
  return bands.find((band) => score >= band.from && (score < band.to || band.to === 100)) ?? null;
}
