import type { ReactNode } from "react";
import type { ChartProps } from "../../index.ts";
import { useTranslation } from "../../index.ts";
import {
  ChartPlot,
  ChartRangeSwitch,
  isChartDataEmpty,
  isChartEnvelope,
  useChartWindow,
} from "../app/dashboard-chart-panel.tsx";
import { useDashboardFormats } from "../app/dashboard-shared.tsx";
import { EmptyState } from "../widgets/states.tsx";

// A dashboard line panel is a sparkline; a record section carries the chart as its content.
const DETAIL_LINE_CHART_HEIGHT = { narrow: 160, wide: 220 } as const;

export function DefaultChart({ spec, data, label, testId }: ChartProps): ReactNode {
  const translate = useTranslation();
  const formats = useDashboardFormats();
  const chartWindow = useChartWindow(spec, translate);
  if (!isChartEnvelope(data) || isChartDataEmpty(spec, data, label, translate)) {
    return <EmptyState title={translate("kumiko.list.no-entries")} />;
  }
  return (
    <div className="flex flex-col gap-3">
      <ChartRangeSwitch
        window={chartWindow}
        className="self-end max-sm:self-auto"
        label={label}
        testId={testId === undefined ? "chart-range" : `${testId}-range`}
      />
      <ChartPlot
        spec={spec}
        data={data}
        label={label}
        translate={translate}
        formats={formats}
        testId={testId === undefined ? "chart" : `${testId}-plot`}
        chartWindow={chartWindow}
        timeseriesHeight={DETAIL_LINE_CHART_HEIGHT}
      />
    </div>
  );
}
