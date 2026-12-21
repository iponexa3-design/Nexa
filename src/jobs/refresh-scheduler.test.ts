import { describe, expect, it, vi } from "vitest";

vi.mock("@/services/ipo-refresh-service", () => ({ refreshIpoData: vi.fn() }));
vi.mock("@/services/ipo-indicator-service", () => ({ refreshLiveIndicators: vi.fn(), updateIpoHistory: vi.fn() }));
vi.mock("@/services/prediction-log", () => ({ recordPredictions: vi.fn() }));

import { dueRefreshSlot, isLiveRunDue, parseRefreshTimes } from "@/jobs/refresh-scheduler";

const TIMES = ["09:00", "13:00", "18:00"];
/** A moment on 25 Oct 2026 at the given IST time. */
const ist = (time: string) => new Date(`2026-10-25T${time}:00+05:30`);

describe("dueRefreshSlot", () => {
  it("runs each of the morning, noon and night slots once", () => {
    expect(dueRefreshSlot(ist("08:50"), TIMES, "2026-10-24 18:00")).toBeNull();
    expect(dueRefreshSlot(ist("09:05"), TIMES, "2026-10-24 18:00")).toBe("2026-10-25 09:00");
    expect(dueRefreshSlot(ist("09:15"), TIMES, "2026-10-25 09:00")).toBeNull();
    expect(dueRefreshSlot(ist("13:02"), TIMES, "2026-10-25 09:00")).toBe("2026-10-25 13:00");
    expect(dueRefreshSlot(ist("18:01"), TIMES, "2026-10-25 13:00")).toBe("2026-10-25 18:00");
  });

  it("never runs again after a restart once the slot is done", () => {
    expect(dueRefreshSlot(ist("23:00"), TIMES, "2026-10-25 18:00")).toBeNull();
    // Older once-a-day state is read as the whole day done.
    expect(dueRefreshSlot(ist("23:00"), TIMES, "2026-10-25 23:59")).toBeNull();
  });

  it("runs only the latest missed slot after downtime", () => {
    expect(dueRefreshSlot(ist("15:00"), TIMES, "2026-10-24 18:00")).toBe("2026-10-25 13:00");
  });

  it("runs on first start once a slot has passed", () => {
    expect(dueRefreshSlot(ist("10:00"), TIMES, null)).toBe("2026-10-25 09:00");
    expect(dueRefreshSlot(ist("07:00"), TIMES, null)).toBeNull();
  });
});

describe("parseRefreshTimes", () => {
  it("defaults to morning, noon and night", () => {
    expect(parseRefreshTimes(undefined, undefined)).toEqual(TIMES);
  });

  it("reads and sorts IPO_REFRESH_TIMES, ignoring invalid entries", () => {
    expect(parseRefreshTimes("18:00, 09:30,25:00,abc", undefined)).toEqual(["09:30", "18:00"]);
  });

  it("falls back to the older single daily time", () => {
    expect(parseRefreshTimes("", "18:00")).toEqual(["18:00"]);
  });
});

describe("isLiveRunDue", () => {
  // Tue 27 Oct 2026.
  const tuesday = (time: string) => new Date(`2026-10-27T${time}:00+05:30`);

  it("runs every 30 minutes after the close while final figures settle", () => {
    expect(isLiveRunDue(tuesday("18:00"), null)).toBe(true);
    expect(isLiveRunDue(tuesday("18:10"), tuesday("18:00").getTime())).toBe(false);
    expect(isLiveRunDue(tuesday("18:30"), tuesday("18:00").getTime())).toBe(true);
  });

  it("runs every 10 minutes from 10 am to the 5 pm close", () => {
    expect(isLiveRunDue(tuesday("10:00"), null)).toBe(true);
    expect(isLiveRunDue(tuesday("10:10"), tuesday("10:00").getTime())).toBe(true);
    expect(isLiveRunDue(tuesday("13:05"), tuesday("13:00").getTime())).toBe(false);
    expect(isLiveRunDue(tuesday("13:10"), tuesday("13:00").getTime())).toBe(true);
    expect(isLiveRunDue(tuesday("16:50"), tuesday("16:40").getTime())).toBe(true);
  });

  it("stays idle outside 10:00-19:30 IST and at weekends", () => {
    expect(isLiveRunDue(tuesday("09:30"), null)).toBe(false);
    expect(isLiveRunDue(tuesday("20:00"), null)).toBe(false);
    expect(isLiveRunDue(new Date("2026-10-31T13:00:00+05:30"), null)).toBe(false);
  });
});
