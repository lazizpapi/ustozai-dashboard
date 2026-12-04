/**
 * Ad spend arithmetic for the Ads page.
 *
 * Pure, so the windowing and the ratios are tested without a database. The
 * caller names the window's last day. It is never taken from the data: Meta
 * sends no row for a day nothing was spent, so "the newest row" would slide
 * the whole window back whenever the ads are paused.
 */

export interface AdDayRow {
  adId: string;
  date: string;
  spend: number;
  impressions: number | null;
  clicks: number | null;
  linkClicks: number | null;
  installs: number;
  videoPlays3s: number | null;
  /** Plays that reached the end of the video. */
  videoP100: number | null;
}

export interface AdInfo {
  name: string | null;
  campaignName: string | null;
  thumbnailUrl: string | null;
  status: string | null;
}

export interface AdsTotals {
  spend: number;
  installs: number;
  impressions: number;
  clicks: number;
  linkClicks: number;
}

export interface AdsVideo extends AdsTotals, AdInfo {
  adId: string;
  costPerInstall: number | null;
  /** Null when the ad has no video at all, as opposed to nobody watching. */
  videoPlays3s: number | null;
  videoP100: number | null;
}

export interface AdsReport {
  /** The window's last day, as the caller asked. */
  endDate: string;
  current: AdsTotals;
  previous: AdsTotals;
  daily: { date: string; spend: number; installs: number }[];
  videos: AdsVideo[];
}

/** Null rather than Infinity or NaN: no installs means no cost per install. */
export function costPer(spend: number, count: number | null): number | null {
  if (count === null || count <= 0) return null;
  return Math.round((spend / count) * 100) / 100;
}

const cents = (value: number) => Math.round(value * 100) / 100;

const DAY_MS = 86_400_000;

const shift = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const emptyTotals = (): AdsTotals => ({
  spend: 0,
  installs: 0,
  impressions: 0,
  clicks: 0,
  linkClicks: 0,
});

/**
 * A missing impression or click count counts as zero here, unlike the video
 * fields. Meta leaves a zero out of the row rather than sending it, and a row
 * only exists for a day the ad delivered, so absent clicks are no clicks.
 */
function add(totals: AdsTotals, row: AdDayRow): void {
  totals.spend = cents(totals.spend + row.spend);
  totals.installs += row.installs;
  totals.impressions += row.impressions ?? 0;
  totals.clicks += row.clicks ?? 0;
  totals.linkClicks += row.linkClicks ?? 0;
}

const sumNullable = (a: number | null, b: number | null): number | null =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

export function summariseAds(
  rows: AdDayRow[],
  ads: Map<string, AdInfo>,
  days: number,
  endDate: string,
): AdsReport {
  const current = emptyTotals();
  const previous = emptyTotals();

  const start = shift(endDate, -(days - 1));
  const previousStart = shift(start, -days);

  const daily = new Map<string, { date: string; spend: number; installs: number }>();
  for (let offset = 0; offset < days; offset += 1) {
    const date = shift(start, offset);
    daily.set(date, { date, spend: 0, installs: 0 });
  }

  const videos = new Map<string, AdsVideo>();

  for (const row of rows) {
    if (row.date < previousStart || row.date > endDate) continue;
    if (row.date < start) {
      add(previous, row);
      continue;
    }

    add(current, row);

    const point = daily.get(row.date)!;
    point.spend = cents(point.spend + row.spend);
    point.installs += row.installs;

    const info = ads.get(row.adId);
    const video = videos.get(row.adId) ?? {
      adId: row.adId,
      name: info?.name ?? null,
      campaignName: info?.campaignName ?? null,
      thumbnailUrl: info?.thumbnailUrl ?? null,
      status: info?.status ?? null,
      ...emptyTotals(),
      costPerInstall: null,
      videoPlays3s: null,
      videoP100: null,
    };
    add(video, row);
    video.videoPlays3s = sumNullable(video.videoPlays3s, row.videoPlays3s);
    video.videoP100 = sumNullable(video.videoP100, row.videoP100);
    videos.set(row.adId, video);
  }

  const ranked = [...videos.values()]
    .map((video) => ({ ...video, costPerInstall: costPer(video.spend, video.installs) }))
    .sort((a, b) => b.spend - a.spend);

  return { endDate, current, previous, daily: [...daily.values()], videos: ranked };
}
