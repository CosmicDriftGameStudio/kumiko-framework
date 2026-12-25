import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { unwrapObjectSchema } from "../handler-field-references.ts";
import { parseRefTarget } from "../parse-ref-target.ts";
import { qualifyEntityName } from "../qualified-name.ts";
import { conditionFields, normalizeListColumn } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { EditRelatedListSection } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { entityColumnType, validateDateOnlyAfterDays } from "./date-only-after-days.ts";
import { ENTITY_LIST_RULES } from "./entity-list-screens-rules.ts";
import { validateListBulkActions } from "./list-bulk-actions.ts";
import {
  validateListRowGuidance,
  validatePhoneRow,
  validatePhotoGrid,
} from "./list-row-guidance.ts";
import { rejectSummaryRowOnRelatedList } from "./list-sort-summary.ts";
import { validateListTableOptions } from "./list-table-options.ts";
import { screenPlace } from "./place.ts";
import { validateRelatedListGroupingRules } from "./related-list-table-rules.ts";
import {
  assertWriteHandlerRegistered,
  isRowClickAction,
  validateDrawerTargetAction,
} from "./screens-actions.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import { type ListActionSite, validateListActionTargets } from "./screens-list-actions.ts";
import { validateListFacets } from "./screens-list-facets.ts";
import { validateColumnRendererForm, validateEnumOptionTones } from "./screens-lists.ts";
import { LIST_SCREEN_RULES } from "./screens-lists-rules.ts";
import { assertRefTargetRegistered, screenSite } from "./screens-nav-targets.ts";
import { validateNavigateActionTab } from "./screens-navigate-target.ts";

export function validateRelatedListSection(
  ctx: ScreenValidationContext,
  site: ListActionSite,
  section: EditRelatedListSection,
): void {
  const { featureName, listWhere: where, listPlace: place } = site;
  const { featureMap } = ctx;
  if (!section.query || typeof section.query !== "string") {
    throw bootRuleError(SCREEN_KIND_RULES.queryEmpty, {
      message: `${place} has empty or non-string query. Set query to a registered query name.`,
    });
  }
  assertReadOnlyHasNoRowInteraction(site, section);
  if (section.entity !== undefined) {
    assertRefTargetRegistered(place, "entity", section.entity, featureName, featureMap);
  }
  validateListRowGuidance(
    screenSite(featureName, site.screenId, "relatedList"),
    section,
    undefined,
    where,
  );
  validatePhoneRow(place, section, featureName, featureMap);
  validateRelatedListColumns(ctx, site, section);
  if (section.rowClick !== undefined) {
    assertRowClickHasDetailScreen(place, section.rowClick.entity, featureMap);
  }
  validateRelatedListTableAndBulk(ctx, site, section);
  if (section.defaultSort !== undefined)
    validateRelatedListDefaultSort(site, section, section.defaultSort);
  if (section.facets !== undefined) {
    const paramFacet = section.facets.find((facet) => facet.type === "param");
    if (paramFacet !== undefined) {
      throw bootRuleError(LIST_SCREEN_RULES.facetParamOnRelatedList, {
        message: `${place} declares param facet "${paramFacet.field}", which only a projectionList supports. Remove it.`,
      });
    }
    const { columns } = section;
    const list = { prefix: place, columns, featureName, featureMap, hasRecord: true };
    validateListFacets(list, section.facets);
  }
  if (section.toolbarActions !== undefined) {
    validateRelatedListToolbarActions(ctx, site, section.toolbarActions);
  }
}

function assertReadOnlyHasNoRowInteraction(
  site: ListActionSite,
  section: EditRelatedListSection,
): void {
  const interactive = section.rowClick !== undefined || (section.rowActions?.length ?? 0) > 0;
  if (section.readOnly === true && interactive) {
    throw bootRuleError(LIST_SCREEN_RULES.relatedReadOnlyWithRowInteraction, {
      message: `${site.listPlace} is readOnly but declares rowClick/rowActions. Remove readOnly or the row interaction.`,
    });
  }
}

function validateRelatedListColumns(
  ctx: ScreenValidationContext,
  site: ListActionSite,
  section: EditRelatedListSection,
): void {
  const { featureName, listPlace: place } = site;
  const { featureMap } = ctx;
  const ref = section.entity ? parseRefTarget(section.entity, featureName) : undefined;
  const sectionEntity = ref && featureMap.get(ref.featureName)?.entities?.[ref.entityName];
  for (const column of section.columns.map(normalizeListColumn)) {
    validateColumnRendererForm(site, column, { allowEdit: true });
    validateInlineSelectEdit(ctx, site, {
      column,
      sectionEntity,
      targetEntity: section.entity,
    });
    validateEnumOptionTones(place, column);
    validateDateOnlyAfterDays(
      place,
      column,
      sectionEntity === undefined ? undefined : entityColumnType(sectionEntity, column.field),
    );
    if (column.refEntity !== undefined) {
      assertRefTargetRegistered(
        place,
        `column "${column.field}" (refEntity)`,
        column.refEntity,
        featureName,
        featureMap,
      );
    }
  }
}

// The dropdown (list cell or header badge) takes its options from the entity's select field.
export function validateInlineSelectEdit(
  ctx: ScreenValidationContext,
  site: Pick<ListActionSite, "featureName" | "listPlace" | "listWhere">,
  cell: {
    readonly column: Pick<ReturnType<typeof normalizeListColumn>, "field" | "edit">;
    readonly sectionEntity: EntityDefinition | undefined;
    readonly targetEntity: string | undefined;
  },
): void {
  const { column, sectionEntity, targetEntity } = cell;
  const { edit } = column;
  // skip: a plain column
  if (edit === undefined) return;
  const cellWhere = `column "${column.field}" edit`;
  const where = `${site.listPlace} ${cellWhere}`;
  if (sectionEntity === undefined) {
    const missing =
      targetEntity === undefined
        ? "the section to set entity"
        : `"${targetEntity}" to be an entity of this feature`;
    throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
      message: `${where} needs ${missing} — the dropdown reads its options from that entity's select field.`,
    });
  }
  const editField = edit.field ?? column.field;
  if (sectionEntity.fields[editField]?.type !== "select") {
    throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
      message: `${where} is only supported on a select field of entity "${targetEntity}", but "${editField}" is not one.`,
    });
  }
  if (edit.when !== undefined) {
    assertConditionShape(`${where}.when`, edit.when);
    for (const name of conditionFields(edit.when)) {
      // skip: a row carries the entity's stored and derived fields
      if (name in sectionEntity.fields || name in (sectionEntity.derivedFields ?? {})) continue;
      throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
        message: `${where}.when reads "${name}", which is not a field of entity "${targetEntity}".`,
      });
    }
  }
  assertWriteHandlerRegistered(
    site.featureName,
    `${site.listWhere} ${cellWhere}`,
    edit.handler,
    ctx.allWriteHandlerQns,
  );
  if (takesUpdateEnvelope(ctx.featureMap, edit.handler)) {
    throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
      message:
        `${where} handler "${edit.handler}" expects { id, version, changes } like a CRUD update, ` +
        `but the inline select sends { id, ${editField} }. Point it at a write handler with that payload.`,
    });
  }
}

function takesUpdateEnvelope(
  featureMap: ReadonlyMap<string, FeatureDefinition>,
  handlerQn: string,
): boolean {
  for (const feature of featureMap.values()) {
    for (const [name, handler] of Object.entries(feature.writeHandlers)) {
      if (qualifyEntityName(feature.name, "write", name) !== handlerQn) continue;
      const shape = unwrapObjectSchema(handler.schema)?.shape;
      return shape !== undefined && "changes" in shape && "version" in shape;
    }
  }
  return false;
}

function assertRowClickHasDetailScreen(
  place: string,
  targetEntity: string,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const hasDetailScreen = [...featureMap.values()].some((feature) =>
    Object.values(feature.screens).some((screen) => screen.detailFor === targetEntity),
  );
  if (!hasDetailScreen) {
    throw bootRuleError(LIST_SCREEN_RULES.relatedRowClickNoDetail, {
      message:
        `${place} ` +
        `rowClick targets entity "${targetEntity}", but no screen declares ` +
        `detailFor: "${targetEntity}". Add detailFor: "${targetEntity}" to the screen that shows it.`,
    });
  }
}

// Shared by projectionDetail relatedList sections and entityList.expandableRow:
// both render a relatedList whose rows come from an arbitrary query.
function validateRelatedListTableAndBulk(
  ctx: ScreenValidationContext,
  site: ListActionSite,
  section: EditRelatedListSection,
): void {
  const place = site.listPlace;
  // Before the grouping rules: an expandableRow's "only table.grouping" rule would otherwise
  // swallow a summaryRow with a less specific message.
  rejectSummaryRowOnRelatedList(place, section.table);
  validateRelatedListGroupingRules(place, section, site.screenKind === "entityList expandableRow");
  validatePhotoGrid(place, section);
  // A hidden column that only feeds a facet or the header progress count never needs to be shown.
  validateListTableOptions(place, section.table, section.columns, false, [
    ...(section.facets ?? []).map((facet) => facet.field),
    ...(section.headerProgress !== undefined ? [section.headerProgress.field] : []),
  ]);
  if (section.rowActions !== undefined) validateRelatedListRowActions(ctx, site, section);
  validateListBulkActions(ctx, place, section);
}

function validateRelatedListRowActions(
  ctx: ScreenValidationContext,
  site: ListActionSite,
  section: EditRelatedListSection,
): void {
  const rowActions = section.rowActions ?? [];
  for (const action of rowActions) {
    validateListActionTargets(ctx, site, action, { actionLabel: "rowAction" });
  }
  // section.rowClick (legacy, navigate-only) and a rowActions entry marked
  // rowClick:true both claim the row-body click.
  const rowClickActionCount = rowActions.filter(isRowClickAction).length;
  const legacyRowClickCount = section.rowClick !== undefined ? 1 : 0;
  if (rowClickActionCount + legacyRowClickCount > 1) {
    throw bootRuleError(SCREEN_ACTION_RULES.rowClickAtMostOne, {
      message:
        `${site.listPlace} ` +
        `has both a rowClick and ${rowClickActionCount} rowActions marked ` +
        `rowClick:true — at most one may fire on a row-body click.`,
    });
  }
}

function validateRelatedListDefaultSort(
  site: ListActionSite,
  section: EditRelatedListSection,
  defaultSort: NonNullable<EditRelatedListSection["defaultSort"]>,
): void {
  const { listPlace } = site;
  const sortField = defaultSort.field;
  const col = section.columns.find((c) => normalizeListColumn(c).field === sortField);
  if (col === undefined) {
    throw bootRuleError(ENTITY_LIST_RULES.defaultSortNotListed, {
      message:
        `${listPlace} ` +
        `defaultSort.field "${sortField}" is not a listed column. Use a listed column as defaultSort.field.`,
    });
  }
  if (normalizeListColumn(col).sortable !== true) {
    throw bootRuleError(ENTITY_LIST_RULES.defaultSortNotSortable, {
      message:
        `${listPlace} ` +
        `defaultSort.field "${sortField}" is not sortable. Set sortable: true on ` +
        `the column or pick another field.`,
    });
  }
}

// Only drawer-kind and navigate actions that set tab are validated here;
// plain navigate (no tab) and writeHandler toolbarActions have no boot check yet.
function validateRelatedListToolbarActions(
  ctx: ScreenValidationContext,
  site: ListActionSite,
  toolbarActions: NonNullable<EditRelatedListSection["toolbarActions"]>,
): void {
  const { featureName, screenId, screenKind: screenType } = site;
  for (const action of toolbarActions) {
    if (action.visibleWhen !== undefined) {
      throw bootRuleError(LIST_SCREEN_RULES.relatedToolbarVisibleWhen, {
        message: `${screenPlace(
          featureName,
          screenId,
        )} (${screenType}) relatedList toolbarAction "${action.id}" sets visibleWhen, which only list-screen toolbars support. Use visible (a condition on the enclosing record) instead.`,
      });
    }
    if (typeof action.disabled === "object") {
      throw bootRuleError(LIST_SCREEN_RULES.relatedToolbarDisabledQuery, {
        message: `${screenPlace(
          featureName,
          screenId,
        )} (${screenType}) relatedList toolbarAction "${action.id}" sets disabled to a query gate, which only list-screen toolbars support. Use disabled: true.`,
      });
    }
    if (action.kind === "drawer") {
      validateDrawerTargetAction(ctx, site, "toolbarAction", action);
    }
    validateNavigateActionTab(ctx, site, "toolbarAction", action);
  }
}
