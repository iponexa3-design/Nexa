import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { prisma } from "@/db/prisma";
import { getHistory, getModels, predictFromLive, readLive } from "@/services/ipo-indicator-service";
import type { HistoryRecord, IpoKind, Prediction } from "@/services/listing-predictor";
import { callFor, type Call } from "@/services/score-calls";

/**
 * Every score the site showed, saved as it was shown, then checked against
 * the real listing. Kept on the server (.data survives deploys).
 */
const LOG_FILE = process.env.PREDICTION_LOG_FILE || ".data/prediction-log.json";


export interface Snapshot {
  /** When NSE data behind this score was fetched. */
  at: string;
  score: number;
  expectedGain: number;
  low: number;
  high: number;
  chanceOfGain: number;
  call: Call;
  total: number | null;
  qib: number | null;
}

export interface LoggedIpo {
  symbol: string;
  slug: string;
  company: string;
  type: IpoKind;
  price: number;
  closeDate: string | null;
  listingDate: string | null;
  /** Last score of each bidding day (IST date → snapshot). */
  daily: Record<string, Snapshot>;
  /** Last score between 3 pm and the 5 pm close on the last day: the call to act on. */
  decision: Snapshot | null;
  /** Last score after bidding closed, before listing (final subscription). */
  final: Snapshot | null;
  /** Real listing, once listed. */
  actual: { open: number; gain: number; settledAt: string } | null;
}

export type PredictionLog = Record<string, LoggedIpo>;

export function readPredictionLog(): PredictionLog {
  try {
    return JSON.parse(readFileSync(LOG_FILE, "utf8")) as PredictionLog;
  } catch {
    return {};
  }
}

function writePredictionLog(log: PredictionLog): void {
  mkdirSync(dirname(LOG_FILE), { recursive: true });
  writeFileSync(LOG_FILE, JSON.stringify(log, null, 1));
}

function ist(value: string | Date): { day: string; time: string } {
  const date = new Date(value);
  return {
    day: date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
    time: date.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  };
}

export function snapshotOf(prediction: Prediction, at: string, total: number | null, qib: number | null): Snapshot {
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    at,
    score: prediction.score,
    expectedGain: round(prediction.expectedGain),
    low: round(prediction.low),
    high: round(prediction.high),
    chanceOfGain: Math.round(prediction.chanceOfGain * 100) / 100,
    call: callFor(prediction.score),
    total,
    qib,
  };
}

/**
 * Files a snapshot under the right phase, from the time its data was fetched:
 * a bidding day, the 3–5 pm decision window on the last day, or after close.
 * Nothing is recorded once the IPO has listed. Pure, for tests.
 */
export function fileSnapshot(entry: LoggedIpo, snapshot: Snapshot): LoggedIpo {
  if (entry.actual) return entry;
  const at = ist(snapshot.at);
  if (entry.listingDate && at.day >= ist(entry.listingDate).day) return entry;
  const closeDay = entry.closeDate ? ist(entry.closeDate).day : null;
  const afterClose = closeDay !== null && (at.day > closeDay || (at.day === closeDay && at.time >= "17:00"));
  if (afterClose) return { ...entry, final: snapshot };
  const next = { ...entry, daily: { ...entry.daily, [at.day]: snapshot } };
  if (closeDay !== null && at.day === closeDay && at.time >= "15:00") next.decision = snapshot;
  return next;
}

/** Fills in the real listing for logged IPOs that have listed. Pure, for tests. */
export function settle(log: PredictionLog, history: HistoryRecord[], now: Date): PredictionLog {
  const bySymbol = new Map(history.filter((record) => record.listing && record.listing.open > 0).map((record) => [record.symbol.toUpperCase(), record]));
  const next: PredictionLog = { ...log };
  for (const [symbol, entry] of Object.entries(log)) {
    if (entry.actual) continue;
    const record = bySymbol.get(symbol);
    if (!record || !record.listing) continue;
    // Same symbol, earlier issue: not this IPO's listing.
    if (entry.closeDate && record.listingDate < ist(entry.closeDate).day) continue;
    const price = record.price > 0 ? record.price : entry.price;
    next[symbol] = {
      ...entry,
      listingDate: entry.listingDate ?? record.listingDate,
      actual: {
        open: record.listing.open,
        gain: Math.round(((record.listing.open - price) / price) * 1000) / 10,
        settledAt: now.toISOString(),
      },
    };
  }
  return next;
}

/**
 * Saves the current score of every IPO with live NSE data and settles any
 * that have listed. Called after each live refresh.
 */
export async function recordPredictions(now: Date = new Date()): Promise<{ recorded: number; settled: number }> {
  const live = readLive();
  const { models } = getModels();
  const symbols = Object.keys(live);
  const ipos = symbols.length
    ? await prisma.ipo.findMany({
        where: { symbol: { in: symbols } },
        select: { symbol: true, slug: true, companyName: true, ipoType: true, closeDate: true, listingDate: true, issuePrice: true, priceBandHigh: true, lotSize: true },
      })
    : [];
  let log = readPredictionLog();
  let recorded = 0;
  const listedOn = new Map(getHistory().filter((record) => record.listing).map((record) => [record.symbol.toUpperCase(), record.listingDate]));
  for (const ipo of ipos) {
    const symbol = ipo.symbol!.trim().toUpperCase();
    const entry = live[symbol];
    const model = models[ipo.ipoType];
    const price = Number(ipo.issuePrice ?? ipo.priceBandHigh ?? 0);
    if (!entry || !model || !(price > 0)) continue;
    // Never record a score once the IPO has listed: the result would already be known.
    const listed = listedOn.get(symbol);
    const closeDay = ipo.closeDate ? ist(ipo.closeDate).day : null;
    if (listed && (closeDay === null || listed >= closeDay) && ist(entry.fetchedAt).day >= listed) continue;
    const prediction = predictFromLive(model, entry, price, ipo.lotSize);
    const snapshot = snapshotOf(prediction, entry.fetchedAt, entry.detail.subscription.total, entry.detail.subscription.qib);
    const existing: LoggedIpo = log[symbol] ?? {
      symbol,
      slug: ipo.slug,
      company: ipo.companyName,
      type: ipo.ipoType,
      price,
      closeDate: null,
      listingDate: null,
      daily: {},
      decision: null,
      final: null,
      actual: null,
    };
    const current: LoggedIpo = {
      ...existing,
      price,
      closeDate: ipo.closeDate?.toISOString() ?? existing.closeDate,
      listingDate: ipo.listingDate?.toISOString() ?? existing.listingDate,
    };
    const filed = fileSnapshot(current, snapshot);
    if (!log[symbol] && Object.keys(filed.daily).length === 0 && !filed.final) continue;
    if (JSON.stringify(filed) !== JSON.stringify(log[symbol])) recorded++;
    log = { ...log, [symbol]: filed };
  }
  const before = Object.values(log).filter((entry) => entry.actual).length;
  log = settle(log, getHistory(), now);
  const settled = Object.values(log).filter((entry) => entry.actual).length - before;
  writePredictionLog(log);
  return { recorded, settled };
}

export interface ScorecardSummary {
  calls: number;
  settled: number;
  right: number;
  meanMiss: number | null;
  byCall: Record<Call, { settled: number; right: number; avgGain: number | null }>;
}

/** The call that counts: the 3 pm decision, else the final score after close. */
export const callOf = (entry: LoggedIpo): Snapshot | null => entry.decision ?? entry.final;

/** A gain call (apply / consider) is right when the IPO listed above issue price; avoid is right otherwise. */
export const isRight = (call: Call, gain: number) => (call === "avoid" ? gain <= 0 : gain > 0);

export function summarize(log: PredictionLog): ScorecardSummary {
  const entries = Object.values(log).filter((entry) => callOf(entry));
  const settled = entries.filter((entry) => entry.actual);
  const byCall = Object.fromEntries(
    (["apply", "consider", "avoid"] as const).map((call) => {
      const rows = settled.filter((entry) => callOf(entry)!.call === call);
      return [
        call,
        {
          settled: rows.length,
          right: rows.filter((entry) => isRight(call, entry.actual!.gain)).length,
          avgGain: rows.length ? rows.reduce((sum, entry) => sum + entry.actual!.gain, 0) / rows.length : null,
        },
      ];
    }),
  ) as ScorecardSummary["byCall"];
  return {
    calls: entries.length,
    settled: settled.length,
    right: settled.filter((entry) => isRight(callOf(entry)!.call, entry.actual!.gain)).length,
    meanMiss: settled.length ? settled.reduce((sum, entry) => sum + Math.abs(entry.actual!.gain - callOf(entry)!.expectedGain), 0) / settled.length : null,
    byCall,
  };
}
