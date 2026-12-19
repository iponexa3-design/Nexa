/**
 * Past and live IPO data from free NSE sources, for the listing-gain
 * indicator:
 *
 *   - /api/public-past-issues              the list of past issues
 *   - /api/ipo-detail?symbol=&series=      subscription by category, issue info
 *   - CM bhavcopy (old and UDiFF formats),
 *     SME bhavcopy (before UDiFF)          listing-day open/high/low/close
 *   - ind_close_all_DDMMYYYY.csv           Nifty 50 / Smallcap 100 / SME Emerge
 *
 * collectIpoHistory() builds the history file (resumable: raw downloads are
 * cached); fetchIpoDetail() and marketMood() serve live, open IPOs.
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";

let CACHE = ".data/history-cache";
const CONCURRENCY = 4;
/** Files dated within this many days may still appear, so their 404s are not cached. */
const RECENT_DAYS = 4;
const API = "https://www.nseindia.in/api";
const ARCHIVES = "https://nsearchives.nseindia.com";
const API_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.nseindia.in/market-data/issue-information",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
};
/** UDiFF bhavcopies replaced the old CM format on this date. */
const UDIFF_FROM = "2024-07-08";
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export interface HistoryIpo {
  symbol: string;
  company: string;
  type: "MAINBOARD" | "SME";
  issueType: "FRESH" | "OFS" | "MIXED" | null;
  openDate: string;
  closeDate: string;
  listingDate: string;
  price: number;
  priceBandLow: number | null;
  /** Shares offered excluding anchor portion × price, in ₹ crore. */
  netOfferCr: number | null;
  subscription: {
    qib: number | null;
    nii: number | null;
    niiBig: number | null;
    niiSmall: number | null;
    retail: number | null;
    employee: number | null;
    shareholder: number | null;
    total: number | null;
    /** Share of QIB bids from FIIs / mutual funds (0–1). */
    qibFiiShare: number | null;
    qibMfShare: number | null;
  };
  /** Share of all bids by category (0–1); the main subscription signal for SME issues. */
  bidMix: { qib: number | null; nii: number | null; individual: number | null };
  applications: { total: number | null; individual: number | null };
  lotSize: number | null;
  leadManagers: string[];
  registrar: string | null;
  listing: { open: number; high: number; low: number; close: number } | null;
  market: {
    nifty30d: number | null;
    smallcap30d: number | null;
    smeIndex30d: number | null;
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET with an on-disk cache (cacheName null = no cache). Returns null for
 * 404 (missing file / holiday). A 404 for a recent date is not cached, since
 * the file may simply not be published yet.
 */
async function get(
  url: string,
  cacheName: string | null,
  headers: Record<string, string> = { "User-Agent": "Mozilla/5.0" },
  delayMs = 250,
  dated: string | null = null,
): Promise<Buffer | null> {
  const file = cacheName ? join(CACHE, cacheName) : null;
  if (file) mkdirSync(dirname(file), { recursive: true });
  if (file && existsSync(file)) {
    const cached = readFileSync(file);
    return cached.length === 0 ? null : cached;
  }
  const recent = dated !== null && dated >= shift(iso(new Date()), -RECENT_DAYS);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await sleep(delayMs * (attempt + 1));
      const response = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(40_000) });
      if (response.status === 404) {
        if (file && !recent) saveCache(file, "");
        return null;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = Buffer.from(await response.arrayBuffer());
      if (file) saveCache(file, body);
      return body;
    } catch (error) {
      if (attempt === 3) {
        console.warn(`  ! ${url}: ${error instanceof Error ? error.message : error}`);
        return null;
      }
      await sleep(2_000 * (attempt + 1));
    }
  }
  return null;
}

/** A failed cache write must not look like a failed download (which is retried). */
function saveCache(file: string, body: Buffer | string): void {
  try {
    writeFileSync(file, body);
  } catch (error) {
    console.warn(`  ! cache ${file}: ${error instanceof Error ? error.message : error}`);
  }
}

/** First file of a zip archive (NSE bhavcopies hold exactly one CSV). */
function unzipFirst(zip: Buffer): string {
  if (zip.readUInt32LE(0) !== 0x04034b50) return zip.toString("utf8");
  const method = zip.readUInt16LE(8);
  const nameLength = zip.readUInt16LE(26);
  const extraLength = zip.readUInt16LE(28);
  let compressedSize = zip.readUInt32LE(18);
  const start = 30 + nameLength + extraLength;
  if (compressedSize === 0) {
    // Size is in the data descriptor / central directory; find it there.
    const central = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    compressedSize = zip.readUInt32LE(central + 20);
  }
  const data = zip.subarray(start, start + compressedSize);
  return (method === 0 ? data : inflateRawSync(data)).toString("utf8");
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** "16-SEP-2024" → "2024-09-16". */
function parseNseDate(value: string | null | undefined): string | null {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec((value ?? "").trim());
  if (!match) return null;
  const month = MONTHS.indexOf(match[2].toUpperCase());
  if (month < 0) return null;
  return `${match[3]}-${String(month + 1).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}
const num = (value: unknown): number | null => {
  const n = Number(String(value ?? "").replace(/[,\s"]/g, ""));
  return Number.isFinite(n) && String(value ?? "").trim() !== "" ? n : null;
};
const shift = (isoDate: string, days: number) => iso(new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000));
const isRecent = (date: string) => date >= shift(iso(new Date()), -RECENT_DAYS);

// ---------- listing-day prices ----------

type Ohlc = { open: number; high: number; low: number; close: number };
const bhavCache = new Map<string, Map<string, Ohlc> | null>();
const PREFERRED_SERIES = ["EQ", "BE", "SM", "ST", "BZ", "SZ"];

function pick(rows: Array<{ symbol: string; series: string } & Ohlc>): Map<string, Ohlc> {
  const map = new Map<string, Ohlc & { rank: number }>();
  for (const row of rows) {
    const rank = PREFERRED_SERIES.indexOf(row.series);
    if (rank < 0 || !(row.open > 0)) continue;
    const existing = map.get(row.symbol);
    if (!existing || rank < existing.rank) map.set(row.symbol, { ...row, rank });
  }
  return map;
}

async function bhavcopy(date: string): Promise<Map<string, Ohlc> | null> {
  if (bhavCache.has(date)) return bhavCache.get(date)!;
  const [y, m, d] = date.split("-");
  const rows: Array<{ symbol: string; series: string } & Ohlc> = [];
  if (date >= UDIFF_FROM) {
    const zip = await get(`${ARCHIVES}/content/cm/BhavCopy_NSE_CM_0_0_0_${y}${m}${d}_F_0000.csv.zip`, `udiff-${date}.zip`, undefined, 250, date);
    if (zip) {
      const lines = unzipFirst(zip).split(/\r?\n/);
      const head = lines[0].split(",");
      const at = (name: string) => head.indexOf(name);
      const [iSym, iSer, iO, iH, iL, iC] = ["TckrSymb", "SctySrs", "OpnPric", "HghPric", "LwPric", "ClsPric"].map(at);
      for (const line of lines.slice(1)) {
        const c = line.split(",");
        if (c.length < head.length - 2) continue;
        rows.push({ symbol: c[iSym], series: c[iSer], open: +c[iO], high: +c[iH], low: +c[iL], close: +c[iC] });
      }
    }
  } else {
    const mon = MONTHS[Number(m) - 1];
    const zip = await get(`${ARCHIVES}/content/historical/EQUITIES/${y}/${mon}/cm${d}${mon}${y}bhav.csv.zip`, `cm-${date}.zip`, undefined, 250, date);
    if (zip) {
      for (const line of unzipFirst(zip).split(/\r?\n/).slice(1)) {
        const c = line.split(",");
        if (c.length < 6) continue;
        rows.push({ symbol: c[0], series: c[1], open: +c[2], high: +c[3], low: +c[4], close: +c[5] });
      }
    }
    // SME issues traded in a separate bhavcopy before UDiFF.
    const sme = await get(`${ARCHIVES}/archives/sme/bhavcopy/sme${d}${m}${y.slice(2)}.csv`, `sme-${date}.csv`, undefined, 250, date);
    if (sme) {
      for (const line of sme.toString("utf8").split(/\r?\n/).slice(1)) {
        const c = line.split(",").map((part) => part.trim());
        if (c.length < 9) continue;
        rows.push({ symbol: c[2], series: c[1], open: +c[5], high: +c[6], low: +c[7], close: +c[8] });
      }
    }
  }
  const result = rows.length > 0 ? pick(rows) : null;
  if (result || !isRecent(date)) bhavCache.set(date, result);
  return result;
}

// ---------- market mood ----------

const indexCache = new Map<string, Map<string, number> | null>();

async function indexCloses(date: string): Promise<Map<string, number> | null> {
  if (indexCache.has(date)) return indexCache.get(date)!;
  const [y, m, d] = date.split("-");
  const csv = await get(`${ARCHIVES}/content/indices/ind_close_all_${d}${m}${y}.csv`, `ind-${date}.csv`, undefined, 250, date);
  let result: Map<string, number> | null = null;
  if (csv) {
    result = new Map();
    for (const line of csv.toString("utf8").split(/\r?\n/).slice(1)) {
      const c = line.split(",");
      const close = num(c[5]);
      if (c[0] && close !== null) result.set(c[0].trim().toUpperCase(), close);
    }
    if (result.size === 0) result = null;
  }
  if (result || !isRecent(date)) indexCache.set(date, result);
  return result;
}

/** Index closes on the last trading day on or before `date`. */
async function closesOnOrBefore(date: string): Promise<Map<string, number> | null> {
  for (let back = 0; back < 10; back++) {
    const day = shift(date, -back);
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue; // No index file on weekends.
    const closes = await indexCloses(day);
    if (closes) return closes;
  }
  return null;
}

/** % change of Nifty 50, Smallcap 100 and SME Emerge over the 30 days to `closeDate`. */
export async function marketMood(closeDate: string): Promise<HistoryIpo["market"]> {
  const [now, before] = await Promise.all([closesOnOrBefore(closeDate), closesOnOrBefore(shift(closeDate, -30))]);
  const change = (name: string) => {
    const a = now?.get(name);
    const b = before?.get(name);
    return a && b ? Math.round((a / b - 1) * 10_000) / 100 : null;
  };
  return { nifty30d: change("NIFTY 50"), smallcap30d: change("NIFTY SMALLCAP 100"), smeIndex30d: change("NIFTY SME EMERGE") };
}

// ---------- IPO detail ----------

interface DetailRow {
  category?: string;
  noOfShareOffered?: string;
  noOfSharesBid?: string;
  noOfTotalMeant?: string;
}

interface BidRow {
  category?: string;
  noOfshareBid?: string;
  noOfsharesBid?: string;
  noofapplication?: string;
}

export type IpoDetailFields = ReturnType<typeof parseDetail>;

/** Subscription, bid mix, applications and issue info from an NSE ipo-detail response. */
export function parseDetail(json: unknown) {
  const detail = json as {
    activeCat?: { dataList?: DetailRow[] };
    bidDetails?: BidRow[];
    demandGraphALL?: { noOfTimesIssueSubscribed?: string | number; totalIssueSize?: string; TOTAL_BIDS?: string };
    issueInfo?: { dataList?: Array<{ title?: string | null; value?: string | null }> };
  };
  const rows = (detail.activeCat?.dataList ?? []).slice(1);
  const find = (pattern: RegExp) => rows.find((row) => pattern.test((row.category ?? "").trim()));
  // NSE gives no per-category offer for SME issues ("0"), so their multiples are unknown, not zero.
  const times = (pattern: RegExp) => {
    const row = find(pattern);
    return num(row?.noOfShareOffered) ? num(row?.noOfTotalMeant) : null;
  };
  const qibBid = num(find(/^Qualified Institutional Buyers/i)?.noOfSharesBid);
  const subBid = (pattern: RegExp) => {
    const bid = num(find(pattern)?.noOfSharesBid);
    return bid !== null && qibBid ? Math.round((bid / qibBid) * 1000) / 1000 : null;
  };
  const graph = detail.demandGraphALL;
  const issueShares = num(graph?.totalIssueSize);
  const graphTotal = num(graph?.noOfTimesIssueSubscribed) ?? (issueShares && num(graph?.TOTAL_BIDS) ? num(graph?.TOTAL_BIDS)! / issueShares : null);
  const total = times(/^Total$/i) ?? (graphTotal !== null && graphTotal > 0 ? graphTotal : null);

  // Bid mix and application counts (bidDetails), used mainly for SME issues.
  const bids = detail.bidDetails ?? [];
  const bidOf = (pattern: RegExp) => {
    const row = bids.find((item) => pattern.test((item.category ?? "").trim()));
    return row ? { shares: num(row.noOfshareBid ?? row.noOfsharesBid), apps: num(row.noofapplication) } : null;
  };
  const totalBid = bidOf(/^Total$/i);
  const share = (pattern: RegExp) => {
    const shares = bidOf(pattern)?.shares;
    return shares !== null && shares !== undefined && totalBid?.shares ? Math.round((shares / totalBid.shares) * 1000) / 1000 : null;
  };
  const bidMix = {
    qib: share(/^Qualified Institutional Buyers/i),
    nii: share(/^Non Institutional Investors$/i),
    individual: share(/^(Retail Individual Investors|Individual Investors)/i),
  };
  const applications = {
    total: totalBid?.apps ?? null,
    individual: bidOf(/^(Retail Individual Investors|Individual Investors)/i)?.apps ?? null,
  };
  const offered = rows
    .filter((row) => /^(Qualified Institutional|Non Institutional Investors$|Retail Individual|Individual Investors|Employees|Shareholders)/i.test((row.category ?? "").trim()))
    .reduce((sum, row) => sum + (num(row.noOfShareOffered) ?? 0), 0);

  const info = new Map(
    (detail.issueInfo?.dataList ?? []).map((row) => [(row.title ?? "").trim().toLowerCase(), (row.value ?? "").replace(/<[^>]+>/g, "").replace(/^"|"$/g, "").trim()]),
  );
  const leadManagers = (info.get("book running lead managers") ?? info.get("book running lead manager") ?? "")
    .split(/,|\band\b(?!\s*(?:co|company))/i)
    .map((name) => name.replace(/\b(private|pvt\.?|limited|ltd\.?)\b/gi, "").replace(/[^\w&\s]/g, " ").replace(/\s+/g, " ").trim())
    .filter((name) => name.length > 2);
  return {
    subscription: {
      qib: times(/^Qualified Institutional Buyers/i),
      nii: times(/^Non Institutional Investors$/i),
      niiBig: times(/^Non Institutional Investors\s*\(Bid amount of more than Ten Lakh/i),
      niiSmall: times(/^Non Institutional Investors\s*\(Bid amount of more than Two Lakh/i),
      retail: times(/^(Retail Individual Investors|Individual Investors)/i),
      employee: times(/^Employees?/i),
      shareholder: times(/^Shareholders?/i),
      total,
      qibFiiShare: subBid(/^Foreign Institutional Investors/i),
      qibMfShare: subBid(/^Mutual funds/i),
    },
    sharesOffered: offered > 0 ? offered : issueShares,
    bidMix,
    applications,
    lotSize: lotSizeOf(info),
    /** From the "Issue Size" text, e.g. "Fresh Issue of … and Offer for Sale of …". */
    issueType: issueTypeOf(info.get("issue size")),
    leadManagers,
    registrar: info.get("name of the registrar") || null,
  };
}

function lotSizeOf(info: Map<string, string>): number | null {
  for (const [title, value] of info) {
    if (/^(bid lot|minimum order quantity|market lot)/.test(title)) {
      const match = value.replace(/,/g, "").match(/\d+/);
      if (match) return Number(match[0]);
    }
  }
  return null;
}

function issueTypeOf(value: string | null | undefined): HistoryIpo["issueType"] {
  const text = (value ?? "").toLowerCase();
  const fresh = text.includes("fresh");
  const ofs = text.includes("offer for sale");
  return fresh && ofs ? "MIXED" : fresh ? "FRESH" : ofs ? "OFS" : null;
}

/** Live NSE detail for an open or recently closed IPO (not cached). */
export async function fetchIpoDetail(symbol: string, type: "MAINBOARD" | "SME"): Promise<IpoDetailFields | null> {
  const raw = await get(`${API}/ipo-detail?symbol=${encodeURIComponent(symbol)}&series=${type === "SME" ? "SME" : "EQ"}`, null, API_HEADERS, 200);
  if (!raw) return null;
  try {
    return parseDetail(JSON.parse(raw.toString("utf8")));
  } catch {
    return null;
  }
}

// ---------- history ----------

interface PastIssue {
  symbol?: string;
  company?: string;
  companyName?: string;
  securityType?: string;
  issueType?: string | null;
  ipoStartDate?: string;
  ipoEndDate?: string;
  listingDate?: string;
  issuePrice?: string;
  priceRange?: string;
}

export interface CollectOptions {
  fromYear: number;
  /** Output JSON file. */
  out: string;
  /** Earlier history to reuse complete rows from (e.g. the file shipped in the repo). */
  seed?: string;
  cacheDir?: string;
  log?: (message: string) => void;
}

/**
 * Writes every NSE Mainboard/SME IPO listed since `fromYear` to `out`.
 * Raw downloads are cached in `cacheDir`, so re-runs only fetch new IPOs.
 */
export async function collectIpoHistory({ fromYear, out, seed, cacheDir, log = console.log }: CollectOptions): Promise<HistoryIpo[]> {
  if (cacheDir) CACHE = cacheDir;
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(dirname(out), { recursive: true });
  const listing = await get(`${API}/public-past-issues`, `past-issues-${iso(new Date())}.json`, API_HEADERS);
  if (!listing) throw new Error("Could not download the NSE past-issues list");
  const past = (JSON.parse(listing.toString("utf8")) as PastIssue[]).filter((row) => {
    const close = parseNseDate(row.ipoEndDate);
    return (
      (row.securityType === "Equity" || row.securityType === "SME") &&
      !/withdrawn/i.test(row.issueType ?? "") &&
      close !== null &&
      Number(close.slice(0, 4)) >= fromYear &&
      parseNseDate(row.listingDate) !== null &&
      parseNseDate(row.listingDate)! <= iso(new Date())
    );
  });
  log(`${past.length} listed IPOs since ${fromYear}`);

  // Complete rows from an earlier run (or the seed file) are reused as they are.
  const previous = new Map<string, HistoryIpo>();
  for (const file of [seed, out]) {
    if (!file || !existsSync(file)) continue;
    try {
      for (const item of JSON.parse(readFileSync(file, "utf8")) as HistoryIpo[]) {
        if (item.listing && item.subscription.total !== null && item.market.nifty30d !== null) previous.set(`${item.symbol}|${item.listingDate}`, item);
      }
    } catch {
      // Unreadable file: rebuild those rows.
    }
  }

  const results: HistoryIpo[] = [];
  const build = async (row: PastIssue): Promise<HistoryIpo | null> => {
    const symbol = (row.symbol ?? "").trim();
    const type = row.securityType === "SME" ? "SME" : "MAINBOARD";
    const reuse = previous.get(`${symbol}|${parseNseDate(row.listingDate)}`);
    if (reuse) return reuse;
    const band = (row.priceRange ?? "").replace(/rs\.?/gi, " ").match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    const price = num(row.issuePrice) ?? band.at(-1) ?? null;
    if (!symbol || !price) return null;
    const closeDate = parseNseDate(row.ipoEndDate)!;
    const listingDate = parseNseDate(row.listingDate)!;

    const raw = await get(
      `${API}/ipo-detail?symbol=${encodeURIComponent(symbol)}&series=${type === "SME" ? "SME" : "EQ"}`,
      `detail-${symbol}-${type}.json`,
      API_HEADERS,
      400,
    );
    let detail: ReturnType<typeof parseDetail> | null = null;
    try {
      detail = raw ? parseDetail(JSON.parse(raw.toString("utf8"))) : null;
    } catch {
      detail = null;
    }
    const bhav = await bhavcopy(listingDate);
    const listingPrices = bhav?.get(symbol) ?? null;

    return {
      symbol,
      company: (row.company ?? row.companyName ?? symbol).trim(),
      type,
      issueType: issueTypeOf(row.issueType) ?? detail?.issueType ?? null,
      openDate: parseNseDate(row.ipoStartDate) ?? closeDate,
      closeDate,
      listingDate,
      price,
      priceBandLow: band.length > 1 ? band[0] : null,
      netOfferCr: detail?.sharesOffered ? Math.round((detail.sharesOffered * price) / 1e5) / 100 : null,
      subscription: detail?.subscription ?? {
        qib: null, nii: null, niiBig: null, niiSmall: null, retail: null, employee: null, shareholder: null, total: null, qibFiiShare: null, qibMfShare: null,
      },
      bidMix: detail?.bidMix ?? { qib: null, nii: null, individual: null },
      applications: detail?.applications ?? { total: null, individual: null },
      lotSize: detail?.lotSize ?? null,
      leadManagers: detail?.leadManagers ?? [],
      registrar: detail?.registrar ?? null,
      listing: listingPrices ? { open: listingPrices.open, high: listingPrices.high, low: listingPrices.low, close: listingPrices.close } : null,
      market: await marketMood(closeDate),
    };
  };

  // A few IPOs at a time: quick, and still light on NSE's servers.
  let next = 0;
  let finished = 0;
  const worker = async () => {
    while (next < past.length) {
      const row = past[next++];
      const built = await build(row);
      if (built) results.push(built);
      finished++;
      if (finished % 50 === 0 || finished === past.length) {
        const done = results.filter((r) => r.listing && r.subscription.total !== null).length;
        log(`${finished}/${past.length}  complete rows: ${done}`);
        writeFileSync(out, JSON.stringify(results));
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  results.sort((a, b) => a.listingDate.localeCompare(b.listingDate));
  writeFileSync(out, JSON.stringify(results));
  const complete = results.filter((r) => r.listing && r.subscription.total !== null);
  log(`Saved ${results.length} IPOs to ${out}; ${complete.length} have both subscription and listing price.`);
  for (const t of ["MAINBOARD", "SME"] as const) {
    const rows = results.filter((r) => r.type === t);
    log(
      `  ${t}: ${rows.length} | listing ${rows.filter((r) => r.listing).length} | total sub ${rows.filter((r) => r.subscription.total !== null).length} | QIB ${rows.filter((r) => r.subscription.qib !== null).length} | market ${rows.filter((r) => r.market.nifty30d !== null).length} | lead mgrs ${rows.filter((r) => r.leadManagers.length).length}`,
    );
  }
  return results;
}
