import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { refreshLiveIndicators, updateIpoHistory } from "@/services/ipo-indicator-service";
import { refreshIpoData } from "@/services/ipo-refresh-service";
import { recordPredictions } from "@/services/prediction-log";
import { logger } from "@/utils/logger";

/** Live NSE subscription for open IPOs (free data): weekdays, during bidding hours. */
const LIVE_EVERY_MS = 30 * 60_000;
const LIVE_WINDOW = { from: "10:00", to: "19:30" };
/** Every 10 minutes while bidding is open (to just after the 5 pm close), so decisions use fresh data. */
const LIVE_RUSH = { from: "10:00", to: "17:15", everyMs: 10 * 60_000 };
/** Newly listed IPOs are added to the indicator's history once a day, after this time. */
const HISTORY_AFTER = "19:30";

const CHECK_EVERY_MS = 5 * 60_000;
/** Failed runs are retried at most this many times per slot, to protect the API quota. */
const MAX_ATTEMPTS_PER_SLOT = 3;
/** Morning, noon and night (IST). Override with IPO_REFRESH_TIMES="09:00,13:00,18:00". */
const DEFAULT_TIMES = ["09:00", "13:00", "18:00"];
const STATE_FILE = process.env.IPO_REFRESH_STATE_FILE || ".data/refresh-state.json";
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

// Survives dev hot reloads, so a reload never starts a second timer.
const state = globalThis as typeof globalThis & {
  __iponexaRefreshScheduler?: {
    running: boolean;
    timer: NodeJS.Timeout;
    liveRunning?: boolean;
    liveLastRun?: number | null;
    historyDay?: string | null;
  };
};

/** "YYYY-MM-DD", "HH:MM" and weekday ("Mon"…) in IST. */
function istNow(date: Date): { day: string; time: string; weekday: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
    weekday: get("weekday"),
  };
}

/**
 * True when live subscription should be fetched: weekdays 10:00–19:30 IST,
 * every 10 minutes until just after the 5 pm close, then every 30 minutes
 * while final figures settle. Pure, for tests.
 */
export function isLiveRunDue(now: Date, lastRunAt: number | null): boolean {
  const { time, weekday } = istNow(now);
  if (weekday === "Sat" || weekday === "Sun") return false;
  if (time < LIVE_WINDOW.from || time > LIVE_WINDOW.to) return false;
  const every = time >= LIVE_RUSH.from && time <= LIVE_RUSH.to ? LIVE_RUSH.everyMs : LIVE_EVERY_MS;
  return lastRunAt === null || now.getTime() - lastRunAt >= every - 60_000;
}

/**
 * Refresh times (IST, sorted) from IPO_REFRESH_TIMES, else the older single
 * IPO_REFRESH_DAILY_AT, else morning/noon/night. Invalid entries are ignored.
 */
export function parseRefreshTimes(times: string | undefined, dailyAt: string | undefined): string[] {
  const raw = times?.trim() ? times.split(",") : dailyAt?.trim() ? [dailyAt] : DEFAULT_TIMES;
  const valid = [...new Set(raw.map((item) => item.trim()).filter((item) => TIME_PATTERN.test(item)))].sort();
  return valid.length > 0 ? valid : DEFAULT_TIMES;
}

/** A slot is "YYYY-MM-DD HH:MM" (IST); slots compare correctly as strings. */
interface SchedulerState {
  lastSlot: string | null;
  attemptSlot: string | null;
  attempts: number;
}

function readState(): SchedulerState {
  try {
    const stored = JSON.parse(readFileSync(STATE_FILE, "utf8")) as Partial<SchedulerState> & { lastRunDay?: string | null };
    // Older once-a-day state: treat that whole day as done.
    const lastSlot = stored.lastSlot ?? (stored.lastRunDay ? `${stored.lastRunDay} 23:59` : null);
    return { lastSlot, attemptSlot: stored.attemptSlot ?? null, attempts: stored.attempts ?? 0 };
  } catch {
    return { lastSlot: null, attemptSlot: null, attempts: 0 };
  }
}

function writeState(next: SchedulerState): void {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(next));
}

/**
 * The slot to run now, or null: the latest of today's times that has
 * passed, if it is newer than the last completed slot. Slots missed while
 * the server was down are not replayed one by one; only the latest runs.
 * Pure, so it can be tested.
 */
export function dueRefreshSlot(now: Date, times: string[], lastSlot: string | null): string | null {
  const { day, time } = istNow(now);
  const passed = times.filter((slotTime) => slotTime <= time);
  if (passed.length === 0) return null;
  const slot = `${day} ${passed[passed.length - 1]}`;
  return lastSlot === null || slot > lastSlot ? slot : null;
}

/**
 * Keeps IPO and GMP data fresh on a long-running server (`next start`) with
 * a refresh at each configured IST time (default 09:00, 13:00 and 18:00).
 * The paid IPO feed allows a limited number of calls per month, so restarts
 * never trigger extra runs: the last completed slot is kept in a small file.
 * Runs never overlap, and a failed run is retried at the next 10-minute
 * check, at most MAX_ATTEMPTS_PER_SLOT times per slot.
 * Run it on a single instance only.
 */
export function startRefreshScheduler(): void {
  if (state.__iponexaRefreshScheduler) return;

  const times = parseRefreshTimes(process.env.IPO_REFRESH_TIMES, process.env.IPO_REFRESH_DAILY_AT);
  // IPO_API_REFRESH=off stops the paid IPO feed (list and GMP) but keeps the free live NSE scores.
  const apiRefresh = process.env.IPO_API_REFRESH?.trim().toLowerCase() !== "off";

  const tick = async () => {
    const scheduler = state.__iponexaRefreshScheduler;
    if (!scheduler || scheduler.running || !apiRefresh) return;
    const saved = readState();
    const slot = dueRefreshSlot(new Date(), times, saved.lastSlot);
    if (!slot) return;
    const attempts = saved.attemptSlot === slot ? saved.attempts : 0;
    if (attempts >= MAX_ATTEMPTS_PER_SLOT) return;
    scheduler.running = true;
    writeState({ ...saved, attemptSlot: slot, attempts: attempts + 1 });
    try {
      const summary = await refreshIpoData();
      writeState({ lastSlot: slot, attemptSlot: slot, attempts: attempts + 1 });
      logger.info("IPO refresh finished", { slot, ...summary });
    } catch (error) {
      logger.error("IPO refresh failed", {
        slot,
        attempt: attempts + 1,
        maxAttempts: MAX_ATTEMPTS_PER_SLOT,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      scheduler.running = false;
    }
  };

  // Free NSE data for the listing-gain indicator: live subscription for open
  // IPOs, and once a day, newly listed IPOs added to the model's history.
  const liveTick = async () => {
    const scheduler = state.__iponexaRefreshScheduler;
    if (!scheduler || scheduler.liveRunning) return;
    const now = new Date();
    const { day, time } = istNow(now);
    const liveDue = isLiveRunDue(now, scheduler.liveLastRun ?? null);
    const historyDue = time >= HISTORY_AFTER && scheduler.historyDay !== day;
    if (!liveDue && !historyDue) return;
    scheduler.liveRunning = true;
    try {
      if (liveDue) {
        scheduler.liveLastRun = now.getTime();
        const result = await refreshLiveIndicators(now);
        if (result.updated > 0) logger.info("Live IPO indicators updated", { ...result });
      }
      if (historyDue) {
        scheduler.historyDay = day;
        const size = await updateIpoHistory();
        logger.info("IPO history updated", { ipos: size });
      }
      // Save every score as shown, and check listed ones against the real listing.
      const log = await recordPredictions(now);
      if (log.settled > 0) logger.info("Prediction log: listings settled", { ...log });
    } catch (error) {
      logger.error("Indicator data update failed", { error: error instanceof Error ? error.message : String(error) });
    } finally {
      scheduler.liveRunning = false;
    }
  };

  const run = () => {
    void tick().then(liveTick);
  };
  const timer = setInterval(run, CHECK_EVERY_MS);
  timer.unref();
  state.__iponexaRefreshScheduler = { running: false, timer, liveRunning: false, liveLastRun: null, historyDay: null };
  setTimeout(run, 60_000).unref();
  logger.info("IPO refresh scheduler started", { timesIst: times, ipoApiRefresh: apiRefresh ? "on" : "off", lastSlot: readState().lastSlot });
}
