/**
 * Meta ads parsers.
 *
 * The fixtures are real Graph API v26.0 responses from the Ustoz AI ad account,
 * captured on 2026-12-05 with the access token removed. The breakdown fixtures
 * keep only 2026-11-28's rows. Cases the account has not produced yet (an ad
 * with no installs or no video) are small inline rows of the same shape.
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

    expect(days).toHaveLength(4);
    expect(days[0]).toEqual({
      adId: "120256883011780226",
      date: "2026-11-28",
      spend: 13.28,
      impressions: 21360,
      reach: 16620,
      clicks: 223,
      linkClicks: 164,
      installs: 17,
      videoPlays3s: 2389,
      thruplays: 425,
      videoP25: 883,
      videoP50: 482,
      videoP75: 287,
      videoP100: 184,
    });
  });

  it("adds up to the account's spend and installs for the window", () => {
    const { days } = parseAdInsights(json("meta-ads-insights.json"));

    expect(days.reduce((sum, d) => sum + d.spend, 0)).toBeCloseTo(21.36, 2);
    expect(days.reduce((sum, d) => sum + d.installs, 0)).toBe(30);
  });

  it("counts an image ad's missing installs as zero and its missing video as unknown", () => {
    const row = {
      ad_id: "1",
      date_start: "2026-11-28",
      date_stop: "2026-11-28",
      spend: "0.87",
      impressions: "140",
      actions: [{ action_type: "link_click", value: "3" }],
    };
    const [still] = parseAdInsights({ data: [row] }).days;

    expect(still.installs).toBe(0);
    expect(still.videoPlays3s).toBeNull();
    expect(still.thruplays).toBeNull();
    expect(still.spend).toBe(0.87);
  });

  it("names each ad and its campaign once, however many days it ran", () => {
    const { ads } = parseAdInsights(json("meta-ads-insights.json"));

    expect(ads).toEqual([
      {
        adId: "120256883011780226",
        name: "New App promotion Ad",
        adsetId: "120256883011790226",
        adsetName: "New App promotion Ad Set",
        campaignId: "120256883011750226",
        campaignName: "New App promotion Campaign - Copy 2",
      },
    ]);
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
  it("reads every ad, paused and archived ones included, with status and thumbnail", () => {
    const ads = parseAds(json("meta-ads-list.json"));

    expect(ads).toHaveLength(19);
    expect(ads[0]).toMatchObject({
      adId: "120256883011780226",
      name: "New App promotion Ad",
      status: "ACTIVE",
      createdAt: "2026-11-28T05:39:52.000Z",
    });
    expect(ads[0].thumbnailUrl).toMatch(/^https:\/\/scontent/);
    expect(ads.at(-1)).toMatchObject({ status: "ARCHIVED", createdAt: "2026-04-08T09:26:02.000Z" });
  });

  it("admits an ad without a thumbnail", () => {
    const [ad] = parseAds({ data: [{ id: "1", name: "Static", effective_status: "PAUSED" }] });

    expect(ad.thumbnailUrl).toBeNull();
  });
});

describe("parseAdBreakdown", () => {
  it("joins age and gender into one bucket and keeps installs", () => {
    const rows = parseAdBreakdown(json("meta-ads-breakdown-age-gender.json"), "age_gender");

    expect(rows).toHaveLength(18);
    expect(rows.slice(0, 2)).toEqual([
      {
        date: "2026-11-28",
        breakdown: "age_gender",
        bucket: "18-24/female",
        spend: 1.35,
        impressions: 2221,
        clicks: 11,
        installs: 0,
      },
      {
        date: "2026-11-28",
        breakdown: "age_gender",
        bucket: "18-24/male",
        spend: 5.99,
        impressions: 12074,
        clicks: 74,
        installs: 11,
      },
    ]);
  });

  it("names a placement by platform and position", () => {
    const rows = parseAdBreakdown(json("meta-ads-breakdown-placement.json"), "placement");
    const reels = rows.find((row) => row.bucket === "instagram/instagram_reels");

    expect(reels).toMatchObject({ spend: 9.85, installs: 15 });
  });

  it("names a region by itself, and takes mobile installs where Meta sends no broader count", () => {
    const [row] = parseAdBreakdown(json("meta-ads-breakdown-region.json"), "region");

    expect(row).toMatchObject({ bucket: "Andijan Region", installs: 1 });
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
