import { isAuthorizedCron, unauthorized } from "@/lib/cron-auth";
import {
  AD_BREAKDOWNS,
  fetchAdBreakdown,
  fetchAdInsights,
  fetchAds,
} from "@/lib/collectors/meta-ads";
import { startOfUtcDay } from "@/lib/collectors/instagram";
import {
  recordRuns,
  saveMetaAdBreakdowns,
  saveMetaAdDetails,
  saveMetaAds,
  saveMetaAdsDaily,
} from "@/lib/db/persist";
import { metaAdsEnv, metaAdsProblem } from "@/lib/env";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * One-time backfill of Meta ads history.
 *
 * Separate from the daily run like the Instagram backfill: it walks back as
 * far as asked, sends no digest, and touches only the meta_ads* tables. Every
 * write is an upsert, so running it twice, or over a window the daily run
 * already covered, is harmless.
 *
 * Walked backwards in thirty day chunks, each saved before the next is
 * fetched, so a failure halfway keeps everything newer than it. Breakdowns
 * stop at thirteen months, the furthest Meta serves them.
 *
 * Best run locally, as with the Instagram one:
 *
 *   curl -H "Authorization: Bearer $CRON_SECRET" \
 *     "http://localhost:3000/api/cron/backfill-meta-ads?days=90"
 */

const CHUNK_DAYS = 30;

/** Meta keeps ad level totals for 37 months. */
const MAX_DAYS = 1_110;

/** Breakdowns, unlike totals, are only served for 13 months. */
const MAX_BREAKDOWN_DAYS = 390;

const DAY_MS = 86_400_000;

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return unauthorized();

  const config = metaAdsEnv();
  if (!config) {
    return Response.json(
      { ok: false, error: metaAdsProblem() ?? "Meta ads are not configured" },
      { status: 400 },
    );
  }

  const requested = Number(new URL(request.url).searchParams.get("days") ?? 90);
  const days = Number.isFinite(requested)
    ? Math.min(Math.max(Math.trunc(requested), 1), MAX_DAYS)
    : 90;

  const started = Date.now();
  const { token, accountId } = config;
  const yesterday = new Date(startOfUtcDay(new Date()).getTime() - DAY_MS);

  let adDays = 0;
  let breakdownRows = 0;

  try {
    for (let offset = 0; offset < days; offset += CHUNK_DAYS) {
      const until = new Date(yesterday.getTime() - offset * DAY_MS);
      const span = Math.min(CHUNK_DAYS, days - offset);
      const since = new Date(until.getTime() - (span - 1) * DAY_MS);

      const insights = await fetchAdInsights(token, accountId, since, until);
      await saveMetaAds(insights.ads, accountId);
      adDays += await saveMetaAdsDaily(insights.days);

      if (offset < MAX_BREAKDOWN_DAYS) {
        for (const breakdown of AD_BREAKDOWNS) {
          breakdownRows += await saveMetaAdBreakdowns(
            await fetchAdBreakdown(token, accountId, breakdown, since, until),
          );
        }
      }
    }

    const ads = await saveMetaAdDetails(await fetchAds(token, accountId), accountId);

    await recordRuns([
      {
        source: "meta-ads-backfill",
        status: "ok",
        records: adDays + breakdownRows,
        durationMs: Date.now() - started,
      },
    ]);

    return Response.json({ ok: true, requestedDays: days, adDays, breakdownRows, ads });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await recordRuns([
      {
        source: "meta-ads-backfill",
        status: "failed",
        records: adDays + breakdownRows,
        error: message,
        durationMs: Date.now() - started,
      },
    ]);
    return Response.json({ ok: false, error: message, adDays, breakdownRows }, { status: 500 });
  }
}
