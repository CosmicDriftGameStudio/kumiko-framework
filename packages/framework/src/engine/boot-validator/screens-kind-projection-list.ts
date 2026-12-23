import { normalizeListColumn } from "../screen-helpers.ts";
import type { ProjectionListScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateCardRoleColumns } from "./card-roles.ts";
import { validateListBulkActions } from "./list-bulk-actions.ts";
import { validateListRowGuidance } from "./list-row-guidance.ts";
import { LIST_ROW_GUIDANCE_RULES } from "./list-row-guidance-rules.ts";
import { validateListTableOptions } from "./list-table-options.ts";
import { validateListToolbarOptions } from "./list-toolbar-options.ts";
import {
  assertWriteHandlerRegistered,
  isRowClickAction,
  validateActionIntent,
  validateAtMostOneRowClick,
  validateDrawerTargetAction,
} from "./screens-actions.ts";
import { validateDashboardPanelLink } from "./screens-dashboard-links.ts";
import { validateDashboardPanelVisibleWhen } from "./screens-dashboard-panel-options.ts";
import {
  rejectEmptyColumns,
  rejectMissingQuery,
  rejectNonArrayInFilter,
  type ScreenValidationContext,
  validateListColumnRendering,
} from "./screens-kind-shared.ts";
import { listActionSite, validateListActionTargets } from "./screens-list-actions.ts";
import { validateListFacets } from "./screens-list-facets.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";
import { resolveRowActionNavigateTarget } from "./screens-navigate-target.ts";

function validateProjectionListRowActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionList">,
  rowActions: NonNullable<ProjectionListScreenDefinition["rowActions"]>,
): void {
  const { screenId } = site;
  const listSite = listActionSite(site, undefined, `Screen "${screenId}" (projectionList)`);
  for (const action of rowActions) {
    validateListActionTargets(ctx, listSite, action, { actionLabel: "rowAction" });
  }
  validateAtMostOneRowClick(site, rowActions);
}

// Plain navigate toolbarActions (no tab) have no boot check yet.
function validateProjectionListToolbarActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionList">,
  toolbarActions: NonNullable<ProjectionListScreenDefinition["toolbarActions"]>,
): void {
  const { screenId } = site;
  const featureName = ctx.feature.name;
  for (const action of toolbarActions) {
    validateDashboardPanelVisibleWhen(
      `${site.where} toolbarAction "${action.id}"`,
      action.visibleWhen,
    );
    if (typeof action.disabled === "object") {
      validateDashboardPanelVisibleWhen(
        `${site.where} toolbarAction "${action.id}" disabled`,
        action.disabled,
      );
    }
    if (action.kind === "drawer") {
      validateDrawerTargetAction(ctx, site, "toolbarAction", action);
    } else if (action.kind === "writeHandler") {
      assertWriteHandlerRegistered(
        featureName,
        `Screen "${screenId}" (projectionList) toolbarAction "${action.id}"`,
        action.handler,
        ctx.allWriteHandlerQns,
      );
    }
    if (action.kind === "navigate" && action.tab !== undefined) {
      resolveRowActionNavigateTarget(ctx, site, "toolbarAction", action);
    }
  }
}

function validateProjectionListRowLink(
  where: string,
  screen: ProjectionListScreenDefinition,
): void {
  const { rowLink } = screen;
  if (rowLink === undefined) return;
  if (screen.rowActions?.some(isRowClickAction) === true) {
    throw bootRuleError(LIST_ROW_GUIDANCE_RULES.rowLinkWithRowClickAction, {
      message: `${where} sets rowLink together with a rowAction marked rowClick: true — both claim the click on the row body. Remove rowLink or the rowClick flag.`,
    });
  }
  // An empty name is caught with the other row-guidance fields (listGuidanceFieldRefs).
  if (typeof rowLink.screenField !== "string") {
    throw bootRuleError(LIST_ROW_GUIDANCE_RULES.guidanceFieldEmpty, {
      message: `${where} sets rowLink.screenField to nothing. Name the row field holding the value (rowLink needs screenField) or remove rowLink.`,
    });
  }
}

// Query-driven, no entity, so only query + columns are checked (the column
// fields cannot be checked against an entity; they resolve against the
// projection rows at render time).
export function validateProjectionListScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionList">,
  screen: ProjectionListScreenDefinition,
): void {
  const featureName = ctx.feature.name;
  rejectMissingQuery(site, screen.query);
  rejectEmptyColumns(site, screen.columns.length);
  for (const col of screen.columns) {
    validateListColumnRendering(ctx, site, normalizeListColumn(col));
  }
  validateCardRoleColumns(site.where, screen.columns);
  for (const action of [...(screen.rowActions ?? []), ...(screen.toolbarActions ?? [])]) {
    validateActionIntent(site.where, action);
  }
  validateListRowGuidance(site, screen);
  validateProjectionListRowLink(site.where, screen);
  validateListTableOptions(
    site.where,
    screen.table,
    screen.columns,
    true,
    screen.facets?.map((facet) => facet.field),
  );
  validateListToolbarOptions(site.where, screen);
  // Screen filter: field existence can't be checked without an entity (columns
  // aren't a complete field inventory of the underlying query), so only the
  // structure is pinned: "in" requires an array.
  if (screen.filter !== undefined) {
    rejectNonArrayInFilter(site, screen.filter);
  }
  if (screen.facets !== undefined) {
    const { columns } = screen;
    const { featureMap } = ctx;
    const list = { prefix: site.where, columns, featureName, featureMap, hasRecord: false };
    validateListFacets(list, screen.facets);
  }
  if (screen.rowActions !== undefined) {
    validateProjectionListRowActions(ctx, site, screen.rowActions);
  }
  validateListBulkActions(ctx, site.where, screen);
  if (screen.toolbarActions !== undefined) {
    validateProjectionListToolbarActions(ctx, site, screen.toolbarActions);
  }
  validateDashboardPanelLink(
    `${site.where} notice link`,
    screen.notice?.link,
    featureName,
    ctx.featureMap,
  );
}
