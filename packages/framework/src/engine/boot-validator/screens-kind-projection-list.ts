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
  resolveRowActionNavigateTarget,
  validateActionIntent,
  validateAtMostOneRowClick,
  validateDrawerTargetAction,
} from "./screens-actions.ts";
import { validateDashboardPanelVisibleWhen } from "./screens-dashboard.ts";
import { validateDashboardPanelLink } from "./screens-dashboard-links.ts";
import {
  listActionContext,
  rejectEmptyColumns,
  rejectMissingQuery,
  rejectNonArrayInFilter,
  type ScreenValidationContext,
  validateListColumnRendering,
} from "./screens-kind-shared.ts";
import { validateListActionTargets, validateListFacets } from "./screens-lists.ts";

function validateProjectionListRowActions(
  ctx: ScreenValidationContext,
  screenId: string,
  rowActions: NonNullable<ProjectionListScreenDefinition["rowActions"]>,
): void {
  const listContext = listActionContext(
    ctx,
    screenId,
    "projectionList",
    undefined,
    `Screen "${screenId}" (projectionList)`,
  );
  for (const action of rowActions) {
    validateListActionTargets(listContext, "rowAction", action);
  }
  validateAtMostOneRowClick(ctx.feature.name, screenId, "projectionList", rowActions);
}

// Plain navigate toolbarActions (no tab) have no boot check yet.
function validateProjectionListToolbarActions(
  ctx: ScreenValidationContext,
  screenId: string,
  toolbarActions: NonNullable<ProjectionListScreenDefinition["toolbarActions"]>,
): void {
  const featureName = ctx.feature.name;
  for (const action of toolbarActions) {
    validateDashboardPanelVisibleWhen(
      `[Feature ${featureName}] Screen "${screenId}" (projectionList) toolbarAction "${action.id}"`,
      action.visibleWhen,
    );
    if (typeof action.disabled === "object") {
      validateDashboardPanelVisibleWhen(
        `[Feature ${featureName}] Screen "${screenId}" (projectionList) toolbarAction "${action.id}" disabled`,
        action.disabled,
      );
    }
    if (action.kind === "drawer") {
      validateDrawerTargetAction(
        featureName,
        screenId,
        "projectionList",
        "toolbarAction",
        action,
        ctx.feature.screens,
      );
    } else if (action.kind === "writeHandler") {
      assertWriteHandlerRegistered(
        featureName,
        `Screen "${screenId}" (projectionList) toolbarAction "${action.id}"`,
        action.handler,
        ctx.allWriteHandlerQns,
      );
    }
    if (action.kind === "navigate" && action.tab !== undefined) {
      resolveRowActionNavigateTarget(
        featureName,
        screenId,
        "projectionList",
        "toolbarAction",
        action,
        ctx.allScreenQns,
        ctx.navTargetShortIds,
        ctx.screensByShortId,
        ctx.detailForScreens,
      );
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
  const fields = [
    { option: "rowLink.screenField", field: rowLink.screenField },
    { option: "rowLink.paramsField", field: rowLink.paramsField },
  ];
  for (const { option, field } of fields) {
    const isMissing = option === "rowLink.screenField" && typeof field !== "string";
    if (isMissing || (field !== undefined && field.trim().length === 0)) {
      throw bootRuleError(LIST_ROW_GUIDANCE_RULES.guidanceFieldEmpty, {
        message: `${where} sets ${option} to ${isMissing ? "nothing" : "an empty string"}. Name the row field holding the value (rowLink needs screenField) or remove rowLink.`,
      });
    }
  }
}

// Query-driven, no entity, so only query + columns are checked (the column
// fields cannot be checked against an entity; they resolve against the
// projection rows at render time).
export function validateProjectionListScreen(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionListScreenDefinition,
): void {
  const featureName = ctx.feature.name;
  rejectMissingQuery(featureName, screenId, "projectionList", screen.query);
  rejectEmptyColumns(featureName, screenId, "projectionList", screen.columns.length);
  for (const col of screen.columns) {
    validateListColumnRendering(ctx, screenId, "projectionList", normalizeListColumn(col));
  }
  validateCardRoleColumns(
    `[Feature ${featureName}] Screen "${screenId}" (projectionList)`,
    screen.columns,
  );
  for (const action of [...(screen.rowActions ?? []), ...(screen.toolbarActions ?? [])]) {
    validateActionIntent(`[Feature ${featureName}] Screen "${screenId}" (projectionList)`, action);
  }
  validateListRowGuidance(featureName, screenId, "projectionList", screen);
  validateProjectionListRowLink(
    `[Feature ${featureName}] Screen "${screenId}" (projectionList)`,
    screen,
  );
  validateListTableOptions(
    `[Feature ${featureName}] Screen "${screenId}" (projectionList)`,
    screen.table,
    screen.columns,
    true,
    screen.facets?.map((facet) => facet.field),
  );
  validateListToolbarOptions(
    `[Feature ${featureName}] Screen "${screenId}" (projectionList)`,
    screen,
  );
  // Screen filter: field existence can't be checked without an entity (columns
  // aren't a complete field inventory of the underlying query), so only the
  // structure is pinned: "in" requires an array.
  if (screen.filter !== undefined) {
    rejectNonArrayInFilter(featureName, screenId, "projectionList", screen.filter);
  }
  if (screen.facets !== undefined) {
    validateListFacets(
      `[Feature ${featureName}] Screen "${screenId}" (projectionList)`,
      screen.facets,
      screen.columns,
      featureName,
      ctx.featureMap,
      false,
    );
  }
  if (screen.rowActions !== undefined) {
    validateProjectionListRowActions(ctx, screenId, screen.rowActions);
  }
  validateListBulkActions(
    `[Feature ${featureName}] Screen "${screenId}" (projectionList)`,
    screen.bulkActions,
    screen.rowActions,
    featureName,
    ctx,
    ctx.featureMap,
  );
  if (screen.toolbarActions !== undefined) {
    validateProjectionListToolbarActions(ctx, screenId, screen.toolbarActions);
  }
  validateDashboardPanelLink(
    `[Feature ${featureName}] Screen "${screenId}" (projectionList) notice link`,
    screen.notice?.link,
    featureName,
    ctx.featureMap,
  );
}
