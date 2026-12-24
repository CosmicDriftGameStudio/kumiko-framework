import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { isListFilterAllowed } from "../../db/entity-field-encryption.ts";
import { rowMetaFieldNames } from "../../db/table-builder.ts";
import { compareByCodepoint } from "../../utils/compare.ts";
import { qualifyEntityName } from "../qualified-name.ts";
import { getAllowedFilterOps, isFieldFilterable } from "../screen-filter-ops.ts";
import { normalizeListColumn } from "../screen-helpers.ts";
import type {
  EntityListScreenDefinition,
  ListRowAction,
  RowAction,
  ToolbarAction,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateCardRoleColumns } from "./card-roles.ts";
import { isSortableSqlDerivedField } from "./derived-sql-fields.ts";
import { validateEntityListAggregateOptions } from "./entity-list-aggregate-options.ts";
import { isSortableRowMetaColumn, LIST_ROW_META_COLUMN_NAMES } from "./entity-list-screens.ts";
import { ENTITY_LIST_RULES } from "./entity-list-screens-rules.ts";
import { validateListBulkActions } from "./list-bulk-actions.ts";
import { validateListRowGuidance, validatePhoneRow } from "./list-row-guidance.ts";
import { validateListTableOptions } from "./list-table-options.ts";
import { validateListToolbarOptions } from "./list-toolbar-options.ts";
import { acceptsRowDecorationField, resolveRowDecorationFields } from "./row-decoration.ts";
import {
  validateActionFieldRefs,
  validateBulkFormVisibleFieldRefs,
} from "./screens-action-field-refs.ts";
import {
  assertWriteHandlerRegistered,
  validateActionIntent,
  validateAtMostOneRowClick,
  validateDrawerTargetAction,
} from "./screens-actions.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import { validateDashboardPanelLink } from "./screens-dashboard-links.ts";
import { validateDashboardPanelVisibleWhen } from "./screens-dashboard-panel-options.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import {
  buildUnknownFieldMessage,
  rejectEmptyColumns,
  rejectNonArrayInFilter,
  resolveScreenEntity,
  type ScreenValidationContext,
  validateListColumnRendering,
} from "./screens-kind-shared.ts";
import { listActionSite, validateListActionTargets } from "./screens-list-actions.ts";
import { resolveScreenTargetQn, type ScreenSite, screenSite } from "./screens-nav-targets.ts";
import { resolveRowActionNavigateTarget } from "./screens-navigate-target.ts";
import { validateRelatedListSection } from "./screens-related-list.ts";

type EntityListFields = {
  readonly entityDef: EntityDefinition;
  readonly fieldNames: ReadonlySet<string>;
  readonly columnFieldNames: ReadonlySet<string>;
  readonly derivedFieldNames: ReadonlySet<string>;
  readonly rowMeta: ReadonlySet<string>;
  readonly entityName: string;
  readonly decoration: ReturnType<typeof resolveRowDecorationFields>;
};

function resolveEntityListFields(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
): EntityListFields {
  const entityName = screen.entity;
  const entityDef = resolveScreenEntity(ctx, site, entityName);
  const fieldNames = new Set(Object.keys(entityDef.fields));
  // List columns and a row action's visible.field may name a read-time derived
  // field (not a stored column). It stays out of `fieldNames`, so filtering,
  // extractors and entityId on it still fail, and only a `sortable` SQL derived
  // field may be the defaultSort (see isSortableSqlDerivedField).
  const derivedFieldNames = new Set(Object.keys(entityDef.derivedFields ?? {}));
  const columnFieldNames = new Set([...fieldNames, ...derivedFieldNames]);
  const rowMeta = rowMetaFieldNames(entityDef.softDelete ?? false);
  const decoration = resolveRowDecorationFields(ctx.featureMap.values(), screen.rowDecoration);
  return {
    entityDef,
    fieldNames,
    columnFieldNames,
    derivedFieldNames,
    rowMeta,
    entityName,
    decoration,
  };
}

// A row-meta column (id/tenantId/version/insertedAt/modifiedAt/...) is a real DB column
// without being a declared entity field (e.g. a SystemAdmin cross-tenant list showing tenantId),
// but computeListViewModel renders only LIST_ROW_META_COLUMN_NAMES, not the wider
// softDelete-aware rowMeta set used for payload/visible refs.
// A virtual column (drawn by a columnRenderer from the row) needs BOTH a label AND a renderer:
// a label alone gives list.ts nothing to draw. A column with neither a real field nor a
// renderer is a typo worth failing the boot.
function isKnownListColumn(
  column: ReturnType<typeof normalizeListColumn>,
  fields: EntityListFields,
): boolean {
  if (fields.columnFieldNames.has(column.field)) return true;
  if (LIST_ROW_META_COLUMN_NAMES.has(column.field)) return true;
  if (acceptsRowDecorationField(fields.decoration, column.field)) return true;
  return column.label !== undefined && column.renderer !== undefined;
}

function validateEntityListColumns(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
): void {
  rejectEmptyColumns(site, screen.columns.length);
  for (const col of screen.columns) {
    const normalized = normalizeListColumn(col);
    if (!isKnownListColumn(normalized, fields)) {
      throw bootRuleError(SCREEN_KIND_RULES.unknownFieldReference, {
        message: buildUnknownFieldMessage(
          site,
          normalized.field,
          screen.entity,
          fields.columnFieldNames,
        ),
      });
    }
    validateListColumnRendering(ctx, site, normalized, fields.entityDef);
  }
}

function validateEntityListDefaultSort(
  site: ScreenSite<"entityList">,
  defaultSort: NonNullable<EntityListScreenDefinition["defaultSort"]>,
  fields: EntityListFields,
): void {
  const sortField = defaultSort.field;
  // skip: insertedAt/modifiedAt are base columns the list handler sorts on directly
  if (isSortableRowMetaColumn(sortField)) return;
  const sortsOnDerived = isSortableSqlDerivedField(fields.entityDef, sortField);
  if (!fields.fieldNames.has(sortField) && !sortsOnDerived) {
    throw bootRuleError(SCREEN_KIND_RULES.defaultSortUnknownField, {
      message:
        `${site.where} defaultSort references unknown ` +
        `field "${sortField}". Known fields: ${[...fields.fieldNames]
          .sort(compareByCodepoint)
          .join(", ")}`,
    });
  }
  // `sortable: true` is required so the UI never sorts on a column that has
  // no server-side DB index or that the schema deliberately keeps unsortable
  // (audit fields, computed values). `sortable` currently
  // exists only on TextFieldDef; the `in` narrowing also permits other
  // field types without an explicit flag, which is acceptable because
  // Number/Date fields are naturally sortable. Authors can mark them
  // sortable when their field type supports it.
  const fieldDef = fields.entityDef.fields[sortField];
  const isSortable =
    sortsOnDerived ||
    (fieldDef !== undefined && "sortable" in fieldDef && fieldDef.sortable === true);
  if (!isSortable) {
    throw bootRuleError(ENTITY_LIST_RULES.defaultSortNotSortable, {
      message:
        `${site.where} defaultSort.field "${sortField}" ` +
        `is not sortable. Set sortable: true on the field definition or pick another field.`,
    });
  }
}

// Screen filters are checked in three layers:
//   1) The field exists on the entity; a typo would otherwise produce an
//      empty list instead of a clear boot failure.
//   2) The field has `filterable: true`, preventing accidental filtering
//      of audit, computed, or encrypted fields.
//   3) The operation matches the field type, so lt/gt on text fields
//      fails at boot instead of causing surprising runtime behavior.
// Additionally, "in" requires a readonly array.
function validateEntityListFilter(
  site: ScreenSite<"entityList">,
  filter: NonNullable<EntityListScreenDefinition["filter"]>,
  fields: EntityListFields,
): void {
  const filterField = filter.field;
  if (!fields.fieldNames.has(filterField)) {
    throw bootRuleError(SCREEN_KIND_RULES.filterUnknownField, {
      message:
        `${site.where} filter references unknown ` +
        `field "${filterField}". Known fields: ${[...fields.fieldNames]
          .sort(compareByCodepoint)
          .join(", ")}`,
    });
  }
  if (!isListFilterAllowed(fields.entityDef, filterField, filter)) {
    throw bootRuleError(SCREEN_KIND_RULES.filterFieldNotAllowed, {
      message:
        `${site.where} filter references field ` +
        `"${filterField}" which is encrypted, personal or secret, so the list handler rejects ` +
        `this filter at runtime. Only op "eq" works on a personal field with find: "exact" or ` +
        `"fuzzy"; otherwise drop the filter or filter on another field.`,
    });
  }
  const fieldDef = fields.entityDef.fields[filterField];
  if (fieldDef !== undefined && !isFieldFilterable(fieldDef)) {
    throw bootRuleError(SCREEN_KIND_RULES.filterFieldNotFilterable, {
      message:
        `${site.where} filter references field ` +
        `"${filterField}" which is not filterable. Set filterable: true on the field ` +
        `definition or pick another field.`,
    });
  }
  if (fieldDef !== undefined) {
    const allowedOps = getAllowedFilterOps(fieldDef);
    if (!allowedOps.includes(filter.op)) {
      throw bootRuleError(SCREEN_KIND_RULES.filterOpNotAllowed, {
        message:
          `${site.where} filter.op ` +
          `"${filter.op}" is not allowed on field "${filterField}" ` +
          `(type "${fieldDef.type}"). Allowed ops: ${allowedOps.join(", ") || "(none)"}.`,
      });
    }
  }
  rejectNonArrayInFilter(site, filter);
}

// The renderer's default-entityId fallback (row["id"]) only fires for a
// same-feature entityEdit target — it can't safely guess the id for a screen
// owned by a different feature. Cross-feature + entityEdit therefore MUST set
// an explicit entityId, or the edit screen silently opens with no entity
// context at runtime. Entity-targets are exempt: the renderer always supplies
// an id for them (explicit entityId, else row["id"]), regardless of which
// feature the resolved detailFor screen belongs to.
function rejectCrossFeatureEditTargetWithoutEntityId(
  site: ScreenSite<"entityList">,
  action: Extract<RowAction, { readonly kind: "navigate" }>,
  target: ReturnType<typeof resolveRowActionNavigateTarget>,
): void {
  // skip: an entity target, or the action names its entityId itself
  if (action.screen === undefined || action.entityId !== undefined) return;
  // skip: only another feature's entityEdit screen cannot take the row's own id
  if (target?.screen.type !== "entityEdit" || target.featureName === site.featureName) return;
  throw bootRuleError(SCREEN_KIND_RULES.crossFeatureEditNeedsEntityId, {
    message:
      `${site.where} rowAction "${action.id}" ` +
      `navigates cross-feature to entityEdit screen "${action.screen}" (feature ` +
      `"${target.featureName}") without an explicit entityId field — the renderer's ` +
      `same-feature row["id"] fallback does not apply across features. Set entityId to ` +
      `the row field that names the target entity's id.`,
  });
}

// Pin rowActions at boot: a navigate target must exist and a writeHandler QN
// must be registered. Typos would otherwise only surface on the first click as
// "Screen not found" or a 404.
function validateEntityListRowAction(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  fields: EntityListFields,
  action: ListRowAction,
): void {
  const { decoration, entityName } = fields;
  validateListActionTargets(
    ctx,
    listActionSite(site, entityName, `Screen "${site.screenId}" (entityList)`),
    action,
    {
      actionLabel: "rowAction",
      onNavigateTarget: (navigateAction, target) =>
        rejectCrossFeatureEditTargetWithoutEntityId(site, navigateAction, target),
    },
  );
  // skip: an undeclared decoration outputSchema leaves the action's field names unpinnable
  if (decoration?.kind === "opaque") return;
  validateActionFieldRefs(
    site,
    { actionKind: "rowAction", actionId: action.id, action },
    decoration === undefined
      ? fields
      : { ...fields, fieldNames: new Set([...fields.fieldNames, ...decoration.names]) },
  );
}

// toolbarActions, analogous to rowActions: misspelled navigate targets and
// unregistered writeHandler QNs fail at boot instead of on the first click.
function validateEntityListToolbarAction(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  fields: EntityListFields,
  action: ToolbarAction,
): void {
  const { screenId } = site;
  const featureName = ctx.feature.name;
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
  if (action.kind === "navigate") {
    const candidateQn = resolveScreenTargetQn(featureName, action.screen);
    if (!ctx.allScreenQns.has(candidateQn) && !ctx.navTargetShortIds.has(action.screen)) {
      throw bootRuleError(SCREEN_ACTION_RULES.navigateTargetUnresolved, {
        message:
          `${site.where} toolbarAction "${action.id}" ` +
          `navigate-target "${action.screen}" does not resolve to a registered screen in any feature. Use "<feature>:screen:<id>" of an existing screen.`,
      });
    }
    if (action.tab !== undefined) {
      resolveRowActionNavigateTarget(ctx, site, "toolbarAction", action);
    }
  } else if (action.kind === "drawer") {
    validateDrawerTargetAction(ctx, site, "toolbarAction", action);
  } else if (action.kind === "writeHandler") {
    assertWriteHandlerRegistered(
      featureName,
      `Screen "${screenId}" (entityList) toolbarAction "${action.id}"`,
      action.handler,
      ctx.allWriteHandlerQns,
    );
  }
  validateActionFieldRefs(
    site,
    { actionKind: "toolbarAction", actionId: action.id, action },
    { fieldNames: fields.fieldNames, rowMeta: fields.rowMeta },
  );
}

function validateBulkFormVisibleRefs(
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
): void {
  for (const bulk of screen.bulkActions ?? []) {
    if (!("screen" in bulk) || bulk.visible === undefined) continue;
    validateBulkFormVisibleFieldRefs(site, { id: bulk.id, visible: bulk.visible }, fields);
  }
}

function validateEntityListExpandableRow(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  expandableRow: NonNullable<EntityListScreenDefinition["expandableRow"]>,
  fields: EntityListFields,
): void {
  validateRelatedListSection(
    ctx,
    listActionSite(
      screenSite(ctx.feature.name, site.screenId, "entityList expandableRow"),
      undefined,
      `Screen "${site.screenId}" (entityList) expandableRow "${expandableRow.title}"`,
    ),
    expandableRow,
  );
  if (expandableRow.arrange !== undefined) {
    assertWriteHandlerRegistered(
      ctx.feature.name,
      `Screen "${site.screenId}" (entityList) expandableRow.arrange`,
      expandableRow.arrange.handler,
      ctx.allWriteHandlerQns,
    );
  }
  // Toolbar actions of the expansion evaluate against the host row.
  for (const action of expandableRow.toolbarActions ?? []) {
    validateActionFieldRefs(
      site,
      { actionKind: "toolbarAction", actionId: action.id, action },
      fields,
    );
  }
}

function validateToolbarOptions(where: string, screen: EntityListScreenDefinition): void {
  if (screen.createPlacement === "toolbar" && screen.allowCreate === false) {
    throw bootRuleError(SCREEN_KIND_RULES.createPlacementWithoutCreate, {
      message: `${where} sets createPlacement "toolbar" with allowCreate: false — there is no create button to place. Remove createPlacement or allowCreate: false.`,
    });
  }
  if (screen.createCap !== undefined && screen.allowCreate === false) {
    throw bootRuleError(SCREEN_KIND_RULES.createCapWithoutCreate, {
      message: `${where} sets createCap "${screen.createCap}" with allowCreate: false — there is no create button to lock. Remove createCap or allowCreate: false.`,
    });
  }
  validateListToolbarOptions(where, screen);
}

function validateTrashOption(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
  entityDef: EntityDefinition,
): void {
  if (screen.trash === undefined) return;
  if (entityDef.softDelete !== true) {
    throw bootRuleError(SCREEN_ACTION_RULES.trashWithoutSoftDelete, {
      message:
        `${site.where} sets trash but entity "${screen.entity}" has no softDelete — there is nothing to ` +
        `list or restore. Set softDelete: true on the entity (it brings the restore verb) or remove trash.`,
    });
  }
  const restoreQn = qualifyEntityName(ctx.feature.name, "write", `${screen.entity}:restore`);
  if (!ctx.allWriteHandlerQns.has(restoreQn)) {
    throw bootRuleError(SCREEN_ACTION_RULES.trashWithoutRestoreHandler, {
      message:
        `${site.where} sets trash but the restore write handler "${restoreQn}" is not registered. ` +
        `Register it with r.writeHandler(defineEntityWriteHandler("${screen.entity}:restore", ...)) ` +
        `or declare the entity via r.crud(...).`,
    });
  }
}

function validateEntityListPaging(
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
): void {
  // Validate pagination, sorting, and search at boot so authoring errors
  // fail before runtime debugging of empty or incorrectly sorted lists.
  if (screen.pageSize !== undefined && screen.pageSize <= 0) {
    throw bootRuleError(SCREEN_KIND_RULES.pageSizeInvalid, {
      message: `${site.where} has pageSize=${screen.pageSize} — ` + `must be a positive integer.`,
    });
  }
  // A drop can target any record of the stored order, so all of them have to be loaded.
  if (screen.expandableRow?.arrange !== undefined && screen.pagination !== false) {
    throw bootRuleError(ENTITY_LIST_RULES.arrangeWithPages, {
      message: `${site.where} sets expandableRow.arrange on a paged list (pagination "${screen.pagination ?? "pages"}") — a row could not be moved past the loaded ones. Set pagination: false or remove arrange.`,
    });
  }
  validateListTableOptions(
    site.where,
    screen.table,
    screen.columns,
    true,
    Object.entries(screen.facets ?? {})
      .filter(([, facet]) => facet !== false)
      .map(([field]) => field),
  );
  validateEntityListAggregateOptions(site.where, screen, fields.entityDef);
  if (screen.defaultSort !== undefined) {
    validateEntityListDefaultSort(site, screen.defaultSort, fields);
  }
}

function validateEntityListCreateScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
): void {
  if (
    screen.createScreen !== undefined &&
    !Object.hasOwn(ctx.feature.screens, screen.createScreen)
  ) {
    throw bootRuleError(SCREEN_KIND_RULES.createScreenUnresolved, {
      message:
        `${site.where} createScreen ` +
        `"${screen.createScreen}" does not resolve to a registered screen in this feature. ` +
        `Known screens in this feature: ${
          Object.keys(ctx.feature.screens).sort(compareByCodepoint).join(", ") || "(none)"
        }.`,
    });
  }
}

function validateEntityListPresentation(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
): void {
  validateToolbarOptions(site.where, screen);
  validateCardRoleColumns(site.where, screen.columns);
  for (const action of [...(screen.rowActions ?? []), ...(screen.toolbarActions ?? [])]) {
    validateActionIntent(site.where, action);
  }
  validateTrashOption(ctx, site, screen, fields.entityDef);
  if (screen.filter !== undefined) {
    validateEntityListFilter(site, screen.filter, fields);
  }
}

function validateEntityListActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
): void {
  const featureName = ctx.feature.name;
  if (screen.rowActions !== undefined) {
    for (const action of screen.rowActions) {
      validateEntityListRowAction(ctx, site, fields, action);
    }
    validateAtMostOneRowClick(site, screen.rowActions);
  }
  validateListBulkActions(ctx, site.where, screen);
  validateDashboardPanelLink(
    `${site.where} notice link`,
    screen.notice?.link,
    featureName,
    ctx.featureMap,
  );
  validateBulkFormVisibleRefs(site, screen, fields);
  for (const action of screen.toolbarActions ?? []) {
    validateEntityListToolbarAction(ctx, site, fields, action);
  }
  if (screen.expandableRow !== undefined) {
    validateEntityListExpandableRow(ctx, site, screen.expandableRow, fields);
  }
}

export function validateEntityListScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityList">,
  screen: EntityListScreenDefinition,
): void {
  const fields = resolveEntityListFields(ctx, site, screen);
  validateEntityListColumns(ctx, site, screen, fields);
  validateListRowGuidance(site, screen, {
    entityName: screen.entity,
    fieldNames: new Set([...fields.columnFieldNames, ...LIST_ROW_META_COLUMN_NAMES]),
    rowDecorationFields: fields.decoration,
  });
  validatePhoneRow(site.where, screen, ctx.feature.name, ctx.featureMap);
  validateEntityListPaging(site, screen, fields);
  validateEntityListCreateScreen(ctx, site, screen);
  validateEntityListPresentation(ctx, site, screen, fields);
  validateEntityListActions(ctx, site, screen, fields);
}
