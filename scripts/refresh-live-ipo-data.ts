import dotenv from "dotenv";
dotenv.config({ path: ".env.local", override: true });

import { prisma } from "../src/db/prisma";
import { refreshIpoData } from "../src/services/ipo-refresh-service";

async function main() {
  const summary = await refreshIpoData();
  console.log("Provider:", summary.provider);
  console.log("Fetched IPOs:", summary.fetched);
  console.log("Ingest summary:", {
    inserted: summary.inserted,
    updated: summary.updated,
    skipped: summary.skipped,
  });
  console.log("IPOs needing GMP:", summary.gmpTargets);
  console.log("GMP saved:", summary.gmpSaved);
  if (summary.noGmp.length > 0) console.log("No GMP at source yet:", summary.noGmp.join(", "));
  if (summary.apiUsage) console.log("API calls this month:", `${summary.apiUsage.count}/${summary.apiUsage.limit || "unlimited"}`);
  if (summary.failures > 0) console.log("Failures (see errors above):", summary.failures);
}

main()
  .catch((err) => {
    console.error("Live refresh failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
