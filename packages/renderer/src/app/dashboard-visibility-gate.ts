import type { DashboardPanelDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ScreenParams } from "./dashboard-panel-payload.ts";

export type VisibilityGate = {
  readonly key: string;
  readonly query: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

export const NO_GATE_PAYLOAD: Readonly<Record<string, unknown>> = {};

export function visibilityGate(
  query: string,
  payload: Readonly<Record<string, unknown>>,
): VisibilityGate {
  return { key: `${query}|${JSON.stringify(payload)}`, query, payload };
}

// Embedded screens carry no screen filter; in-grid panels pass the filter
// (unless ignoreScreenFilter, never for a stat-group) and the time range.
export function panelVisibilityGate(
  panel: DashboardPanelDefinition,
  screenParams: ScreenParams,
): VisibilityGate | undefined {
  if (panel.visibleWhen === undefined) return undefined;
  if (panel.kind === "screen") return visibilityGate(panel.visibleWhen.query, NO_GATE_PAYLOAD);
  const dropsFilter =
    panel.kind !== "stat-group" && panel.kind !== "custom" && panel.ignoreScreenFilter === true;
  return visibilityGate(panel.visibleWhen.query, {
    ...(dropsFilter ? {} : screenParams.filterParams),
    ...screenParams.rangeParams,
    ...screenParams.recordParams,
  });
}
