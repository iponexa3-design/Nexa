import dotenv from "dotenv";
dotenv.config({ path: ".env.local", override: true });

/**
 * Fetches live NSE subscription and market mood for IPOs in bidding or
 * awaiting listing (free data), for the listing-gain indicator.
 *
 *   npm run indicator:refresh
 */
async function main() {
  const { refreshLiveIndicators } = await import("../src/services/ipo-indicator-service");
  const { recordPredictions } = await import("../src/services/prediction-log");
  const result = await refreshLiveIndicators();
  console.log(`Live indicator data: ${result.updated} of ${result.targets} IPOs updated.`);
  const log = await recordPredictions();
  console.log(`Prediction log: ${log.recorded} IPO(s) recorded, ${log.settled} newly settled.`);
}

main()
  .catch((error) => {
    console.error("Indicator refresh failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { prisma } = await import("../src/db/prisma");
    await prisma.$disconnect();
  });
