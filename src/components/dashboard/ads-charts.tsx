"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatDay } from "@/lib/format";

/**
 * Ad spend beside what it bought, as two charts on one shared date axis.
 *
 * Two charts rather than one with a second y axis. Dollars and downloads have
 * no common scale, and on a dual-axis chart the place the lines cross is an
 * artefact of how the two axes were stretched, which is exactly the reading
 * someone would take away from it. The lower chart holds two counts of the same
 * thing, installs, so those two do share an axis honestly.
 */

export interface AdsChartPoint {
  date: string;
  spend: number;
  /** Installs Meta credits to the ads that day. */
  installs: number;
  /** Every new download both stores reported that day, ads or not. Null when unknown. */
  downloads: number | null;
}

const spendConfig = {
  spend: { label: "Spend", color: "var(--chart-line)" },
} satisfies ChartConfig;

const installConfig = {
  downloads: { label: "All new downloads", color: "var(--chart-line-secondary)" },
  installs: { label: "Installs from ads", color: "var(--chart-line)" },
} satisfies ChartConfig;

const usd = (value: number) =>
  `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;

export function AdsCharts({ points }: { points: AdsChartPoint[] }) {
  if (points.length < 2) {
    return <p className="text-muted-foreground py-12 text-sm">Not enough days yet.</p>;
  }

  const xAxis = (
    <XAxis
      dataKey="date"
      tickLine={false}
      axisLine={false}
      tickMargin={8}
      minTickGap={40}
      tickFormatter={formatDay}
    />
  );

  return (
    <div className="space-y-4">
      <div>
        <p className="text-muted-foreground mb-1 text-xs">Spend per day, USD</p>
        <ChartContainer config={spendConfig} className="h-[180px] w-full">
          <BarChart data={points} margin={{ left: 4, right: 12, top: 8, bottom: 4 }}>
            <CartesianGrid vertical={false} strokeOpacity={0.35} />
            {xAxis}
            <YAxis
              tickLine={false}
              axisLine={false}
              width={52}
              tickFormatter={(value: number) => value.toLocaleString("en-US")}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) =>
                    formatDay(payload?.[0]?.payload?.date as string)
                  }
                  formatter={(value) => [usd(Number(value)), " spend"]}
                />
              }
            />
            <Bar dataKey="spend" fill="var(--color-spend)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartContainer>
      </div>

      <div>
        <p className="text-muted-foreground mb-1 text-xs">Installs per day</p>
        <ChartContainer config={installConfig} className="h-[220px] w-full">
          <LineChart data={points} margin={{ left: 4, right: 12, top: 8, bottom: 4 }}>
            <CartesianGrid vertical={false} strokeOpacity={0.35} />
            {xAxis}
            <YAxis
              tickLine={false}
              axisLine={false}
              width={52}
              tickFormatter={(value: number) => value.toLocaleString("en-US")}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) =>
                    formatDay(payload?.[0]?.payload?.date as string)
                  }
                />
              }
            />
            <ChartLegend content={<ChartLegendContent />} />
            <Line
              dataKey="downloads"
              name="All new downloads"
              type="monotone"
              stroke="var(--color-downloads)"
              strokeWidth={2}
              dot={false}
              connectNulls={false}
            />
            <Line
              dataKey="installs"
              name="Installs from ads"
              type="monotone"
              stroke="var(--color-installs)"
              strokeWidth={2}
              dot={false}
            />
          </LineChart>
        </ChartContainer>
      </div>

      <p className="text-muted-foreground text-xs leading-relaxed">
        Installs from ads are what Meta credits to the ads; all new downloads are what
        the App Store and Google Play reported for the whole app. The gap between the
        two lines is people who found the app some other way. Days can sit one apart,
        because Meta and the stores each close a day in their own timezone.
      </p>
    </div>
  );
}
