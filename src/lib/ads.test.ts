import { describe, expect, it } from "vitest";

import { costPer, summariseAds, type AdDayRow } from "./ads";

const day = (adId: string, date: string, spend: number, extra: Partial<AdDayRow> = {}) => ({
  adId,
  date,
  spend,
  impressions: 1000,
  clicks: 10,
  linkClicks: 8,
  installs: 2,
  videoPlays3s: null,
  videoP100: null,
  ...extra,
});

describe("costPer", () => {
  it("says nothing rather than divide by zero", () => {
    expect(costPer(12.5, 0)).toBeNull();
    expect(costPer(12.5, null)).toBeNull();
  });

  it("rounds to the cent", () => {
    expect(costPer(12.5, 5)).toBe(2.5);
    expect(costPer(10, 3)).toBe(3.33);
  });
});

describe("summariseAds", () => {
  const ads = new Map([
    ["1", { name: "Reel 07", campaignName: "Installs", thumbnailUrl: null, status: "ACTIVE" }],
    ["2", { name: "Price card", campaignName: "Installs", thumbnailUrl: null, status: "PAUSED" }],
  ]);

  const rows = [
    // Previous window: 1 to 3 Nov.
    day("1", "2026-11-01", 5, { installs: 1 }),
    // Current window: 4 to 6 Nov.
    day("1", "2026-11-04", 3, { installs: 3, videoPlays3s: 400, videoP100: 100 }),
    day("2", "2026-11-04", 1, { installs: 0 }),
    day("1", "2026-11-06", 2, { installs: 1, videoPlays3s: 200, videoP100: 50 }),
    // After the window: ignored, not counted twice.
    day("1", "2026-11-07", 9),
  ];

  it("ends on the day asked for, and compares with the window before", () => {
    const report = summariseAds(rows, ads, 3, "2026-11-06");

    expect(report.current).toMatchObject({ spend: 6, installs: 4, impressions: 3000 });
    expect(report.previous).toMatchObject({ spend: 5, installs: 1 });
  });

  it("keeps the window on the day asked for while the ads are paused", () => {
    // Meta sends no row for a day without delivery. The window must not slide
    // back to the last day something was spent.
    const report = summariseAds(rows, ads, 3, "2026-11-20");

    expect(report.daily.map((point) => point.date)).toEqual([
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
    ]);
    expect(report.current.spend).toBe(0);
    expect(report.videos).toEqual([]);
  });

  it("gives one point per day, with an empty day kept as zero spend", () => {
    const report = summariseAds(rows, ads, 3, "2026-11-06");

    expect(report.daily).toEqual([
      { date: "2026-11-04", spend: 4, installs: 3 },
      { date: "2026-11-05", spend: 0, installs: 0 },
      { date: "2026-11-06", spend: 2, installs: 1 },
    ]);
  });

  it("ranks videos by spend with their own cost per install and watch-through", () => {
    const [first, second] = summariseAds(rows, ads, 3, "2026-11-06").videos;

    expect(first).toMatchObject({
      adId: "1",
      name: "Reel 07",
      spend: 5,
      installs: 4,
      costPerInstall: 1.25,
      videoPlays3s: 600,
      videoP100: 150,
    });
    expect(second).toMatchObject({ adId: "2", spend: 1, installs: 0, costPerInstall: null });
    expect(second.videoPlays3s).toBeNull();
  });
});
