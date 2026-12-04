/**
 * Meta ads: what the Facebook and Instagram target campaigns spent and bought.
 *
 * Same contract as the other collectors: fetch, validate hard, return typed
 * records, never touch the database. Parsing is split from fetching so every
 * parser is tested against a saved payload with no network.
 *
 * Read through the Marketing API with a system user's token that holds only
 * ads_read. Three properties of this API shape the code:
 *
 * 1. Every number arrives as a string, money included ("3.41"). Parsed here,
 *    once, and anything that is not a clean number becomes null rather than a
 *    guess.
 *
 * 2. A metric that is zero is usually left out of the row rather than sent as
 *    "0". So a missing install action on a reported day means no installs, but
 *    a missing video field means the ad has no video, which is a different
 *    thing and is stored as null.
 *
 * 3. Installs are reported under more than one action type for the same
 *    people. They are never summed: the broadest type present wins.
 */

import { fetchJson } from "./http";
import { isoDate, stripToken } from "./instagram";
import { ParseError } from "./types";

const API = "https://graph.facebook.com/v26.0";

const SOURCE = "meta-ads";

/**
 * Install action types, broadest first. omni_app_install already counts the
 * mobile_app_install people, so the first one present is the answer.
 */
const INSTALL_ACTIONS = ["omni_app_install", "mobile_app_install", "app_install"] as const;

/** The action type Meta files three-second video plays under. */
const VIDEO_VIEW = "video_view";

export interface AdDay {
  adId: string;
  /** YYYY-MM-DD, in the ad account's own timezone. */
  date: string;
  /** In the ad account's currency. */
  spend: number;
  impressions: number | null;
  reach: number | null;
  clicks: number | null;
  linkClicks: number | null;
  installs: number;
  videoPlays3s: number | null;
  thruplays: number | null;
  videoP25: number | null;
  videoP50: number | null;
  videoP75: number | null;
  videoP100: number | null;
}

/** Which campaign an ad belongs to, as the insights rows name it. */
export interface AdIdentity {
  adId: string;
  name: string | null;
  adsetId: string | null;
  adsetName: string | null;
  campaignId: string | null;
  campaignName: string | null;
}

/** What the ads list adds: delivery status and a picture of the creative. */
export interface AdDetails {
  adId: string;
  name: string | null;
  status: string | null;
  /** Meta signs these links and they expire, so they are refreshed every run. */
  thumbnailUrl: string | null;
  createdAt: string | null;
}

export type AdBreakdown = "age_gender" | "region" | "placement";

export const AD_BREAKDOWNS: AdBreakdown[] = ["age_gender", "region", "placement"];

/** The API's own breakdown names, and the row fields that come back for them. */
const BREAKDOWN_FIELDS: Record<AdBreakdown, string[]> = {
  age_gender: ["age", "gender"],
  region: ["region"],
  placement: ["publisher_platform", "platform_position"],
};

export interface AdBreakdownDay {
  date: string;
  breakdown: AdBreakdown;
  /** The breakdown values joined with "/", for example "18-24/female". */
  bucket: string;
  spend: number;
  impressions: number | null;
  clicks: number | null;
  installs: number;
}

// ---------------------------------------------------------------------------
// Number parsing
// ---------------------------------------------------------------------------

/** A whole count, from Meta's string or a number. Anything else is null. */
function count(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** Money as Meta sends it: "3.41", "4", never negative. */
function money(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d+(\.\d+)?$/.test(text)) return null;
  return Math.round(Number(text) * 100) / 100;
}

interface Action {
  action_type?: string;
  value?: unknown;
}

function actionValue(actions: unknown, type: string): number | null {
  if (!Array.isArray(actions)) return null;
  const found = (actions as Action[]).find((action) => action?.action_type === type);
  return found ? count(found.value) : null;
}

/**
 * Installs on a reported row. Zero when none of the install types is present,
 * because Meta omits a zero rather than sending it.
 */
export function installsFrom(actions: unknown): number {
  for (const type of INSTALL_ACTIONS) {
    const value = actionValue(actions, type);
    if (value !== null) return value;
  }
  return 0;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

// ---------------------------------------------------------------------------
// Ad level insights
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

interface Page {
  data?: Row[];
  paging?: { next?: string };
}

function rowsOf(payload: unknown, what: string): Row[] {
  const rows = (payload as Page)?.data;
  if (!Array.isArray(rows)) throw new ParseError(SOURCE, `${what} response has no data array`);
  return rows;
}

/**
 * The day a row describes.
 *
 * A row spanning more than one day means time_increment was dropped
 * somewhere, and storing it under its first day would quietly multiply that
 * day's spend. Loud instead.
 */
function dayOf(row: Row, what: string): string {
  const start = text(row.date_start);
  if (start === null || !/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    throw new ParseError(SOURCE, `${what} row has no date_start`);
  }
  if (row.date_stop !== start) {
    throw new ParseError(SOURCE, `${what} row spans ${start} to ${String(row.date_stop)}`);
  }
  return start;
}

export function parseAdInsights(payload: unknown): { days: AdDay[]; ads: AdIdentity[] } {
  const days: AdDay[] = [];
  const ads = new Map<string, AdIdentity>();

  for (const row of rowsOf(payload, "insights")) {
    const adId = text(row.ad_id);
    if (adId === null) throw new ParseError(SOURCE, "insights row has no ad_id");
    const date = dayOf(row, "insights");

    const spend = money(row.spend);
    if (spend === null) throw new ParseError(SOURCE, `ad ${adId} on ${date} has no spend`);

    days.push({
      adId,
      date,
      spend,
      impressions: count(row.impressions),
      reach: count(row.reach),
      clicks: count(row.clicks),
      linkClicks: count(row.inline_link_clicks),
      installs: installsFrom(row.actions),
      videoPlays3s: actionValue(row.actions, VIDEO_VIEW),
      thruplays: actionValue(row.video_thruplay_watched_actions, VIDEO_VIEW),
      videoP25: actionValue(row.video_p25_watched_actions, VIDEO_VIEW),
      videoP50: actionValue(row.video_p50_watched_actions, VIDEO_VIEW),
      videoP75: actionValue(row.video_p75_watched_actions, VIDEO_VIEW),
      videoP100: actionValue(row.video_p100_watched_actions, VIDEO_VIEW),
    });

    ads.set(adId, {
      adId,
      name: text(row.ad_name),
      adsetId: text(row.adset_id),
      adsetName: text(row.adset_name),
      campaignId: text(row.campaign_id),
      campaignName: text(row.campaign_name),
    });
  }

  return { days, ads: [...ads.values()] };
}

// ---------------------------------------------------------------------------
// The ads list
// ---------------------------------------------------------------------------

/** Meta writes offsets as +0500. Normalised to UTC ISO, or null. */
function instant(value: unknown): string | null {
  const raw = text(value);
  if (raw === null) return null;
  const parsed = new Date(raw.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function parseAds(payload: unknown): AdDetails[] {
  return rowsOf(payload, "ads").map((row) => {
    const adId = text(row.id);
    if (adId === null) throw new ParseError(SOURCE, "ad has no id");
    const creative = row.creative as Row | undefined;

    return {
      adId,
      name: text(row.name),
      status: text(row.effective_status),
      thumbnailUrl: text(creative?.thumbnail_url),
      createdAt: instant(row.created_time),
    };
  });
}

// ---------------------------------------------------------------------------
// Account level breakdowns
// ---------------------------------------------------------------------------

export function parseAdBreakdown(payload: unknown, breakdown: AdBreakdown): AdBreakdownDay[] {
  return rowsOf(payload, breakdown).map((row) => {
    const date = dayOf(row, breakdown);

    const parts = BREAKDOWN_FIELDS[breakdown].map((field) => text(row[field]));
    if (parts.some((part) => part === null)) {
      throw new ParseError(SOURCE, `${breakdown} row on ${date} is missing its bucket`);
    }

    const spend = money(row.spend);
    if (spend === null) throw new ParseError(SOURCE, `${breakdown} row on ${date} has no spend`);

    return {
      date,
      breakdown,
      bucket: parts.join("/"),
      spend,
      impressions: count(row.impressions),
      clicks: count(row.clicks),
      installs: installsFrom(row.actions),
    };
  });
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/**
 * The token travels in a header, never in the URL, for the reason spelled out
 * in instagram.ts: a failed request's URL is written to collector_runs, which
 * every signed-in department can read.
 */
const authHeaders = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
});

function endpoint(path: string, params: Record<string, string>): string {
  const url = new URL(`${API}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

/** A time_range. Meta reads the two dates in the ad account's own timezone. */
const timeRange = (since: Date, until: Date): string =>
  JSON.stringify({ since: isoDate(since), until: isoDate(until) });

/**
 * The next page's URL, or null on the last page.
 *
 * Meta writes the live access token into its own paging.next link. Following
 * it as given would put the credential in a URL, which is the one place it
 * must never be, so it is stripped here and travels in the header instead.
 */
export function nextPage(payload: unknown): string | null {
  const next = (payload as Page)?.paging?.next;
  return typeof next === "string" && next.length > 0 ? stripToken(next) : null;
}

/**
 * Every page of a list, following paging.next with its embedded token removed.
 * The page cap is a backstop against a cursor that never ends, not a limit
 * anyone should reach on an account this size.
 */
async function allPages(token: string, first: string, what: string): Promise<Row[]> {
  const rows: Row[] = [];
  let url: string | null = first;
  let pages = 0;

  while (url !== null) {
    if (pages >= 50) throw new ParseError(SOURCE, `${what} paged past 50 pages`);
    const payload: Page | null = await fetchJson<Page>(url, {}, authHeaders(token));
    if (payload === null) throw new ParseError(SOURCE, `empty ${what} response`);
    rows.push(...rowsOf(payload, what));
    url = nextPage(payload);
    pages += 1;
  }

  return rows;
}

const INSIGHT_FIELDS = [
  "ad_id",
  "ad_name",
  "adset_id",
  "adset_name",
  "campaign_id",
  "campaign_name",
  "spend",
  "impressions",
  "reach",
  "clicks",
  "inline_link_clicks",
  "actions",
  "video_thruplay_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p100_watched_actions",
].join(",");

/** One row per ad per day across the window, both ends included. */
export async function fetchAdInsights(
  token: string,
  accountId: string,
  since: Date,
  until: Date,
): Promise<{ days: AdDay[]; ads: AdIdentity[] }> {
  const rows = await allPages(
    token,
    endpoint(`/act_${accountId}/insights`, {
      level: "ad",
      time_increment: "1",
      time_range: timeRange(since, until),
      fields: INSIGHT_FIELDS,
      limit: "500",
    }),
    "insights",
  );
  return parseAdInsights({ data: rows });
}

/** Every ad in the account, paused and archived ones included. */
export async function fetchAds(token: string, accountId: string): Promise<AdDetails[]> {
  const rows = await allPages(
    token,
    endpoint(`/act_${accountId}/ads`, {
      fields: "id,name,effective_status,created_time,creative{thumbnail_url}",
      effective_status: JSON.stringify([
        "ACTIVE",
        "PAUSED",
        "ARCHIVED",
        "CAMPAIGN_PAUSED",
        "ADSET_PAUSED",
        "DISAPPROVED",
        "PENDING_REVIEW",
        "WITH_ISSUES",
      ]),
      limit: "200",
    }),
    "ads",
  );
  return parseAds({ data: rows });
}

/** The whole account split one way, one row per bucket per day. */
export async function fetchAdBreakdown(
  token: string,
  accountId: string,
  breakdown: AdBreakdown,
  since: Date,
  until: Date,
): Promise<AdBreakdownDay[]> {
  const rows = await allPages(
    token,
    endpoint(`/act_${accountId}/insights`, {
      level: "account",
      time_increment: "1",
      time_range: timeRange(since, until),
      breakdowns: BREAKDOWN_FIELDS[breakdown].join(","),
      fields: "spend,impressions,clicks,actions",
      limit: "500",
    }),
    breakdown,
  );
  return parseAdBreakdown({ data: rows }, breakdown);
}

/** Name, currency and timezone, for the live check and the setup notice. */
export async function fetchAdAccount(
  token: string,
  accountId: string,
): Promise<{ name: string | null; currency: string | null; timezone: string | null }> {
  const payload = await fetchJson<Row>(
    endpoint(`/act_${accountId}`, { fields: "name,currency,timezone_name" }),
    {},
    authHeaders(token),
  );
  if (payload === null) throw new ParseError(SOURCE, "empty account response");
  return {
    name: text(payload.name),
    currency: text(payload.currency),
    timezone: text(payload.timezone_name),
  };
}
