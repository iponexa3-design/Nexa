import Link from "next/link";
import { GmpFreshnessNote, IpoTypeBadge, StatusBadge, toneClass } from "@/components/gmp/indicators";
import { getGmpTrackerData } from "@/services/ipo-query-service";
import type { GmpTrackerRow } from "@/services/gmp-tracker";
import {
  formatCurrency,
  formatDateTime,
  formatPriceBand,
  formatShortDate,
  formatSignedCurrency,
  formatSignedPercent,
} from "@/utils/format";

type Tab = "all" | "open" | "upcoming" | "closed";
type TypeFilter = "all" | "MAINBOARD" | "SME";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "all", label: "All" },
  { key: "open", label: "Open" },
  { key: "upcoming", label: "Upcoming" },
  { key: "closed", label: "Awaiting listing" },
];

const TYPES: Array<{ key: TypeFilter; label: string }> = [
  { key: "all", label: "All types" },
  { key: "MAINBOARD", label: "Mainboard" },
  { key: "SME", label: "SME" },
];

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

function hrefFor(tab: Tab, type: TypeFilter): string {
  const params = new URLSearchParams();
  if (tab !== "all") params.set("tab", tab);
  if (type !== "all") params.set("type", type);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

/** Personal GMP board: IPOs not yet listed, with their latest GMP. */
export default async function HomePage(props: PageProps<"/">) {
  const [data, params] = await Promise.all([getGmpTrackerData(), props.searchParams]);
  const tabParam = first(params.tab).toLowerCase() as Tab;
  const tab: Tab = TABS.some((item) => item.key === tabParam) ? tabParam : "all";
  const typeParam = first(params.type).toUpperCase() as TypeFilter;
  const type: TypeFilter = typeParam === "MAINBOARD" || typeParam === "SME" ? typeParam : "all";

  const active = activeRows(data.rows);
  const ofType = active.filter((row) => type === "all" || row.ipoType === type);
  const rows = ofType.filter((row) => tab === "all" || row.category === tab);
  const countFor = (key: Tab) => ofType.filter((row) => key === "all" || row.category === key).length;

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-5 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-black text-[#174a52] sm:text-3xl">IPO GMP</h1>
          <p className="mt-1 text-sm text-zinc-600">Open, upcoming and awaiting-listing IPOs with their latest grey market premium.</p>
        </div>
        <p className="text-xs text-zinc-500">
          {data.dataUpdatedAt ? `Data updated ${formatDateTime(data.dataUpdatedAt)} IST` : "No data yet"}
        </p>
      </header>

      {data.liveFeedUnavailable ? (
        <p role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          No saved IPO data and the data feed is unavailable right now.
        </p>
      ) : null}

      <nav aria-label="Filter IPOs" className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map((item) => (
          <Link
            key={item.key}
            href={hrefFor(item.key, type)}
            aria-current={tab === item.key ? "page" : undefined}
            className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold transition ${
              tab === item.key
                ? "border-[#174a52] bg-[#174a52] text-white"
                : "border-[#dce7e5] bg-white text-zinc-700 hover:border-[#9bc2c2]"
            }`}
          >
            {item.label} <span className="ml-1 tabular-nums opacity-75">{countFor(item.key)}</span>
          </Link>
        ))}
        <span className="mx-1 hidden h-5 w-px bg-zinc-300 sm:inline-block" aria-hidden="true" />
        {TYPES.map((item) => (
          <Link
            key={item.key}
            href={hrefFor(tab, item.key)}
            aria-current={type === item.key ? "page" : undefined}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              type === item.key ? "bg-[#e6f0ef] text-[#174a52] ring-1 ring-[#9bc2c2]" : "text-zinc-600 hover:bg-white"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-[#e0e8e6] bg-white px-5 py-10 text-center text-sm text-zinc-600">
          No IPOs in this view.
        </p>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-2xl border border-[#e0e8e6] bg-white md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#f3f7f6] text-[11px] font-bold uppercase tracking-[0.06em] text-zinc-600">
                <tr>
                  <th scope="col" className="px-4 py-3">IPO</th>
                  <th scope="col" className="px-4 py-3">Dates</th>
                  <th scope="col" className="px-4 py-3 text-right">Price</th>
                  <th scope="col" className="px-4 py-3 text-right">GMP</th>
                  <th scope="col" className="px-4 py-3 text-right">Est. listing</th>
                  <th scope="col" className="px-4 py-3 text-right">Est. gain / lot</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf2f1]">
                {rows.map((row) => (
                  <tr key={row.slug} className="align-top hover:bg-[#f7fbfa]">
                    <td className="px-4 py-3">
                      <div className="font-bold text-zinc-900">{row.companyName}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={row.status} />
                        <IpoTypeBadge ipoType={row.ipoType} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-zinc-600">
                      <Dates row={row} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <div>{priceLabel(row)}</div>
                      {row.lotSize ? <div className="text-xs text-zinc-500">Lot {row.lotSize}</div> : null}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <GmpCell row={row} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{orDash(row.estimatedListingPrice, formatCurrency)}</td>
                    <td className={`px-4 py-3 text-right font-semibold tabular-nums ${toneClass(row.estimatedGainPerLot)}`}>
                      {orDash(row.estimatedGainPerLot, formatSignedCurrency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="grid gap-3 md:hidden">
            {rows.map((row) => (
              <li key={row.slug} className="rounded-2xl border border-[#e0e8e6] bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-bold text-zinc-900">{row.companyName}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={row.status} />
                      <IpoTypeBadge ipoType={row.ipoType} />
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <GmpCell row={row} />
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  <div>
                    <dt className="text-zinc-500">Price</dt>
                    <dd className="font-semibold tabular-nums">{priceLabel(row)}{row.lotSize ? ` · Lot ${row.lotSize}` : ""}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Dates</dt>
                    <dd><Dates row={row} /></dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Est. listing</dt>
                    <dd className="font-semibold tabular-nums">{orDash(row.estimatedListingPrice, formatCurrency)}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Est. gain / lot</dt>
                    <dd className={`font-semibold tabular-nums ${toneClass(row.estimatedGainPerLot)}`}>
                      {orDash(row.estimatedGainPerLot, formatSignedCurrency)}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="mt-5 text-xs leading-5 text-zinc-500">
        Est. listing = issue price (or upper price band) + GMP. Gain per lot = GMP × lot size, before charges. GMP is
        unofficial and refreshed once a day in the evening.
      </p>
    </div>
  );
}

/**
 * Only issues whose GMP still matters: listed IPOs and undated announcements
 * are left out, and so are issues closed over 30 days ago that never got a
 * listing date (withdrawn or stuck in the feed).
 */
function activeRows(rows: GmpTrackerRow[]): GmpTrackerRow[] {
  const staleBefore = Date.now() - 30 * 86_400_000;
  return rows.filter(
    (row) =>
      row.category !== "listed" &&
      row.openDate !== null &&
      !(row.listingDate === null && row.closeDate !== null && Date.parse(row.closeDate) < staleBefore),
  );
}

function orDash(value: number | null, format: (value: number) => string): string {
  return value === null ? "—" : format(value);
}

function priceLabel(row: GmpTrackerRow): string {
  if (row.issuePrice !== null) return formatCurrency(row.issuePrice);
  return formatPriceBand(row.priceBandLow, row.priceBandHigh);
}

function Dates({ row }: { row: GmpTrackerRow }) {
  return (
    <>
      <div>
        {formatShortDate(row.openDate)} – {formatShortDate(row.closeDate)}
      </div>
      {row.listingDate ? <div className="text-zinc-500">Lists {formatShortDate(row.listingDate)}</div> : null}
    </>
  );
}

function GmpCell({ row }: { row: GmpTrackerRow }) {
  if (row.gmp === null) return <span className="text-zinc-400">—</span>;
  return (
    <>
      <div className={`text-base font-black ${toneClass(row.gmp)}`}>{formatSignedCurrency(row.gmp)}</div>
      {row.gmpPercentage !== null ? (
        <div className={`text-xs font-semibold ${toneClass(row.gmpPercentage)}`}>{formatSignedPercent(row.gmpPercentage)}</div>
      ) : null}
      <div className="text-[11px]">
        <GmpFreshnessNote
          freshness={row.gmpFreshness}
          sourceUpdatedAt={row.gmpSourceUpdatedAt}
          status={row.status}
          source={row.gmpSource}
        />
      </div>
    </>
  );
}
