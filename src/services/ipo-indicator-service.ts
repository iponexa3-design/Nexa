import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { prisma } from "@/db/prisma";
import type { GmpTrackerRow } from "@/services/gmp-tracker";
import { collectIpoHistory, fetchIpoDetail, marketMood, type IpoDetailFields } from "@/services/ipo-history-collector";
import { predict, trainModel, type HistoryRecord, type IpoKind, type Prediction, type PredictorInput, type TrainedModel } from "@/services/listing-predictor";
import { logger } from "@/utils/logger";

/** History shipped with the code, and the copy the server keeps extending. */
const SEED_HISTORY = "data/ipo-history.json";
const LIVE_HISTORY = process.env.IPO_HISTORY_FILE || ".data/ipo-history.json";
const LIVE_FILE = process.env.IPO_LIVE_FILE || ".data/ipo-live.json";
const HISTORY_FROM_YEAR = 2021;

// ---------- history and models ----------

let modelCache: { key: string; models: Partial<Record<IpoKind, TrainedModel>>; size: number; history: HistoryRecord[] } | null = null;

function newestHistoryFile(): string | null {
  const files = [LIVE_HISTORY, SEED_HISTORY].filter((file) => existsSync(file));
  if (files.length === 0) return null;
  return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

/** Models trained on the newest history file; retrained only when the file changes. */
export function getModels(): { models: Partial<Record<IpoKind, TrainedModel>>; size: number; history: HistoryRecord[] } {
  const file = newestHistoryFile();
  if (!file) return { models: {}, size: 0, history: [] };
  const key = `${file}:${statSync(file).mtimeMs}`;
  if (modelCache?.key === key) return modelCache;
  const history = JSON.parse(readFileSync(file, "utf8")) as HistoryRecord[];
  const models: Partial<Record<IpoKind, TrainedModel>> = {};
  for (const type of ["MAINBOARD", "SME"] as const) {
    const model = trainModel(type, history);
    if (model) models[type] = model;
  }
  modelCache = { key, models, size: history.length, history };
  return modelCache;
}

/** Past IPOs with their listing, from the newest history file. */
export function getHistory(): HistoryRecord[] {
  return getModels().history;
}

/** Adds newly listed IPOs to the server's history copy (free NSE data; new IPOs only). */
export async function updateIpoHistory(): Promise<number> {
  const rows = await collectIpoHistory({
    fromYear: HISTORY_FROM_YEAR,
    out: LIVE_HISTORY,
    seed: SEED_HISTORY,
    log: () => {},
  });
  return rows.length;
}

// ---------- live data for open IPOs ----------

export interface LiveEntry {
  symbol: string;
  type: IpoKind;
  fetchedAt: string;
  detail: IpoDetailFields;
  market: PredictorInput["market"];
}

export function readLive(): Record<string, LiveEntry> {
  try {
    return JSON.parse(readFileSync(LIVE_FILE, "utf8")) as Record<string, LiveEntry>;
  } catch {
    return {};
  }
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * Fetches NSE subscription and market mood for IPOs whose bidding has
 * started and which have not listed yet. Free data; a failure for one IPO
 * keeps its previous figures.
 */
export async function refreshLiveIndicators(now: Date = new Date()): Promise<{ targets: number; updated: number }> {
  const ipos = await prisma.ipo.findMany({
    where: {
      symbol: { not: null },
      openDate: { lte: now },
      OR: [{ listingDate: null }, { listingDate: { gt: new Date(now.getTime() - 86_400_000) } }],
    },
    select: { symbol: true, ipoType: true, closeDate: true },
  });
  const live = readLive();
  let updated = 0;
  for (const ipo of ipos) {
    const symbol = ipo.symbol!.trim().toUpperCase();
    try {
      const detail = await fetchIpoDetail(symbol, ipo.ipoType);
      if (!detail || detail.subscription.total === null) continue;
      const until = ipo.closeDate && ipo.closeDate.getTime() < now.getTime() ? ipo.closeDate.toISOString().slice(0, 10) : todayIso();
      live[symbol] = { symbol, type: ipo.ipoType, fetchedAt: now.toISOString(), detail, market: await marketMood(until) };
      updated++;
    } catch (error) {
      logger.warn("Live indicator fetch failed", { symbol, error: error instanceof Error ? error.message : String(error) });
    }
  }
  // Forget IPOs no longer tracked.
  const keep = new Set(ipos.map((ipo) => ipo.symbol!.trim().toUpperCase()));
  for (const symbol of Object.keys(live)) if (!keep.has(symbol)) delete live[symbol];
  mkdirSync(dirname(LIVE_FILE), { recursive: true });
  writeFileSync(LIVE_FILE, JSON.stringify(live));
  return { targets: ipos.length, updated };
}

// ---------- indicator for a page row ----------

export interface Indicator {
  prediction: Prediction;
  /** True while bidding is still open: figures usually rise a lot on the last day. */
  biddingOpen: boolean;
  fetchedAt: string;
  subscription: IpoDetailFields["subscription"];
  applications: IpoDetailFields["applications"];
  leadManagers: string[];
  market: PredictorInput["market"];
}

/** Bidding closes at 5 pm IST on the close date; until then subscription keeps rising. */
function biddingStillOpen(row: GmpTrackerRow): boolean {
  if (row.category !== "open") return false;
  if (!row.closeDate) return true;
  const closeDay = new Date(row.closeDate).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  return Date.now() < Date.parse(`${closeDay}T17:00:00+05:30`);
}

/** Indicators for the given rows, keyed by slug (rows without live NSE data are left out). */
export function getIndicators(rows: GmpTrackerRow[]): Record<string, Indicator> {
  const { models } = getModels();
  const live = readLive();
  const result: Record<string, Indicator> = {};
  for (const row of rows) {
    const entry = row.symbol ? live[row.symbol.trim().toUpperCase()] : undefined;
    const model = models[row.ipoType];
    const price = row.basisPrice;
    if (!entry || !model || !price) continue;
    const { detail } = entry;
    result[row.slug] = {
      prediction: predictFromLive(model, entry, price, row.lotSize),
      biddingOpen: biddingStillOpen(row),
      fetchedAt: entry.fetchedAt,
      subscription: detail.subscription,
      applications: detail.applications,
      leadManagers: detail.leadManagers,
      market: entry.market,
    };
  }
  return result;
}

/** The prediction for one IPO from its live NSE data. */
export function predictFromLive(model: TrainedModel, entry: LiveEntry, price: number, lotSize: number | null): Prediction {
  const { detail } = entry;
  const input: PredictorInput = {
    type: entry.type,
    price,
    issueType: detail.issueType,
    netOfferCr: detail.sharesOffered ? (detail.sharesOffered * price) / 1e7 : null,
    subscription: detail.subscription,
    bidMix: detail.bidMix,
    applications: detail.applications,
    lotSize: detail.lotSize ?? lotSize,
    leadManagers: detail.leadManagers,
    market: entry.market,
  };
  return predict(model, input);
}
