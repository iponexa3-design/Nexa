import { describe, expect, it } from "vitest";
import { buildLeadManagerContext, leadManagerKey, listingGain, predict, trainModel, type HistoryRecord } from "@/services/listing-predictor";

function record(i: number, qib: number, gain: number, overrides: Partial<HistoryRecord> = {}): HistoryRecord {
  const price = 100;
  return {
    symbol: `IPO${i}`,
    company: `IPO ${i} Limited`,
    type: "MAINBOARD",
    price,
    issueType: "MIXED",
    netOfferCr: 500 + (i % 7) * 100,
    subscription: { qib, nii: qib / 2, niiBig: qib / 2, niiSmall: qib / 3, retail: qib / 10 + 1, employee: null, total: qib / 2 + 1, qibFiiShare: 0.3, qibMfShare: 0.2 },
    bidMix: { qib: null, nii: null, individual: null },
    applications: { total: null, individual: null },
    lotSize: 100,
    leadManagers: [i % 2 === 0 ? "Good Capital" : "Other Securities"],
    market: { nifty30d: (i % 5) - 2, smallcap30d: (i % 3) - 1, smeIndex30d: null },
    closeDate: "2025-01-01",
    listingDate: "2025-01-05",
    listing: { open: price * (1 + gain / 100), high: 0, low: 0, close: 0 },
    ...overrides,
  };
}

// Synthetic history: listing gain rises with log QIB demand, plus noise.
const history = Array.from({ length: 120 }, (_, i) => {
  const qib = [0.5, 2, 8, 30, 120, 300][i % 6];
  const noise = ((i * 37) % 11) - 5;
  return record(i, qib, 8 * Math.log1p(qib) - 10 + noise);
});

describe("listingGain", () => {
  it("measures the listing-day open against the issue price, clipped to extremes", () => {
    expect(listingGain(record(1, 1, 25))).toBeCloseTo(25);
    expect(listingGain(record(1, 1, 400))).toBe(150);
    expect(listingGain({ ...record(1, 1, 10), listing: null })).toBeNull();
  });
});

describe("lead manager track record", () => {
  it("matches names loosely and shrinks small samples towards the average", () => {
    expect(leadManagerKey("ICICI Securities Limited")).toBe(leadManagerKey("ICICI Securities Ltd."));
    const context = buildLeadManagerContext(
      [
        { leadManagers: ["A Capital"], gain: 40 },
        { leadManagers: ["B Capital"], gain: 0 },
      ],
      1,
    );
    // A: (40 + 20) / 2 = 30, pulled from 40 towards the overall 20.
    expect(context.leadManagerAverage(["A Capital Limited"])).toBeCloseTo(30);
    expect(context.leadManagerAverage(["Unknown"])).toBeNull();
  });
});

describe("trainModel / predict", () => {
  it("needs enough labelled IPOs of the type", () => {
    expect(trainModel("MAINBOARD", history.slice(0, 10))).toBeNull();
    expect(trainModel("SME", history)).toBeNull();
  });

  it("expects higher gains for stronger QIB demand", () => {
    const model = trainModel("MAINBOARD", history)!;
    const weak = predict(model, record(999, 0.5, 0));
    const strong = predict(model, record(999, 300, 0));
    expect(strong.expectedGain).toBeGreaterThan(weak.expectedGain + 15);
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.chanceOfGain).toBeGreaterThan(weak.chanceOfGain);
    expect(strong.low).toBeLessThanOrEqual(strong.expectedGain);
    expect(strong.high).toBeGreaterThanOrEqual(strong.expectedGain);
    expect(strong.similar).toHaveLength(5);
    expect(strong.reasons.some((reason) => reason.label === "Subscription demand" && reason.effect > 0)).toBe(true);
  });

  it("fills missing inputs with typical values and says so", () => {
    const model = trainModel("MAINBOARD", history)!;
    const input = record(999, 8, 0);
    const partial = predict(model, { ...input, subscription: { ...input.subscription, retail: null }, netOfferCr: null });
    expect(partial.missingInputs).toBe(2);
    expect(Number.isFinite(partial.expectedGain)).toBe(true);
  });
});
