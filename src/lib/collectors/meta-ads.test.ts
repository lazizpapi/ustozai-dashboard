/**
 * Meta ads parsers.
 *
 * shortcut: these fixtures are built by hand from Meta's documented response
 * shape, not captured from the account. Replace each with a real response
 * (access token stripped from paging.next) the first time the live test runs
 * with a token, and adjust the expected values to match.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { nextPage, parseAdBreakdown, parseAds, parseAdInsights } from "./meta-ads";
import { ParseError } from "./types";

const json = (name: string) =>
  JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8"));

describe("parseAdInsights", () => {
  it("reads one ad's day: money, reach, clicks and video completion", () => {
    const { days } = parseAdInsights(json("meta-ads-insights.json"));

    expect(days[0]).toEqual({
      adId: "120230000000000001",
      date: "2026-11-20",
      spend: 3.41,
      impressions: 5120,
      reach: 4380,
      clicks: 96,
      linkClicks: 71,
      installs: 11,
      videoPlays3s: 1830,
      thruplays: 640,
      videoP25: 1210,
      videoP50: 802,
      videoP75: 533,
      videoP100: 310,
    });
  });

  it("counts an image ad's missing installs as zero and its missing video as unknown", () => {
    const { days } = parseAdInsights(json("meta-ads-insights.json"));
    const still = days[1];

    expect(still.installs).toBe(0);
    expect(still.videoPlays3s).toBeNull();
    expect(still.thruplays).toBeNull();
    expect(still.spend).toBe(0.87);
  });

  it("takes mobile installs when the broader count is absent, and reads whole-number spend", () => {
    const { days } = parseAdInsights(json("meta-ads-insights.json"));

    expect(days[2]).toMatchObject({ date: "2026-11-21", spend: 4, installs: 7 });
  });

  it("names each ad and its campaign once, however many days it ran", () => {
    const { ads } = parseAdInsights(json("meta-ads-insights.json"));

    expect(ads).toHaveLength(2);
    expect(ads[0]).toEqual({
      adId: "120230000000000001",
      name: "Reel 07 - teacher explains",
      adsetId: "120230000000000101",
      adsetName: "UZ 18-34 broad",
      campaignId: "120230000000001001",
      campaignName: "App installs - November",
    });
  });

  it("returns nothing for a window with no delivery", () => {
    expect(parseAdInsights({ data: [] })).toEqual({ days: [], ads: [] });
  });

  it("refuses a row covering several days, which would land a week's spend on one day", () => {
    const row = { ad_id: "1", date_start: "2026-11-20", date_stop: "2026-11-26", spend: "9.00" };

    expect(() => parseAdInsights({ data: [row] })).toThrow(ParseError);
  });

  it("refuses an error body rather than reading it as no spend", () => {
    expect(() => parseAdInsights({ error: { message: "Invalid OAuth access token" } })).toThrow(
      ParseError,
    );
  });
});

describe("parseAds", () => {
  it("reads status and the creative's thumbnail, and admits an ad without one", () => {
    const ads = parseAds(json("meta-ads-list.json"));

    expect(ads).toEqual([
      {
        adId: "120230000000000001",
        name: "Reel 07 - teacher explains",
        status: "ACTIVE",
        thumbnailUrl: "https://scontent.example/thumb-07.jpg",
        createdAt: "2026-11-18T05:02:11.000Z",
      },
      {
        adId: "120230000000000002",
        name: "Static - price card",
        status: "PAUSED",
        thumbnailUrl: null,
        createdAt: "2026-11-19T03:40:00.000Z",
      },
    ]);
  });
});

describe("parseAdBreakdown", () => {
  it("joins age and gender into one bucket and keeps installs", () => {
    const rows = parseAdBreakdown(json("meta-ads-breakdown-age-gender.json"), "age_gender");

    expect(rows).toEqual([
      {
        date: "2026-11-20",
        breakdown: "age_gender",
        bucket: "18-24/female",
        spend: 1.92,
        impressions: 2804,
        clicks: 51,
        installs: 6,
      },
      {
        date: "2026-11-20",
        breakdown: "age_gender",
        bucket: "25-34/male",
        spend: 1.1,
        impressions: 1990,
        clicks: 30,
        installs: 0,
      },
    ]);
  });

  it("names a placement by platform and position", () => {
    const [row] = parseAdBreakdown(json("meta-ads-breakdown-placement.json"), "placement");

    expect(row.bucket).toBe("instagram/instagram_reels");
    expect(row.installs).toBe(8);
  });

  it("names a region by itself", () => {
    const [row] = parseAdBreakdown(json("meta-ads-breakdown-region.json"), "region");

    expect(row.bucket).toBe("Tashkent");
  });

  it("refuses a row missing the field it was broken down by", () => {
    const row = { date_start: "2026-11-20", date_stop: "2026-11-20", spend: "1.00" };

    expect(() => parseAdBreakdown({ data: [row] }, "region")).toThrow(ParseError);
  });
});

describe("nextPage", () => {
  it("follows Meta's paging link with the token Meta put in it removed", () => {
    const next = nextPage({
      data: [],
      paging: {
        next: "https://graph.facebook.com/v26.0/act_1/insights?access_token=SECRET&after=MgZDZD&limit=500",
      },
    });

    expect(next).not.toBeNull();
    expect(next).not.toContain("SECRET");
    expect(next).toContain("after=MgZDZD");
  });

  it("stops on the last page", () => {
    expect(nextPage(json("meta-ads-insights.json"))).toBeNull();
  });
});
