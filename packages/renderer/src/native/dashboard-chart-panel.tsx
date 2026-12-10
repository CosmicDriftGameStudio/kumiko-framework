import type { DashboardChartPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { View } from "react-native";
import { panelPayload, type ScreenParams } from "../app/dashboard-panel-payload.ts";
import type { Translate } from "../headless/index.ts";
import { NativeChart } from "./chart.tsx";
import { DashboardGroup, PanelError } from "./dashboard-panel-rows.tsx";
import { useDashboardQuery } from "./dashboard-queries.tsx";

export function ChartPanel({
  panel,
  screenParams,
  translate,
}: {
  readonly panel: DashboardChartPanel;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const { data, error, refetch } = useDashboardQuery<unknown>(
    panel.query,
    panelPayload(panel, screenParams),
    { ...(panel.resultField !== undefined && { resultField: panel.resultField }) },
  );
  const title = translate(panel.label);
  if (error !== null) {
    return (
      <PanelError panelId={panel.id} label={title} error={error} onRetry={() => void refetch()} />
    );
  }
  if (data === null) return null;
  return (
    <DashboardGroup title={title} testId={`dashboard-panel-${panel.id}`}>
      <View style={{ padding: 16 }}>
        <NativeChart
          spec={panel}
          data={data}
          label={title}
          testId={`dashboard-chart-${panel.id}`}
        />
      </View>
    </DashboardGroup>
  );
}
