import { describe, expect, it } from "vitest";
import { timingOf } from "@/components/board/timing";
import { scoreVerdict, verdictOf } from "@/components/board/verdict";
import type { GmpTrackerRow } from "@/services/gmp-tracker";
import type { Indicator } from "@/services/ipo-indicator-service";

const row = (overrides: Partial<GmpTrackerRow>) =>
  ({
    slug: "x",
    category: "open",
    openDate: "2026-12-17T00:00:00+05:30",
    closeDate: "2026-12-21T00:00:00+05:30",
    listingDate: "2026-12-24T00:00:00+05:30",
    ...overrides,
  }) as GmpTrackerRow;
const indicator = (score: number) => ({ prediction: { score, expectedGain: 10 } }) as Indicator;
const ist = (day: string, time: string) => Date.parse(`2026-12-${day}T${time}:00+05:30`);

describe("verdictOf", () => {
  it("gives the live call straight away while bidding is open", () => {
    const ipo = row({});
    const early = verdictOf(ipo, indicator(85), timingOf(ipo, ist("18", "12:00")), null);
    expect(early.kind).toBe("apply");
    expect(early.reason).toContain("Live call");
    expect(verdictOf(ipo, indicator(45), timingOf(ipo, ist("21", "14:30")), null).kind).toBe("consider");
    expect(verdictOf(ipo, indicator(30), timingOf(ipo, ist("19", "10:30")), null).kind).toBe("avoid");
  });

  it("decides from the score between 3 pm and the 5 pm close", () => {
    const ipo = row({});
    expect(verdictOf(ipo, indicator(85), timingOf(ipo, ist("21", "15:10")), null).kind).toBe("apply");
    expect(verdictOf(ipo, indicator(45), timingOf(ipo, ist("21", "15:10")), null).kind).toBe("consider");
    expect(verdictOf(ipo, indicator(20), timingOf(ipo, ist("21", "16:59")), null).kind).toBe("avoid");
  });

  it("keeps the final call after bidding closes", () => {
    const ipo = row({});
    const evening = timingOf(ipo, ist("21", "17:00"));
    expect(evening.closedToday).toBe(true);
    expect(verdictOf(ipo, indicator(85), evening, null).kind).toBe("apply");
    expect(verdictOf(ipo, indicator(20), timingOf(ipo, ist("21", "23:50")), null).kind).toBe("avoid");
    const nextDay = row({ category: "closed" });
    expect(verdictOf(nextDay, indicator(85), timingOf(nextDay, ist("22", "00:10")), null).kind).toBe("apply");
  });

  it("marks closed and upcoming issues", () => {
    const closed = row({ category: "closed" });
    expect(verdictOf(closed, undefined, timingOf(closed, ist("22", "10:00")), null).kind).toBe("closed");
    const upcoming = row({ category: "upcoming" });
    expect(verdictOf(upcoming, undefined, timingOf(upcoming, ist("15", "10:00")), null).kind).toBe("upcoming");
  });
});

describe("scoreVerdict", () => {
  it("quotes how past IPOs with the score listed", () => {
    const verdict = scoreVerdict(70, { from: 60, to: 80, ipos: 55, avgGain: 17.6, inProfit: 0.87 });
    expect(verdict.kind).toBe("apply");
    expect(verdict.reason).toContain("87%");
  });
});
