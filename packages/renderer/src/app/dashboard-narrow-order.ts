import type { DashboardPanelDefinition } from "@cosmicdrift/kumiko-framework/ui-types";

/** Under sm panels follow `narrowOrder` (default 0); the sort is stable, so equal values keep the declared order. */
export function panelsInNarrowOrder(
  panels: readonly DashboardPanelDefinition[],
  belowSm: boolean,
): readonly DashboardPanelDefinition[] {
  if (!belowSm) return panels;
  // Copy and sort instead of toSorted: Hermes (React Native) has no ES2023 array methods.
  return [...panels].sort((a, b) => (a.narrowOrder ?? 0) - (b.narrowOrder ?? 0));
}
