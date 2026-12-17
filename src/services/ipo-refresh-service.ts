import type { IpoDataProvider } from "@/providers/ipo-data-provider";
import { getIpoDataProvider } from "@/providers";
import { ingestGmp, ingestIpos, type IngestSummary } from "@/services/ipo-ingest-service";
import { clearIpoLiveCache } from "@/services/ipo-query-service";
import type { NormalizedIpo } from "@/types/ipo";
import { logger } from "@/utils/logger";

export interface RefreshSummary extends IngestSummary {
  provider: string;
  fetched: number;
  gmpTargets: number;
  gmpSaved: number;
  /** IPOs the feed has no GMP for yet (empty series). */
  noGmp: string[];
  failures: number;
  /** Paid API requests used this month, when the provider counts them. */
  apiUsage: { month: string; count: number; limit: number } | null;
}

export interface RefreshOptions {
  /** Fetch GMP (paid calls, one per IPO). GMP changes once a day at the source. */
  refreshGmp?: boolean;
  /** Include IPOs that are announced but undated; they rarely change. */
  includeAnnounced?: boolean;
}

/**
 * IPOs whose GMP is still shown: dated and not yet listed. Listed IPOs are
 * not shown, so their GMP is never fetched (saves paid calls).
 */
export function needsGmp(ipo: NormalizedIpo, now: Date): boolean {
  if (!ipo.openDate) return false;
  if (!ipo.listingDate) return true;
  const listing = Date.parse(ipo.listingDate);
  return !Number.isFinite(listing) || listing > now.getTime();
}

/**
 * Personal GMP board: fetches the IPO list, stores it, then refreshes GMP
 * for IPOs not yet listed. Subscription, listing prices and registrars are
 * no longer fetched. Existing rows and history are never deleted, so a
 * failed or partial run can't hide records.
 */
export async function refreshIpoData(
  provider: IpoDataProvider = getIpoDataProvider(),
  now: Date = new Date(),
  { refreshGmp = true, includeAnnounced = false }: RefreshOptions = {},
): Promise<RefreshSummary> {
  const ipos = await provider.fetchIpos(includeAnnounced ? {} : { skipStatuses: ["announced"] });
  if (ipos.length === 0) {
    throw new Error("Provider returned no IPOs; existing database rows were preserved.");
  }

  const ingest = await ingestIpos(ipos);
  const gmpTargets = refreshGmp ? ipos.filter((ipo) => needsGmp(ipo, now)) : [];

  let gmpSaved = 0;
  const noGmp: string[] = [];
  let failures = 0;
  for (const ipo of gmpTargets) {
    try {
      const gmp = await provider.fetchGmp(ipo.slug);
      if (!gmp) noGmp.push(ipo.slug);
      else if (await ingestGmp(gmp)) gmpSaved++;
    } catch (error) {
      failures++;
      logger.error("Failed to fetch/save GMP", {
        slug: ipo.slug,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  clearIpoLiveCache();

  return {
    provider: provider.name,
    fetched: ipos.length,
    ...ingest,
    gmpTargets: gmpTargets.length,
    gmpSaved,
    noGmp,
    failures,
    apiUsage: provider.apiUsage?.() ?? null,
  };
}
