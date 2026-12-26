import type { DashboardScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateDashboardScreenPanel } from "./screens-dashboard-embedded.ts";
import {
  validateDashboardLayout,
  validateDashboardPanelNarrow,
} from "./screens-dashboard-narrow.ts";
import {
  validateDashboardCustomPanel,
  validateDashboardQueryPanel,
  validateDashboardTextPanel,
} from "./screens-dashboard-panels.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import { validateDashboardStatGroupPanel } from "./screens-dashboard-stat-group.ts";
import {
  validateDashboardFilterDefinition,
  validateDashboardTimeRange,
} from "./screens-dashboard-url-inputs.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

// Panel-driven, no entity — structural checks (unique panel ids, non-empty
// queries/columns/valueField); the query contracts (stat record, points
// envelope, paged rows) are resolved at render time.
export function validateDashboardScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  screen: DashboardScreenDefinition,
): void {
  if (screen.panels.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.emptyPanels, {
      message: `${site.where} has an empty panels list — declare at least one panel.`,
    });
  }
  validateDashboardLayout(site, screen);
  validateHeaderSubtitle(site, screen);
  validateDashboardPanels(ctx, site, screen);
  if (screen.filter !== undefined) {
    validateDashboardFilterDefinition(site, screen.filter);
  }
  if (screen.timeRange !== undefined) {
    validateDashboardTimeRange(site, screen.timeRange, screen.filter?.id);
  }
}

function validateHeaderSubtitle(
  site: ScreenSite<"dashboard">,
  screen: DashboardScreenDefinition,
): void {
  const subtitle = screen.headerSubtitle;
  const isComplete = subtitle?.query && subtitle.field;
  if (subtitle !== undefined && !isComplete) {
    throw bootRuleError(DASHBOARD_RULES.headerSubtitleIncomplete, {
      message: `${site.where} headerSubtitle needs a non-empty query and field. Set both.`,
    });
  }
}

function validateDashboardPanels(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  screen: DashboardScreenDefinition,
): void {
  const { featureName, screenId } = site;
  const panelIds = new Set<string>();
  const addPanelId = (id: string, context: string): void => {
    if (panelIds.has(id)) {
      throw bootRuleError(DASHBOARD_RULES.duplicatePanelId, {
        message: `${site.where} has duplicate panel id "${id}" (${context}). Give each panel a unique id.`,
      });
    }
    panelIds.add(id);
  };
  const headedRows = new Set(
    screen.panels.flatMap((panel) =>
      panel.kind === "screen" && panel.collapsed?.actionLabel !== undefined
        ? [panel.collapsed.row]
        : [],
    ),
  );
  for (const panel of screen.panels) {
    addPanelId(panel.id, panel.kind);
    const row =
      panel.kind === "screen" || panel.kind === "custom" ? panel.collapsed?.row : undefined;
    if (row !== undefined && !headedRows.has(row)) {
      throw bootRuleError(DASHBOARD_RULES.panelRowWithoutHead, {
        message: `${site.where} panel "${panel.id}" folds into row "${row}", which no screen panel heads. Give one screen panel of the row an actionLabel.`,
      });
    }
    validateDashboardPanelNarrow(site, panel);
    switch (panel.kind) {
      case "stat-group":
        validateDashboardStatGroupPanel(ctx, site, panel, addPanelId);
        break;
      case "custom":
        validateDashboardCustomPanel(featureName, screenId, panel);
        break;
      case "screen": {
        const hasRecord = screen.record !== undefined;
        validateDashboardScreenPanel(featureName, screenId, panel, ctx.featureMap, hasRecord);
        break;
      }
      case "text":
        validateDashboardTextPanel(ctx, site, panel);
        break;
      default:
        validateDashboardQueryPanel(ctx, site, panel);
    }
  }
}
