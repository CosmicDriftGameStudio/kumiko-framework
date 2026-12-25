import { normalizeListColumn } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type {
  DashboardCustomPanel,
  DashboardPanelDefinition,
  DashboardScreenPanel,
  DashboardStatGroupPanel,
  DashboardTextBlock,
  DashboardTextPanel,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateListRowGuidance } from "./list-row-guidance.ts";
import { screenPlace } from "./place.ts";
import { isRowClickAction } from "./screens-actions.ts";
import { validateDashboardChartDisplay } from "./screens-dashboard-chart.ts";
import {
  validateDashboardPanelLink,
  validateListRowLinkTarget,
} from "./screens-dashboard-links.ts";
import { validateListRowLinkShape } from "./screens-dashboard-narrow.ts";
import {
  STAT_VALUE_FORMATS,
  validateDashboardPanelSpan,
  validateDashboardPanelVisibleWhen,
  validateDashboardValueFormat,
  validateStatIconKey,
} from "./screens-dashboard-panel-options.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import { listActionSite, validateListActionTargets } from "./screens-list-actions.ts";
import { validateColumnRendererForm } from "./screens-lists.ts";
import {
  assertRefTargetRegistered,
  findScreenByQn,
  resolveScreenTargetQn,
  type ScreenSite,
} from "./screens-nav-targets.ts";

export function validateDashboardTextPanel(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  panel: DashboardTextPanel,
): void {
  const { featureName } = site;
  const context = `${site.where} text-panel "${panel.id}"`;
  const blocks = panel.blocks ?? [];
  if (panel.query === "") {
    throw bootRuleError(DASHBOARD_RULES.panelQueryEmpty, {
      message: `${context} has an empty query. Set query to a registered query name or remove it.`,
    });
  }
  if (blocks.length === 0 && panel.query === undefined) {
    throw bootRuleError(DASHBOARD_RULES.textPanelEmpty, {
      message: `${context} has no blocks and no query. Add at least one block or set query.`,
    });
  }
  validateDashboardPanelSpan(`${site.where} panel "${panel.id}"`, panel);
  validateDashboardPanelVisibleWhen(context, panel.visibleWhen);
  for (const block of [...blocks, ...(panel.narrowBlocks ?? [])]) {
    if (block.kind === "list" && block.items.length === 0) {
      throw bootRuleError(DASHBOARD_RULES.textListBlockEmpty, {
        message: `${context} has a list block without items. Add items or remove the block.`,
      });
    }
    if (block.kind === "link")
      validateDashboardTextLinkBlock(context, block, featureName, ctx.featureMap);
  }
}

function validateDashboardTextLinkBlock(
  context: string,
  block: Extract<DashboardTextBlock, { readonly kind: "link" }>,
  featureName: string,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const targetQn = resolveScreenTargetQn(featureName, block.screen);
  if (findScreenByQn(featureMap, targetQn) === undefined) {
    throw bootRuleError(DASHBOARD_RULES.textLinkUnresolved, {
      message:
        `${context} link block screen "${block.screen}" does not resolve to a registered screen ` +
        `(checked "${targetQn}"). Use a same-feature short id or a cross-feature QN "<feature>:screen:<id>".`,
    });
  }
  if (block.roles?.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.textLinkRolesEmpty, {
      message:
        `${context} link block "${block.screen}" has an empty roles list, which would hide it from everyone. ` +
        `List the roles or omit roles.`,
    });
  }
}

export function validateDashboardCustomPanel(
  featureName: string,
  screenId: string,
  panel: DashboardCustomPanel,
): void {
  const where = `${screenPlace(featureName, screenId)} (dashboard)`;
  const context = `${where} custom-panel "${panel.id}"`;
  if (panel.component.react === undefined && panel.component.native === undefined) {
    throw bootRuleError(DASHBOARD_RULES.customPanelNoComponent, {
      message: `${context} has no component — declare a react/native component marker.`,
    });
  }
  validateDashboardPanelSpan(`${where} panel "${panel.id}"`, panel);
  validateDashboardPanelVisibleWhen(context, panel.visibleWhen);
}

type DashboardQueryPanel = Exclude<
  DashboardPanelDefinition,
  DashboardStatGroupPanel | DashboardCustomPanel | DashboardScreenPanel | DashboardTextPanel
>;

export function validateDashboardQueryPanel(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  panel: DashboardQueryPanel,
): void {
  const { where } = site;
  const panelWhere = `${where} panel "${panel.id}"`;
  if (!panel.query || typeof panel.query !== "string") {
    throw bootRuleError(DASHBOARD_RULES.panelQueryEmpty, {
      message: `${panelWhere} has empty or non-string query. Set query to a registered query name.`,
    });
  }
  validateDashboardPanelSpan(panelWhere, panel);
  if (panel.kind === "stat") validateStatPanel(where, panel);
  validateDashboardPanelVisibleWhen(panelWhere, panel.visibleWhen);
  if (panel.kind === "chart") validateDashboardChartDisplay(site, panel);
  if (panel.kind === "list") validateListPanel(ctx, site, panel);
}

function validateStatPanel(
  where: string,
  panel: Extract<DashboardQueryPanel, { readonly kind: "stat" }>,
): void {
  if (panel.valueField.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.statValueFieldEmpty, {
      message: `${where} stat-panel "${panel.id}" has empty valueField. Set valueField to a field of the query result.`,
    });
  }
  validateStatIconKey(`${where} stat "${panel.id}"`, panel.iconKey);
  validateDashboardValueFormat(
    `${where} panel "${panel.id}"`,
    panel.valueFormat,
    STAT_VALUE_FORMATS,
  );
}

function validateListPanelRowActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  panel: Extract<DashboardQueryPanel, { readonly kind: "list" }>,
): void {
  const listSite = listActionSite(
    site,
    undefined,
    `Screen "${site.screenId}" (dashboard) list-panel "${panel.id}"`,
  );
  for (const action of panel.rowActions ?? []) {
    if (isRowClickAction(action)) {
      throw bootRuleError(DASHBOARD_RULES.actionRowClick, {
        message: `${site.where} list-panel "${panel.id}" rowAction "${action.id}" sets rowClick: true — link the rows with rowLink instead.`,
      });
    }
    validateListActionTargets(ctx, listSite, action, { actionLabel: "rowAction" });
  }
}

function validateListPanel(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  panel: Extract<DashboardQueryPanel, { readonly kind: "list" }>,
): void {
  const { featureName } = site;
  const { featureMap } = ctx;
  validateListPanelRowActions(ctx, site, panel);
  const context = `${site.where} list-panel "${panel.id}"`;
  validateStatIconKey(`${site.where} list "${panel.id}"`, panel.iconKey);
  validateDashboardPanelLink(`${context} footerLink`, panel.footerLink, featureName, featureMap);
  validateListRowLinkTarget(`${context} rowLink`, panel.rowLink, featureName, featureMap);
  validateListRowLinkShape(context, panel);
  if (panel.columns.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.listPanelColumnsEmpty, {
      message: `${context} has an empty columns list. Add at least one column.`,
    });
  }
  validateListRowGuidance(site, panel, undefined, panel.id);
  for (const column of panel.columns.map(normalizeListColumn)) {
    validateColumnRendererForm(site, column);
    if (column.refEntity !== undefined) {
      assertRefTargetRegistered(
        context,
        `column "${column.field}" (refEntity)`,
        column.refEntity,
        featureName,
        featureMap,
      );
    }
  }
}
