import type { DashboardStatGroupPanel } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateDashboardPanelLink } from "./screens-dashboard-links.ts";
import {
  type DashboardHostScreenKind,
  STAT_VALUE_FORMATS,
  validateDashboardPanelSpan,
  validateDashboardPanelVisibleWhen,
  validateDashboardValueFormat,
  validateStatIconKey,
} from "./screens-dashboard-panel-options.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

export function validateDashboardStatGroupPanel(
  ctx: ScreenValidationContext,
  site: ScreenSite<DashboardHostScreenKind>,
  panel: DashboardStatGroupPanel,
  addPanelId: (id: string, context: string) => void,
): void {
  const { featureName } = site;
  const { where } = site;
  const context = `${where} stat-group "${panel.id}"`;
  validateDashboardPanelLink(`${context} link`, panel.link, featureName, ctx.featureMap);
  validateStatIconKey(context, panel.iconKey);
  validateStatGroupChrome(context, panel);
  validateDashboardPanelSpan(`${where} panel "${panel.id}"`, panel);
  validateDashboardPanelVisibleWhen(context, panel.visibleWhen);
  for (const stat of panel.stats) {
    addPanelId(stat.id, "stat-group child");
    validateStatGroupChild(where, context, stat);
  }
}

function validateStatGroupChrome(context: string, panel: DashboardStatGroupPanel): void {
  if (panel.stats.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.statGroupEmpty, {
      message: `${context} has an empty stats list. Add at least one stat.`,
    });
  }
  if (panel.subtitle !== undefined && panel.label === undefined) {
    throw bootRuleError(DASHBOARD_RULES.statGroupSubtitleWithoutLabel, {
      message: `${context} sets subtitle without label — an unlabeled group renders as a KPI strip without a header. Set a label or remove subtitle.`,
    });
  }
  if (panel.framed === false && !canDrawUnframed(panel)) {
    throw bootRuleError(DASHBOARD_RULES.statGroupUnframedChrome, {
      message: `${context} sets framed: false — it needs layout "cards" and no label, subtitle or link, which an unframed group has no place to draw. Adjust them or remove framed.`,
    });
  }
}

function canDrawUnframed(panel: DashboardStatGroupPanel): boolean {
  const headerParts = [panel.label, panel.subtitle, panel.link];
  return panel.layout === "cards" && headerParts.every((part) => part === undefined);
}

function validateStatGroupChild(
  where: string,
  context: string,
  stat: DashboardStatGroupPanel["stats"][number],
): void {
  if (stat.visibleWhen !== undefined) {
    throw bootRuleError(DASHBOARD_RULES.statGroupChildVisibleWhen, {
      message: `${context} child "${stat.id}" sets visibleWhen — gate the whole group instead; a hidden cell would leave a gap in the strip.`,
    });
  }
  if (!stat.query || typeof stat.query !== "string") {
    throw bootRuleError(DASHBOARD_RULES.panelQueryEmpty, {
      message: `${context} child "${stat.id}" has empty or non-string query. Set query to a registered query name.`,
    });
  }
  if (stat.valueField.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.statValueFieldEmpty, {
      message: `${context} child "${stat.id}" has empty valueField. Set valueField to a field of the query result.`,
    });
  }
  validateStatIconKey(`${where} stat "${stat.id}"`, stat.iconKey);
  validateDashboardValueFormat(`${where} panel "${stat.id}"`, stat.valueFormat, STAT_VALUE_FORMATS);
}
