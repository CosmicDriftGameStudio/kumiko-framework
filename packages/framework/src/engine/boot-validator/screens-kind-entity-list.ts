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
import { validateListRowGuidance } from "./list-row-guidance.ts";
import { validateListTableOptions } from "./list-table-options.ts";
import { validateListToolbarOptions } from "./list-toolbar-options.ts";
import {
  acceptsRowDecorationField,
  type RowDecorationFields,
  resolveRowDecorationFields,
} from "./row-decoration.ts";
import {
  validateActionFieldRefs,
  validateBulkFormVisibleFieldRefs,
} from "./screens-action-field-refs.ts";
import {
  assertWriteHandlerRegistered,
  resolveRowActionNavigateTarget,
  resolveScreenTargetQn,
  validateActionIntent,
  validateAtMostOneRowClick,
  validateDrawerTargetAction,
} from "./screens-actions.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import { validateDashboardPanelVisibleWhen } from "./screens-dashboard.ts";
import { validateDashboardPanelLink } from "./screens-dashboard-links.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import {
  buildUnknownFieldMessage,
  listActionContext,
  rejectEmptyColumns,
  rejectNonArrayInFilter,
  resolveScreenEntity,
  type ScreenValidationContext,
  validateListColumnRendering,
} from "./screens-kind-shared.ts";
import { validateListActionTargets, validateRelatedListSection } from "./screens-lists.ts";

type EntityListFields = {
  readonly entityDef: EntityDefinition;
  readonly fieldNames: ReadonlySet<string>;
  readonly columnFieldNames: ReadonlySet<string>;
  readonly derivedFieldNames: ReadonlySet<string>;
  readonly rowMeta: ReadonlySet<string>;
};

function resolveEntityListFields(
  ctx: ScreenValidationContext,
  screenId: string,
  entityName: string,
): EntityListFields {
  const entityDef = resolveScreenEntity(ctx, screenId, entityName);
  const fieldNames = new Set(Object.keys(entityDef.fields));
  // List columns and a row action's visible.field may name a read-time derived
  // field (not a stored column). It stays out of `fieldNames`, so filtering,
  // extractors and entityId on it still fail, and only a `sortable` SQL derived
  // field may be the defaultSort (see isSortableSqlDerivedField).
  const derivedFieldNames = new Set(Object.keys(entityDef.derivedFields ?? {}));
  const columnFieldNames = new Set([...fieldNames, ...derivedFieldNames]);
  const rowMeta = rowMetaFieldNames(entityDef.softDelete ?? false);
  return { entityDef, fieldNames, columnFieldNames, derivedFieldNames, rowMeta };
}

function validateEntityListColumns(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
  decoration: RowDecorationFields | undefined,
): void {
  const featureName = ctx.feature.name;
  rejectEmptyColumns(featureName, screenId, "entityList", screen.columns.length);
  for (const col of screen.columns) {
    const normalized = normalizeListColumn(col);
    // A row-meta column (id/tenantId/version/insertedAt/modifiedAt/...) is a
    // real DB column without being a declared entity field — e.g. a
    // SystemAdmin cross-tenant list exposing tenantId. Accept it like a
    // regular field name — but only the columns computeListViewModel can
    // actually render (LIST_ROW_META_COLUMN_NAMES), not the wider
    // softDelete-aware rowMeta set used for payload/visible refs.
    //
    // A virtual presentational column (drawn by a columnRenderer component
    // from the row, e.g. tag chips) needs BOTH a label AND a renderer —
    // renderer is what actually makes it "virtual" (label alone still
    // needs list.ts's virtual-branch to have something to draw). A column
    // with neither matching a real field/row-meta column NOR a renderer is
    // a typo worth failing the boot.
    if (
      !fields.columnFieldNames.has(normalized.field) &&
      !LIST_ROW_META_COLUMN_NAMES.has(normalized.field) &&
      !acceptsRowDecorationField(decoration, normalized.field) &&
      !(normalized.label !== undefined && normalized.renderer !== undefined)
    ) {
      throw bootRuleError(SCREEN_KIND_RULES.unknownFieldReference, {
        message: buildUnknownFieldMessage(
          featureName,
          screenId,
          normalized.field,
          screen.entity,
          fields.columnFieldNames,
        ),
      });
    }
    validateListColumnRendering(ctx, screenId, "entityList", normalized, fields.entityDef);
  }
}

function validateEntityListDefaultSort(
  featureName: string,
  screenId: string,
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
        `[Feature ${featureName}] Screen "${screenId}" (entityList) defaultSort references unknown ` +
        `field "${sortField}". Known fields: ${[...fields.fieldNames].sort(compareByCodepoint).join(", ")}`,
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
        `[Feature ${featureName}] Screen "${screenId}" (entityList) defaultSort.field "${sortField}" ` +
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
  featureName: string,
  screenId: string,
  filter: NonNullable<EntityListScreenDefinition["filter"]>,
  fields: EntityListFields,
): void {
  const filterField = filter.field;
  if (!fields.fieldNames.has(filterField)) {
    throw bootRuleError(SCREEN_KIND_RULES.filterUnknownField, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (entityList) filter references unknown ` +
        `field "${filterField}". Known fields: ${[...fields.fieldNames].sort(compareByCodepoint).join(", ")}`,
    });
  }
  if (!isListFilterAllowed(fields.entityDef, filterField, filter)) {
    throw bootRuleError(SCREEN_KIND_RULES.filterFieldNotAllowed, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (entityList) filter references field ` +
        `"${filterField}" which is encrypted, personal or secret, so the list handler rejects ` +
        `this filter at runtime. Only op "eq" works on a personal field with find: "exact" or ` +
        `"fuzzy"; otherwise drop the filter or filter on another field.`,
    });
  }
  const fieldDef = fields.entityDef.fields[filterField];
  if (fieldDef !== undefined && !isFieldFilterable(fieldDef)) {
    throw bootRuleError(SCREEN_KIND_RULES.filterFieldNotFilterable, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (entityList) filter references field ` +
        `"${filterField}" which is not filterable. Set filterable: true on the field ` +
        `definition or pick another field.`,
    });
  }
  if (fieldDef !== undefined) {
    const allowedOps = getAllowedFilterOps(fieldDef);
    if (!allowedOps.includes(filter.op)) {
      throw bootRuleError(SCREEN_KIND_RULES.filterOpNotAllowed, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (entityList) filter.op ` +
          `"${filter.op}" is not allowed on field "${filterField}" ` +
          `(type "${fieldDef.type}"). Allowed ops: ${allowedOps.join(", ") || "(none)"}.`,
      });
    }
  }
  rejectNonArrayInFilter(featureName, screenId, "entityList", filter);
}

// The renderer's default-entityId fallback (row["id"]) only fires for a
// same-feature entityEdit target — it can't safely guess the id for a screen
// owned by a different feature. Cross-feature + entityEdit therefore MUST set
// an explicit entityId, or the edit screen silently opens with no entity
// context at runtime. Entity-targets are exempt: the renderer always supplies
// an id for them (explicit entityId, else row["id"]), regardless of which
// feature the resolved detailFor screen belongs to.
function rejectCrossFeatureEditTargetWithoutEntityId(
  featureName: string,
  screenId: string,
  action: Extract<RowAction, { readonly kind: "navigate" }>,
  target: ReturnType<typeof resolveRowActionNavigateTarget>,
): void {
  if (
    action.screen !== undefined &&
    target !== undefined &&
    target.featureName !== featureName &&
    target.screen.type === "entityEdit" &&
    action.entityId === undefined
  ) {
    throw bootRuleError(SCREEN_KIND_RULES.crossFeatureEditNeedsEntityId, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (entityList) rowAction "${action.id}" ` +
        `navigates cross-feature to entityEdit screen "${action.screen}" (feature ` +
        `"${target.featureName}") without an explicit entityId field — the renderer's ` +
        `same-feature row["id"] fallback does not apply across features. Set entityId to ` +
        `the row field that names the target entity's id.`,
    });
  }
}

// Pin rowActions at boot: a navigate target must exist and a writeHandler QN
// must be registered. Typos would otherwise only surface on the first click as
// "Screen not found" or a 404.
function validateEntityListRowAction(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
  decoration: RowDecorationFields | undefined,
  action: ListRowAction,
): void {
  const featureName = ctx.feature.name;
  validateListActionTargets(
    listActionContext(
      ctx,
      screenId,
      "entityList",
      screen.entity,
      `Screen "${screenId}" (entityList)`,
    ),
    "rowAction",
    action,
    (navigateAction, target) =>
      rejectCrossFeatureEditTargetWithoutEntityId(featureName, screenId, navigateAction, target),
  );
  // skip: an undeclared decoration outputSchema leaves the action's field names unpinnable
  if (decoration?.kind === "opaque") return;
  validateActionFieldRefs(
    featureName,
    screenId,
    "rowAction",
    action.id,
    action,
    decoration === undefined
      ? fields.fieldNames
      : new Set([...fields.fieldNames, ...decoration.names]),
    fields.rowMeta,
    fields.derivedFieldNames,
  );
}

// toolbarActions, analogous to rowActions: misspelled navigate targets and
// unregistered writeHandler QNs fail at boot instead of on the first click.
function validateEntityListToolbarAction(
  ctx: ScreenValidationContext,
  screenId: string,
  fields: EntityListFields,
  action: ToolbarAction,
): void {
  const featureName = ctx.feature.name;
  validateDashboardPanelVisibleWhen(
    `[Feature ${featureName}] Screen "${screenId}" (entityList) toolbarAction "${action.id}"`,
    action.visibleWhen,
  );
  if (typeof action.disabled === "object") {
    validateDashboardPanelVisibleWhen(
      `[Feature ${featureName}] Screen "${screenId}" (entityList) toolbarAction "${action.id}" disabled`,
      action.disabled,
    );
  }
  if (action.kind === "navigate") {
    const candidateQn = resolveScreenTargetQn(featureName, action.screen);
    if (!ctx.allScreenQns.has(candidateQn) && !ctx.navTargetShortIds.has(action.screen)) {
      throw bootRuleError(SCREEN_ACTION_RULES.navigateTargetUnresolved, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (entityList) toolbarAction "${action.id}" ` +
          `navigate-target "${action.screen}" does not resolve to a registered screen in any feature. Use "<feature>:screen:<id>" of an existing screen.`,
      });
    }
    if (action.tab !== undefined) {
      resolveRowActionNavigateTarget(
        featureName,
        screenId,
        "entityList",
        "toolbarAction",
        action,
        ctx.allScreenQns,
        ctx.navTargetShortIds,
        ctx.screensByShortId,
        ctx.detailForScreens,
      );
    }
  } else if (action.kind === "drawer") {
    validateDrawerTargetAction(
      featureName,
      screenId,
      "entityList",
      "toolbarAction",
      action,
      ctx.feature.screens,
    );
  } else if (action.kind === "writeHandler") {
    assertWriteHandlerRegistered(
      featureName,
      `Screen "${screenId}" (entityList) toolbarAction "${action.id}"`,
      action.handler,
      ctx.allWriteHandlerQns,
    );
  }
  validateActionFieldRefs(
    featureName,
    screenId,
    "toolbarAction",
    action.id,
    action,
    fields.fieldNames,
    fields.rowMeta,
  );
}

function validateBulkFormVisibleRefs(
  screenId: string,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
  featureName: string,
): void {
  for (const bulk of screen.bulkActions ?? []) {
    if (!("screen" in bulk) || bulk.visible === undefined) continue;
    validateBulkFormVisibleFieldRefs(
      featureName,
      screenId,
      bulk.id,
      bulk.visible,
      fields.fieldNames,
      fields.rowMeta,
      fields.derivedFieldNames,
    );
  }
}

function validateEntityListExpandableRow(
  ctx: ScreenValidationContext,
  screenId: string,
  expandableRow: NonNullable<EntityListScreenDefinition["expandableRow"]>,
  fields: EntityListFields,
): void {
  validateRelatedListSection({
    featureName: ctx.feature.name,
    featureMap: ctx.featureMap,
    screenId,
    screenType: "entityList expandableRow",
    where: `Screen "${screenId}" (entityList) expandableRow "${expandableRow.title}"`,
    section: expandableRow,
    screens: ctx.feature.screens,
    allWriteHandlerQns: ctx.allWriteHandlerQns,
    allScreenQns: ctx.allScreenQns,
    navTargetShortIds: ctx.navTargetShortIds,
    screensByShortId: ctx.screensByShortId,
    detailForScreens: ctx.detailForScreens,
  });
  // Toolbar actions of the expansion evaluate against the host row.
  for (const action of expandableRow.toolbarActions ?? []) {
    validateActionFieldRefs(
      ctx.feature.name,
      screenId,
      "toolbarAction",
      action.id,
      action,
      fields.fieldNames,
      fields.rowMeta,
      fields.derivedFieldNames,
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
  where: string,
  screen: EntityListScreenDefinition,
  entityDef: EntityDefinition,
): void {
  if (screen.trash === undefined) return;
  if (entityDef.softDelete !== true) {
    throw bootRuleError(SCREEN_ACTION_RULES.trashWithoutSoftDelete, {
      message:
        `${where} sets trash but entity "${screen.entity}" has no softDelete — there is nothing to ` +
        `list or restore. Set softDelete: true on the entity (it brings the restore verb) or remove trash.`,
    });
  }
  const restoreQn = qualifyEntityName(ctx.feature.name, "write", `${screen.entity}:restore`);
  if (!ctx.allWriteHandlerQns.has(restoreQn)) {
    throw bootRuleError(SCREEN_ACTION_RULES.trashWithoutRestoreHandler, {
      message:
        `${where} sets trash but the restore write handler "${restoreQn}" is not registered. ` +
        `Register it with r.writeHandler(defineEntityWriteHandler("${screen.entity}:restore", ...)) ` +
        `or declare the entity via r.crud(...).`,
    });
  }
}

type EntityListDecoration = ReturnType<typeof resolveRowDecorationFields>;

function validateEntityListPaging(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
  where: string,
): void {
  const featureName = ctx.feature.name;
  // Validate pagination, sorting, and search at boot so authoring errors
  // fail before runtime debugging of empty or incorrectly sorted lists.
  if (screen.pageSize !== undefined && screen.pageSize <= 0) {
    throw bootRuleError(SCREEN_KIND_RULES.pageSizeInvalid, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (entityList) has pageSize=${screen.pageSize} — ` +
        `must be a positive integer.`,
    });
  }
  validateListTableOptions(
    where,
    screen.table,
    screen.columns,
    true,
    Object.entries(screen.facets ?? {})
      .filter(([, facet]) => facet !== false)
      .map(([field]) => field),
  );
  validateEntityListAggregateOptions(where, screen, fields.entityDef);
  if (screen.defaultSort !== undefined) {
    validateEntityListDefaultSort(featureName, screenId, screen.defaultSort, fields);
  }
}

function validateEntityListCreateScreen(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityListScreenDefinition,
): void {
  if (
    screen.createScreen !== undefined &&
    !Object.hasOwn(ctx.feature.screens, screen.createScreen)
  ) {
    throw bootRuleError(SCREEN_KIND_RULES.createScreenUnresolved, {
      message:
        `[Feature ${ctx.feature.name}] Screen "${screenId}" (entityList) createScreen ` +
        `"${screen.createScreen}" does not resolve to a registered screen in this feature. ` +
        `Known screens in this feature: ${Object.keys(ctx.feature.screens).sort(compareByCodepoint).join(", ") || "(none)"}.`,
    });
  }
}

function validateEntityListPresentation(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
  where: string,
): void {
  validateToolbarOptions(where, screen);
  validateCardRoleColumns(where, screen.columns);
  for (const action of [...(screen.rowActions ?? []), ...(screen.toolbarActions ?? [])]) {
    validateActionIntent(where, action);
  }
  validateTrashOption(ctx, where, screen, fields.entityDef);
  if (screen.filter !== undefined) {
    validateEntityListFilter(ctx.feature.name, screenId, screen.filter, fields);
  }
}

function validateEntityListActions(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityListScreenDefinition,
  fields: EntityListFields,
  decoration: EntityListDecoration,
): void {
  const featureName = ctx.feature.name;
  if (screen.rowActions !== undefined) {
    for (const action of screen.rowActions) {
      validateEntityListRowAction(ctx, screenId, screen, fields, decoration, action);
    }
    validateAtMostOneRowClick(featureName, screenId, "entityList", screen.rowActions);
  }
  validateListBulkActions(
    `[Feature ${featureName}] Screen "${screenId}" (entityList)`,
    screen.bulkActions,
    screen.rowActions,
    featureName,
    ctx,
    ctx.featureMap,
  );
  validateDashboardPanelLink(
    `[Feature ${featureName}] Screen "${screenId}" (entityList) notice link`,
    screen.notice?.link,
    featureName,
    ctx.featureMap,
  );
  validateBulkFormVisibleRefs(screenId, screen, fields, featureName);
  for (const action of screen.toolbarActions ?? []) {
    validateEntityListToolbarAction(ctx, screenId, fields, action);
  }
  if (screen.expandableRow !== undefined) {
    validateEntityListExpandableRow(ctx, screenId, screen.expandableRow, fields);
  }
}

export function validateEntityListScreen(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityListScreenDefinition,
): void {
  const featureName = ctx.feature.name;
  const fields = resolveEntityListFields(ctx, screenId, screen.entity);
  const decoration = resolveRowDecorationFields(ctx.featureMap.values(), screen.rowDecoration);
  validateEntityListColumns(ctx, screenId, screen, fields, decoration);
  validateListRowGuidance(featureName, screenId, "entityList", screen, {
    entityName: screen.entity,
    fieldNames: new Set([...fields.columnFieldNames, ...LIST_ROW_META_COLUMN_NAMES]),
    rowDecorationFields: decoration,
  });
  const where = `[Feature ${featureName}] Screen "${screenId}" (entityList)`;
  validateEntityListPaging(ctx, screenId, screen, fields, where);
  validateEntityListCreateScreen(ctx, screenId, screen);
  validateEntityListPresentation(ctx, screenId, screen, fields, where);
  validateEntityListActions(ctx, screenId, screen, fields, decoration);
}
