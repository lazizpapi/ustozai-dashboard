import { AdsCharts, type AdsChartPoint } from "@/components/dashboard/ads-charts";
import { Metric, MetricStrip } from "@/components/dashboard/metric";
import { Empty, PageHeader, Section } from "@/components/dashboard/page-header";
import { SetupNotice } from "@/components/dashboard/setup-notice";
import { load } from "@/app/load";
import { costPer } from "@/lib/ads";
import {
  adsPage,
  androidDailyInstalls,
  iosDailyDownloads,
  type AdsAudienceRow,
} from "@/lib/db/queries";
import { metaAdsProblem } from "@/lib/env";
import { delta, formatDay, formatNumber, formatPercent, NO_VALUE, type Delta } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * What the Facebook and Instagram target ads spent, and what they bought.
 *
 * CEO and Marketing only, enforced by load("/ads") through src/lib/roles.ts
 * before any query runs. Spend stays in the ad account's currency, US dollars,
 * and is never set beside revenue here: that is in som, and comparing the two
 * needs a dated exchange rate this page does not have.
 */

const WINDOW_DAYS = 30;

/** Longer than this since Meta was last read and the daily copy has stopped. */
const STALE_AFTER_HOURS = 48;

const usd = (value: number | null) =>
  value === null
    ? NO_VALUE
    : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const sign = (change: number) => (change >= 0 ? "+" : "-");

/** Spend going up is neither good nor bad, so it is said in words, untinted. */
function spendDelta(current: number, previous: number): Delta {
  if (previous === 0) {
    return { direction: "unknown", magnitude: null, label: "no earlier spend", spanLabel: null };
  }
  const change = current - previous;
  return {
    direction: "unknown",
    magnitude: Math.abs(change),
    label: `${sign(change)}${usd(Math.abs(change))} USD on the ${WINDOW_DAYS} days before`,
    spanLabel: null,
  };
}

/** A cheaper install is the good direction, so the arrow's tint is flipped. */
function costDelta(current: number | null, previous: number | null): Delta {
  if (current === null || previous === null) return delta(null, null);
  if (current === previous) return delta(0, 0);
  const change = current - previous;
  return {
    direction: change < 0 ? "up" : "down",
    magnitude: Math.abs(change),
    label: `${sign(change)}${usd(Math.abs(change))} USD`,
    spanLabel: null,
  };
}

/** A rate's change in percentage points, which is what a reader means by it. */
function pointsDelta(current: number | null, previous: number | null): Delta {
  if (current === null || previous === null) return delta(null, null);
  const change = (current - previous) * 100;
  if (Math.abs(change) < 0.05) return delta(0, 0);
  return {
    direction: change > 0 ? "up" : "down",
    magnitude: Math.abs(change),
    label: `${sign(change)}${Math.abs(change).toFixed(1)} pts`,
    spanLabel: null,
  };
}

const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/** "18-24/female" reads as "18-24 · female", "instagram/instagram_reels" as "Instagram · reels". */
function bucketLabel(bucket: string): string {
  const [first, second] = bucket.split("/");
  if (second === undefined) return first;
  const platform = first.charAt(0).toUpperCase() + first.slice(1);
  const position = second.replace(new RegExp(`^${first}_`), "").replaceAll("_", " ");
  return `${platform} · ${position}`;
}

export default async function AdsPage() {
  const result = await load(async () => {
    const [page, ios, android] = await Promise.all([
      adsPage(WINDOW_DAYS),
      iosDailyDownloads(WINDOW_DAYS + 5),
      androidDailyInstalls(WINDOW_DAYS + 5),
    ]);
    return { page, ios, android };
  }, "/ads");

  if (result.kind === "unconfigured") {
    return <SetupNotice reason="unconfigured" detail={result.detail} />;
  }
  if (result.kind === "no-data") return <SetupNotice reason="no-data" />;

  const { page, ios, android } = result.data;
  const { report, audience, lastReadAt, hoursSinceRead } = page;

  if (lastReadAt === null && report.current.spend === 0 && report.previous.spend === 0) {
    const problem = metaAdsProblem();
    return (
      <div className="space-y-6">
        <PageHeader title="Ads" note="Facebook and Instagram target, from Meta" />
        <Empty>
          {problem
            ? "Meta ads are not connected yet. The page fills the day after a read-only key is added."
            : "Connected. The first figures arrive with the next daily run, around 06:00 Tashkent."}
        </Empty>
      </div>
    );
  }

  const stale = hoursSinceRead === null || hoursSinceRead > STALE_AFTER_HOURS;

  // A total only for days both stores have reported. App Store figures land a
  // day after Play's, and one store alone is not "all new downloads".
  const iosByDate = new Map(ios.map((row) => [row.date, row.downloads]));
  const androidByDate = new Map(android.map((row) => [row.date, row.installs]));
  const points: AdsChartPoint[] = report.daily.map((point) => {
    const apple = iosByDate.get(point.date);
    const play = androidByDate.get(point.date);
    return {
      ...point,
      downloads: apple === undefined || play === undefined ? null : apple + play,
    };
  });

  const { current, previous } = report;
  const cpi = costPer(current.spend, current.installs);
  const previousCpi = costPer(previous.spend, previous.installs);
  const asOf = `to ${formatDay(report.endDate)}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ads"
        note={`Facebook and Instagram target, last ${WINDOW_DAYS} days to ${formatDay(report.endDate)}. Spend in US dollars.`}
      />

      {stale ? (
        <p className="border-delta-down/40 text-delta-down rounded-md border px-4 py-3 text-sm">
          {lastReadAt === null
            ? "Meta has not been read successfully yet."
            : `Meta was last read ${Math.floor(hoursSinceRead! / 24)} days ago.`}{" "}
          The daily copy has stopped, so these figures may be out of date; the IT page shows why.
        </p>
      ) : null}

      <MetricStrip>
        <Metric
          label="Spend"
          value={usd(current.spend)}
          unit="USD"
          change={spendDelta(current.spend, previous.spend)}
          asOf={asOf}
        />
        <Metric
          label="Installs from ads"
          value={formatNumber(current.installs)}
          change={delta(current.installs, previous.installs)}
          detail="as Meta counts them"
        />
        <Metric
          label="Cost per install"
          value={usd(cpi)}
          unit={cpi === null ? undefined : "USD"}
          change={costDelta(cpi, previousCpi)}
        />
        <Metric
          label="Impressions"
          value={formatNumber(current.impressions)}
          change={delta(current.impressions, previous.impressions)}
        />
        <Metric
          label="Click rate"
          value={formatPercent(current.linkClicks, current.impressions)}
          detail="link clicks per impression"
          change={pointsDelta(
            share(current.linkClicks, current.impressions),
            share(previous.linkClicks, previous.impressions),
          )}
        />
      </MetricStrip>

      <Section title="Spend and installs" note={`daily, last ${WINDOW_DAYS} days`}>
        <AdsCharts points={points} />
      </Section>

      <Section
        title="Each ad"
        note={`videos and images, ranked by spend over the same ${WINDOW_DAYS} days`}
        flush
      >
        {report.videos.length === 0 ? (
          <p className="text-muted-foreground px-5 py-8 text-sm">No ad spent in this window.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="text-muted-foreground border-b text-left text-xs">
                <tr>
                  <th className="px-5 py-2 font-medium">Ad</th>
                  <th className="px-3 py-2 text-right font-medium">Spend, USD</th>
                  <th className="px-3 py-2 text-right font-medium">Impressions</th>
                  <th
                    className="px-3 py-2 text-right font-medium"
                    title="Share of impressions that played at least three seconds"
                  >
                    Watched 3s
                  </th>
                  <th
                    className="px-3 py-2 text-right font-medium"
                    title="Of those three-second plays, the share that played to the end"
                  >
                    Watched to end
                  </th>
                  <th className="px-3 py-2 text-right font-medium">Link clicks</th>
                  <th className="px-3 py-2 text-right font-medium">Installs</th>
                  <th className="px-5 py-2 text-right font-medium">Per install</th>
                </tr>
              </thead>
              <tbody>
                {report.videos.map((video) => (
                  <tr key={video.adId} className="border-b last:border-0">
                    <td className="max-w-[22rem] px-5 py-2.5">
                      <span className="flex items-center gap-3">
                        {video.thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- Meta's signed, expiring thumbnail; nothing to optimise or cache
                          <img
                            src={video.thumbnailUrl}
                            alt=""
                            className="bg-muted size-10 shrink-0 rounded object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <span className="bg-muted size-10 shrink-0 rounded" aria-hidden />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate">{video.name ?? `Ad ${video.adId}`}</span>
                          <span className="text-muted-foreground block truncate text-xs">
                            {[video.campaignName, video.status?.toLowerCase().replaceAll("_", " ")]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="tnum px-3 py-2.5 text-right">{usd(video.spend)}</td>
                    <td className="tnum px-3 py-2.5 text-right">{formatNumber(video.impressions)}</td>
                    <td className="tnum px-3 py-2.5 text-right">
                      {formatPercent(video.videoPlays3s, video.impressions)}
                    </td>
                    <td className="tnum px-3 py-2.5 text-right">
                      {formatPercent(video.videoP100, video.videoPlays3s)}
                    </td>
                    <td className="tnum px-3 py-2.5 text-right">{formatNumber(video.linkClicks)}</td>
                    <td className="tnum px-3 py-2.5 text-right">{formatNumber(video.installs)}</td>
                    <td className="tnum px-5 py-2.5 text-right">{usd(video.costPerInstall)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-3">
        <AudienceTable title="Age and gender" rows={audience.age_gender} />
        <AudienceTable title="Region" rows={audience.region} />
        <AudienceTable title="Where it showed" rows={audience.placement} />
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">
        Spend and clicks split cleanly by audience. Installs do not: Apple does not let
        Meta say the age, gender or region of anyone who installed on an iPhone, so the
        installs in these tables are Android only and add up to less than the total above.
      </p>
    </div>
  );
}

function AudienceTable({ title, rows }: { title: string; rows: AdsAudienceRow[] }) {
  const total = rows.reduce((sum, row) => sum + row.spend, 0);

  return (
    <Section title={title} note="share of spend" flush>
      {rows.length === 0 ? (
        <p className="text-muted-foreground px-5 py-8 text-sm">Nothing reported.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-muted-foreground border-b text-left text-xs">
            <tr>
              <th className="px-5 py-2 font-medium">Who</th>
              <th className="px-3 py-2 text-right font-medium">Spend</th>
              <th className="px-3 py-2 text-right font-medium">Click rate</th>
              <th className="px-5 py-2 text-right font-medium">Installs</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 10).map((row) => (
              <tr key={row.bucket} className="border-b last:border-0">
                <td className="px-5 py-2">{bucketLabel(row.bucket)}</td>
                <td className="tnum px-3 py-2 text-right">
                  {formatPercent(row.spend, total)}
                </td>
                <td className="tnum px-3 py-2 text-right">
                  {formatPercent(row.clicks, row.impressions)}
                </td>
                <td className="tnum px-5 py-2 text-right">{formatNumber(row.installs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}
