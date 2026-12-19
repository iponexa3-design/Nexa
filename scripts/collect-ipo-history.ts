/**
 * Builds data/ipo-history.json from free NSE data (see
 * src/services/ipo-history-collector.ts). Resumable: raw downloads are cached
 * in .data/history-cache, so a re-run only fetches what is new.
 *
 *   npm run history:collect               IPOs since 2021
 *   npm run history:collect -- 2023       IPOs since 2023
 */
import { collectIpoHistory } from "../src/services/ipo-history-collector";

collectIpoHistory({ fromYear: Number(process.argv[2] ?? 2021), out: "data/ipo-history.json" }).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
