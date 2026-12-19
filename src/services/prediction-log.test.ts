import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/prisma", () => ({ prisma: {} }));
vi.mock("@/services/ipo-indicator-service", () => ({ getHistory: vi.fn(), getModels: vi.fn(), predictFromLive: vi.fn(), readLive: vi.fn() }));

import { fileSnapshot, settle, summarize, type LoggedIpo, type Snapshot } from "@/services/prediction-log";
import type { HistoryRecord } from "@/services/listing-predictor";

const at = (day: string, time: string) => new Date(`2026-12-${day}T${time}:00+05:30`).toISOString();
const snap = (when: string, score: number, expectedGain = 10): Snapshot => ({
  at: when,
  score,
  expectedGain,
  low: 0,
  high: 20,
  chanceOfGain: 0.7,
  call: score >= 60 ? "apply" : score >= 40 ? "consider" : "avoid",
  total: 5,
  qib: 2,
});
const ipo = (overrides: Partial<LoggedIpo> = {}): LoggedIpo => ({
  symbol: "ABC",
  slug: "abc",
  company: "ABC Limited",
  type: "MAINBOARD",
  price: 100,
  closeDate: at("21", "00:00"),
  listingDate: at("24", "00:00"),
  daily: {},
  decision: null,
  final: null,
  actual: null,
  ...overrides,
});

describe("fileSnapshot", () => {
  it("keeps the last score of each bidding day", () => {
    let entry = fileSnapshot(ipo(), snap(at("18", "11:00"), 20));
    entry = fileSnapshot(entry, snap(at("18", "16:00"), 25));
    entry = fileSnapshot(entry, snap(at("19", "12:00"), 30));
    expect(Object.keys(entry.daily)).toEqual(["2026-12-18", "2026-12-19"]);
    expect(entry.daily["2026-12-18"].score).toBe(25);
    expect(entry.decision).toBeNull();
  });

  it("takes the decision from 3 pm to the 5 pm close on the last day, then the final score", () => {
    let entry = fileSnapshot(ipo(), snap(at("21", "14:50"), 40));
    expect(entry.decision).toBeNull();
    entry = fileSnapshot(entry, snap(at("21", "15:10"), 55));
    entry = fileSnapshot(entry, snap(at("21", "16:50"), 70));
    expect(entry.decision?.score).toBe(70);
    entry = fileSnapshot(entry, snap(at("21", "17:30"), 80));
    entry = fileSnapshot(entry, snap(at("22", "10:00"), 82));
    expect(entry.decision?.score).toBe(70);
    expect(entry.final?.score).toBe(82);
  });

  it("stops recording on the listing day", () => {
    const entry = fileSnapshot(ipo(), snap(at("24", "10:00"), 90));
    expect(entry.final).toBeNull();
  });
});

describe("settle and summarize", () => {
  const history = [
    { symbol: "ABC", price: 100, listingDate: "2026-12-24", listing: { open: 130, high: 0, low: 0, close: 0 } },
    { symbol: "XYZ", price: 50, listingDate: "2026-12-24", listing: { open: 49, high: 0, low: 0, close: 0 } },
  ] as HistoryRecord[];

  it("fills the real listing and scores each call", () => {
    const log = settle(
      {
        ABC: ipo({ decision: snap(at("21", "16:00"), 75, 25) }),
        XYZ: ipo({ symbol: "XYZ", decision: null, final: snap(at("22", "10:00"), 30, 1) }),
        NEW: ipo({ symbol: "NEW", decision: snap(at("21", "16:00"), 65) }),
      },
      history,
      new Date(),
    );
    expect(log.ABC.actual?.gain).toBe(30);
    expect(log.XYZ.actual?.gain).toBe(-2);
    expect(log.NEW.actual).toBeNull();

    const summary = summarize(log);
    expect(summary.calls).toBe(3);
    expect(summary.settled).toBe(2);
    expect(summary.right).toBe(2); // apply → +30%, avoid → −2%
    expect(summary.meanMiss).toBeCloseTo((5 + 3) / 2);
    expect(summary.byCall.apply).toMatchObject({ settled: 1, right: 1 });
  });
});
