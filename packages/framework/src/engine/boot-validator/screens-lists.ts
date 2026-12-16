import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { SELECT_OPTION_TONES } from "@cosmicdrift/kumiko-types/fields";
import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { REFERENCE_LOOKUP_SOURCES } from "../../ui-types/list-row-meta.ts";
import { compareByCodepoint } from "../../utils/compare.ts";
import { parseRefTarget } from "../parse-ref-target.ts";
import { qualifyEntityName } from "../qualified-name.ts";
import {
  conditionFields,
  explicitListScreenId,
  normalizeListColumn,
  resolveNavParentScreen,
  screenShortId,
} from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type {
  EditRelatedListSection,
  ListColumnSpec,
  ListFacetSpec,
  ListRowAction,
  RowAction,
  ScreenDefinition,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { entityColumnType, validateDateOnlyAfterDays } from "./date-only-after-days.ts";
import { ENTITY_LIST_RULES } from "./entity-list-screens-rules.ts";
import { validateListBulkActions } from "./list-bulk-actions.ts";
import { validateListRowGuidance, validatePhotoGrid } from "./list-row-guidance.ts";
import { LIST_ROW_GUIDANCE_RULES } from "./list-row-guidance-rules.ts";
import { rejectSummaryRowOnRelatedList } from "./list-sort-summary.ts";
import { validateListTableOptions } from "./list-table-options.ts";
import { assertNotDispatchOnlyQuery } from "./query-refs.ts";
import { validateRelatedListGroupingRules } from "./related-list-table-rules.ts";
import { validateRelativeTimeFormat } from "./relative-time-format.ts";
import type { NavigateSourceScreenType, NavigateTargetLookups } from "./screens-actions.ts";
import {
  assertWriteHandlerRegistered,
  isRowClickAction,
  rejectRedirectOnListRowAction,
  resolveRowActionNavigateTarget,
  resolveScreenTargetQn,
  validateClientActionName,
  validateDrawerTargetAction,
  validateRowActionNavigateParams,
} from "./screens-actions.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import { LIST_SCREEN_RULES } from "./screens-lists-rules.ts";
import { isSelectOptionTone } from "./select-option-tone.ts";

type NavAreaIndex = {
  readonly anyNavRegistered: boolean;
  // nav.screen is a full QN (cross-feature): every screen QN a standalone
  // r.nav() entry or one of its actions points at.
  readonly navTargetQns: ReadonlySet<string>;
  readonly allScreens: readonly ScreenDefinition[];
};

// validateScreenHasNavArea runs once per screen; the index is built once per
// featureMap (immutable during boot) instead of re-scanning every feature each call.
const navAreaIndexByFeatureMap = new WeakMap<
  ReadonlyMap<string, FeatureDefinition>,
  NavAreaIndex
>();

function navTargetScreenQns(nav: NavDefinition): readonly string[] {
  return [nav.screen, nav.createAction?.screen, ...(nav.actions ?? []).map((a) => a.screen)].filter(
    (qn): qn is string => qn !== undefined,
  );
}

// A screen embedded as a dashboard panel is reached through that dashboard.
function dashboardPanelScreenQns(feature: FeatureDefinition): readonly string[] {
  return Object.values(feature.screens).flatMap((screen) =>
    screen.type === "dashboard"
      ? screen.panels.flatMap((panel) =>
          panel.kind === "screen"
            ? [panel.screen, panel.fallback]
                .filter((ref): ref is string => ref !== undefined)
                .map((ref) => resolveScreenTargetQn(feature.name, ref))
            : [],
        )
      : [],
  );
}

function getNavAreaIndex(featureMap: ReadonlyMap<string, FeatureDefinition>): NavAreaIndex {
  const cached = navAreaIndexByFeatureMap.get(featureMap);
  if (cached !== undefined) return cached;
  const navTargetQns = new Set<string>();
  const allScreens: ScreenDefinition[] = [];
  let anyNavRegistered = false;
  for (const f of featureMap.values()) {
    allScreens.push(...Object.values(f.screens));
    for (const qn of dashboardPanelScreenQns(f)) navTargetQns.add(qn);
    for (const nav of Object.values(f.navs)) {
      anyNavRegistered = true;
      for (const qn of navTargetScreenQns(nav)) navTargetQns.add(qn);
    }
  }
  const index: NavAreaIndex = { anyNavRegistered, navTargetQns, allScreens };
  navAreaIndexByFeatureMap.set(featureMap, index);
  return index;
}

// resolveNavParentScreen falls back to a heuristic when the explicit
// listScreenId matches no screen, so a typo would silently get the guess.
export function validateExplicitListScreenExists(
  featureName: string,
  screenId: string,
  screen: ScreenDefinition,
  screensByShortId: ReadonlyMap<string, unknown>,
): void {
  const listScreenId = explicitListScreenId(screen);
  // skip: no explicit listScreenId, the nav heuristic applies and there is nothing to validate
  if (listScreenId === undefined) return;
  const shortId = screenShortId(listScreenId);
  // skip: the explicit listScreenId resolves to a mounted screen
  if (screensByShortId.has(shortId)) return;
  throw bootRuleError(LIST_SCREEN_RULES.listScreenIdUnresolved, {
    message:
      `[Feature ${featureName}] Screen "${screenId}" (${screen.type}) listScreenId "${listScreenId}" ` +
      `matches no mounted screen — fix the id or mount the list screen.`,
  });
}

// Every screen must resolve nav via `nav`, `r.nav()`, a parent list, or
// `dormant: true`. Skipped when the composed set has no nav entries at all.
export function validateScreenHasNavArea(
  feature: FeatureDefinition,
  screenId: string,
  screen: ScreenDefinition,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  // skip: the screen already declares its own nav entry.
  if (screen.nav !== undefined) return;
  // skip: explicitly opted out via `dormant: true`.
  if (screen.dormant === true) return;
  const { anyNavRegistered, navTargetQns, allScreens } = getNavAreaIndex(featureMap);
  // skip: no nav entries exist anywhere in the composed set — a feature/
  // recipe/test fixture booted without an app shell, not an omission.
  if (!anyNavRegistered) return;
  const targetQn = qualifyEntityName(feature.name, "screen", screenId);
  // skip: a standalone r.nav() elsewhere already points at this screen.
  if (navTargetQns.has(targetQn)) return;
  // skip: resolves to a parent list via listScreenId/rowAction-target/same-entity.
  if (resolveNavParentScreen(allScreens, screen, (s) => s.id) !== undefined) return;
  throw bootRuleError(LIST_SCREEN_RULES.screenNoNavEntry, {
    message:
      `[Feature ${feature.name}] Screen "${targetQn}" has no nav entry and no resolvable list — ` +
      `declare listScreenId (or a rowAction/toolbarAction navigate target from a list screen), add ` +
      `a standalone r.nav() pointing at it, or set dormant: true if it's intentionally reachable ` +
      `only via a direct link/redirect or a consuming app's own r.nav().`,
  });
}

type RelatedListSectionValidation = {
  readonly featureName: string;
  readonly featureMap: ReadonlyMap<string, FeatureDefinition>;
  readonly screenId: string;
  readonly screenType: NavigateSourceScreenType;
  readonly where: string;
  readonly section: EditRelatedListSection;
  readonly screens: FeatureDefinition["screens"];
  readonly allWriteHandlerQns: ReadonlySet<string>;
  readonly allScreenQns: ReadonlySet<string>;
  readonly navTargetShortIds: ReadonlySet<string>;
  readonly screensByShortId: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly featureName: string; readonly screen: ScreenDefinition }>
  >;
  readonly detailForScreens: ReadonlyMap<
    string,
    { readonly featureName: string; readonly screen: ScreenDefinition }
  >;
};

// A hidden column that only feeds a facet or the header progress count never needs to be shown.
function hiddenBackingFieldsOf(section: EditRelatedListSection): readonly string[] {
  return [
    ...(section.facets ?? []).map((facet) => facet.field),
    ...(section.headerProgress !== undefined ? [section.headerProgress.field] : []),
  ];
}

// Shared by projectionDetail relatedList sections and entityList.expandableRow:
// both render a relatedList whose rows come from an arbitrary query.
function validateRelatedListTableAndBulk(args: RelatedListSectionValidation): void {
  const { featureName, where, section } = args;
  // Before the grouping rules: an expandableRow's "only table.grouping" rule would otherwise
  // swallow a summaryRow with a less specific message.
  rejectSummaryRowOnRelatedList(`[Feature ${featureName}] ${where}`, section.table);
  validateRelatedListGroupingRules(
    `[Feature ${featureName}] ${where}`,
    section,
    args.screenType === "entityList expandableRow",
  );
  validatePhotoGrid(`[Feature ${featureName}] ${where}`, section);
  validateListTableOptions(
    `[Feature ${featureName}] ${where}`,
    section.table,
    section.columns,
    false,
    hiddenBackingFieldsOf(section),
  );
  if (section.rowActions !== undefined) validateRelatedListRowActions(args, section.rowActions);
  validateListBulkActions(
    `[Feature ${featureName}] ${where}`,
    section.bulkActions,
    section.rowActions,
    featureName,
    args,
    args.featureMap,
  );
}

function assertReadOnlyHasNoRowInteraction(args: RelatedListSectionValidation): void {
  const { section } = args;
  const interactive = section.rowClick !== undefined || (section.rowActions?.length ?? 0) > 0;
  if (section.readOnly === true && interactive) {
    throw bootRuleError(LIST_SCREEN_RULES.relatedReadOnlyWithRowInteraction, {
      message: `[Feature ${args.featureName}] ${args.where} is readOnly but declares rowClick/rowActions. Remove readOnly or the row interaction.`,
    });
  }
}

function resolveSectionEntity(args: RelatedListSectionValidation): EntityDefinition | undefined {
  const { section, featureName, featureMap } = args;
  if (section.entity === undefined) return undefined;
  const target = parseRefTarget(section.entity, featureName);
  return featureMap.get(target.featureName)?.entities?.[target.entityName];
}

// The cell's dropdown takes its options from the row entity's select field.
function validateRelatedListColumnEdit(
  args: RelatedListSectionValidation,
  column: ReturnType<typeof normalizeListColumn>,
  sectionEntity: EntityDefinition | undefined,
): void {
  const { edit } = column;
  // skip: a plain column
  if (edit === undefined) return;
  const where = `[Feature ${args.featureName}] ${args.where} column "${column.field}" edit`;
  if (sectionEntity === undefined) {
    throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
      message: `${where} needs the section to set entity — the dropdown reads its options from that entity's select field.`,
    });
  }
  const editField = edit.field ?? column.field;
  if (sectionEntity.fields[editField]?.type !== "select") {
    throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
      message: `${where} is only supported on a select field of entity "${args.section.entity}", but "${editField}" is not one.`,
    });
  }
  if (edit.when !== undefined) {
    assertConditionShape(`${where}.when`, edit.when);
    for (const name of conditionFields(edit.when)) {
      // skip: a row carries the entity's stored and derived fields
      if (name in sectionEntity.fields || name in (sectionEntity.derivedFields ?? {})) continue;
      throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
        message: `${where}.when reads "${name}", which is not a field of entity "${args.section.entity}".`,
      });
    }
  }
  assertWriteHandlerRegistered(args.featureName, where, edit.handler, args.allWriteHandlerQns);
}

export function validateRelatedListSection(args: RelatedListSectionValidation): void {
  const { featureName, featureMap, where, section } = args;
  if (!section.query || typeof section.query !== "string") {
    throw bootRuleError(SCREEN_KIND_RULES.queryEmpty, {
      message: `[Feature ${featureName}] ${where} has empty or non-string query. Set query to a registered query name.`,
    });
  }
  assertReadOnlyHasNoRowInteraction(args);
  if (section.entity !== undefined) {
    assertRefTargetRegistered(
      `[Feature ${featureName}] ${where}`,
      "entity",
      section.entity,
      featureName,
      featureMap,
    );
  }
  validateListRowGuidance(featureName, args.screenId, "relatedList", section, undefined, where);
  const sectionEntity = resolveSectionEntity(args);
  for (const col of section.columns) {
    const normalizedCol = normalizeListColumn(col);
    validateColumnRendererForm(featureName, args.screenId, normalizedCol, { allowEdit: true });
    validateRelatedListColumnEdit(args, normalizedCol, sectionEntity);
    validateEnumOptionTones(`[Feature ${featureName}] ${where}`, normalizedCol);
    validateDateOnlyAfterDays(
      `[Feature ${featureName}] ${where}`,
      normalizedCol,
      sectionEntity === undefined
        ? undefined
        : entityColumnType(sectionEntity, normalizedCol.field),
    );
    if (normalizedCol.refEntity !== undefined) {
      assertRefTargetRegistered(
        `[Feature ${featureName}] ${where}`,
        `column "${normalizedCol.field}" (refEntity)`,
        normalizedCol.refEntity,
        featureName,
        featureMap,
      );
    }
  }
  if (section.rowClick !== undefined) {
    const targetEntity = section.rowClick.entity;
    const hasDetailScreen = [...featureMap.values()].some((f) =>
      Object.values(f.screens).some((s) => s.detailFor === targetEntity),
    );
    if (!hasDetailScreen) {
      throw bootRuleError(LIST_SCREEN_RULES.relatedRowClickNoDetail, {
        message:
          `[Feature ${featureName}] ${where} ` +
          `rowClick targets entity "${targetEntity}", but no screen declares ` +
          `detailFor: "${targetEntity}". Add detailFor: "${targetEntity}" to the screen that shows it.`,
      });
    }
  }
  validateRelatedListTableAndBulk(args);
  if (section.defaultSort !== undefined) validateRelatedListDefaultSort(args, section.defaultSort);
  if (section.facets !== undefined) {
    for (const facet of section.facets) {
      if (facet.type === "param") {
        throw bootRuleError(LIST_SCREEN_RULES.facetParamOnRelatedList, {
          message: `[Feature ${featureName}] ${where} declares param facet "${facet.field}", which only a projectionList supports. Remove it.`,
        });
      }
    }
    validateListFacets(
      `[Feature ${featureName}] ${where}`,
      section.facets,
      section.columns,
      featureName,
      featureMap,
    );
  }
  if (section.toolbarActions !== undefined) {
    validateRelatedListToolbarActions(args, section.toolbarActions);
  }
}

export type ListActionTargetContext = NavigateTargetLookups & {
  readonly featureName: string;
  readonly screenId: string;
  readonly screenType: NavigateSourceScreenType;
  readonly screenEntity: string | undefined;
  readonly where: string;
  readonly screens: FeatureDefinition["screens"];
  readonly allWriteHandlerQns: ReadonlySet<string>;
};

// An empty list has no row, so params resolve against an empty record.
function rejectEmptyStateActionParams(
  ctx: ListActionTargetContext,
  actionLabel: "rowAction" | "emptyState action",
  action: ListRowAction,
): void {
  const params = action.kind === "navigate" || action.kind === "drawer" ? action.params : undefined;
  if (params !== undefined) {
    throw bootRuleError(LIST_SCREEN_RULES.emptyStateActionParams, {
      message:
        `[Feature ${ctx.featureName}] ${ctx.where} ${actionLabel} "${action.id}" sets params — an empty list ` +
        `has no row to read them from, so they would resolve against an empty record. Remove the params.`,
    });
  }
}

type NavigateTargetCheck = (
  action: Extract<RowAction, { readonly kind: "navigate" }>,
  target: ReturnType<typeof resolveRowActionNavigateTarget>,
) => void;

// Target checks shared by list/related-list rowActions and emptyState.action:
// navigate target + params, drawer target, write-handler registration.
export function validateListActionTargets(
  ctx: ListActionTargetContext,
  actionLabel: "rowAction" | "emptyState action",
  action: ListRowAction,
  onNavigateTarget?: NavigateTargetCheck,
): void {
  rejectRedirectOnListRowAction(ctx.featureName, ctx.screenId, ctx.screenType, action);
  if (actionLabel === "emptyState action") rejectEmptyStateActionParams(ctx, actionLabel, action);
  validateRowActionTarget(ctx, actionLabel, actionLabel, action, onNavigateTarget);
}

// Header actions have always reported navigate-params errors under the
// "rowAction" label, which validateRowActionNavigateParams only knows in list
// labels — hence paramsLabel apart from actionLabel.
export function validateRowActionTarget(
  ctx: ListActionTargetContext,
  actionLabel: "rowAction" | "emptyState action" | "action",
  paramsLabel: "rowAction" | "emptyState action",
  action: ListRowAction,
  onNavigateTarget?: NavigateTargetCheck,
): void {
  const { featureName, screenId, screenType } = ctx;
  if (action.kind === "navigate") {
    const target = resolveRowActionNavigateTarget(
      featureName,
      screenId,
      screenType,
      actionLabel,
      action,
      ctx.allScreenQns,
      ctx.navTargetShortIds,
      ctx.screensByShortId,
      ctx.detailForScreens,
    );
    onNavigateTarget?.(action, target);
    validateRowActionNavigateParams(
      featureName,
      screenId,
      screenType,
      ctx.screenEntity,
      action,
      target,
      paramsLabel,
    );
  } else if (action.kind === "drawer") {
    validateDrawerTargetAction(featureName, screenId, screenType, actionLabel, action, ctx.screens);
  } else if (action.kind === "clientAction") {
    validateClientActionName(featureName, screenId, screenType, actionLabel, action);
  } else if (action.kind !== "download") {
    // A download row action names a query, not a write handler; its query ref is checked with the other query refs.
    assertWriteHandlerRegistered(
      featureName,
      `${ctx.where} ${actionLabel} "${action.id}"`,
      action.handler,
      ctx.allWriteHandlerQns,
    );
  }
}

function validateRelatedListRowActions(
  args: RelatedListSectionValidation,
  rowActions: NonNullable<EditRelatedListSection["rowActions"]>,
): void {
  const {
    featureName,
    screenId,
    screenType,
    where,
    section,
    screens,
    allWriteHandlerQns,
    allScreenQns,
    navTargetShortIds,
    screensByShortId,
    detailForScreens,
  } = args;
  for (const action of rowActions) {
    validateListActionTargets(
      {
        featureName,
        screenId,
        screenType,
        screenEntity: undefined,
        where,
        screens,
        allWriteHandlerQns,
        allScreenQns,
        navTargetShortIds,
        screensByShortId,
        detailForScreens,
      },
      "rowAction",
      action,
    );
  }
  // section.rowClick (legacy, navigate-only) and a rowActions entry
  // marked rowClick:true both claim the row-body click — same
  // at-most-one constraint as entityList/projectionList's
  // validateAtMostOneRowClick, just spanning two fields instead of one.
  const rowClickActionCount = rowActions.filter(isRowClickAction).length;
  const legacyRowClickCount = section.rowClick !== undefined ? 1 : 0;
  if (rowClickActionCount + legacyRowClickCount > 1) {
    throw bootRuleError(SCREEN_ACTION_RULES.rowClickAtMostOne, {
      message:
        `[Feature ${featureName}] ${where} ` +
        `has both a rowClick and ${rowClickActionCount} rowActions marked ` +
        `rowClick:true — at most one may fire on a row-body click.`,
    });
  }
}

function validateRelatedListDefaultSort(
  args: RelatedListSectionValidation,
  defaultSort: NonNullable<EditRelatedListSection["defaultSort"]>,
): void {
  const { featureName, where, section } = args;
  const sortField = defaultSort.field;
  const col = section.columns.find((c) => normalizeListColumn(c).field === sortField);
  if (col === undefined) {
    throw bootRuleError(ENTITY_LIST_RULES.defaultSortNotListed, {
      message:
        `[Feature ${featureName}] ${where} ` +
        `defaultSort.field "${sortField}" is not a listed column. Use a listed column as defaultSort.field.`,
    });
  }
  if (normalizeListColumn(col).sortable !== true) {
    throw bootRuleError(ENTITY_LIST_RULES.defaultSortNotSortable, {
      message:
        `[Feature ${featureName}] ${where} ` +
        `defaultSort.field "${sortField}" is not sortable. Set sortable: true on ` +
        `the column or pick another field.`,
    });
  }
}

// Only drawer-kind and navigate actions that set tab are validated here;
// plain navigate (no tab) and writeHandler toolbarActions have no boot check yet.
function validateRelatedListToolbarActions(
  args: RelatedListSectionValidation,
  toolbarActions: NonNullable<EditRelatedListSection["toolbarActions"]>,
): void {
  const {
    featureName,
    screenId,
    screenType,
    screens,
    allScreenQns,
    navTargetShortIds,
    screensByShortId,
    detailForScreens,
  } = args;
  for (const action of toolbarActions) {
    if (action.visibleWhen !== undefined) {
      throw bootRuleError(LIST_SCREEN_RULES.relatedToolbarVisibleWhen, {
        message: `[Feature ${featureName}] Screen "${screenId}" (${screenType}) relatedList toolbarAction "${action.id}" sets visibleWhen, which only list-screen toolbars support. Use visible (a condition on the enclosing record) instead.`,
      });
    }
    if (typeof action.disabled === "object") {
      throw bootRuleError(LIST_SCREEN_RULES.relatedToolbarDisabledQuery, {
        message: `[Feature ${featureName}] Screen "${screenId}" (${screenType}) relatedList toolbarAction "${action.id}" sets disabled to a query gate, which only list-screen toolbars support. Use disabled: true.`,
      });
    }
    if (action.kind === "drawer") {
      validateDrawerTargetAction(
        featureName,
        screenId,
        screenType,
        "toolbarAction",
        action,
        screens,
      );
    }
    if (action.kind === "navigate" && action.tab !== undefined) {
      resolveRowActionNavigateTarget(
        featureName,
        screenId,
        screenType,
        "toolbarAction",
        action,
        allScreenQns,
        navTargetShortIds,
        screensByShortId,
        detailForScreens,
      );
    }
  }
}

// Column-level sortable: true only enables relatedList headers. On entityList
// the entity field's flag wins; on projectionList sortable comes from the
// query schema and a column can only opt OUT with sortable: false.
export function rejectInertColumnSortable(
  featureName: string,
  screenId: string,
  screenType: "entityList" | "projectionList",
  column: { readonly field: string; readonly sortable?: boolean },
): void {
  const isInert =
    screenType === "entityList" ? column.sortable !== undefined : column.sortable === true;
  // skip: the sortable flag is meaningful for this screen type
  if (!isInert) return;
  const source =
    screenType === "entityList"
      ? "set sortable: true on the entity field instead"
      : "sorting is derived from the query's Zod schema; only sortable: false is honored";
  throw bootRuleError(LIST_SCREEN_RULES.columnSortableInert, {
    message:
      `[Feature ${featureName}] Screen "${screenId}" (${screenType}) column "${column.field}" sets sortable — ` +
      `it is ignored here; ${source}. Remove sortable from this column.`,
  });
}

// Form check for ListColumn renderers in the PlatformComponent form
// (`{ react: { __component: "Name" } }`). The server does not know the
// client-side columnRenderers map, so it only checks that the structure is
// right: if `react` is set as an object, `__component` MUST be a non-empty
// string. A key omitted on the client only triggers a warning, not a boot
// failure.
export function validateColumnRendererForm(
  featureName: string,
  screenId: string,
  column: {
    readonly field: string;
    readonly renderer?: unknown;
    readonly linkScreenField?: string;
    readonly linkParamsField?: string;
    readonly edit?: unknown;
  },
  options?: { readonly allowEdit?: true },
): void {
  if (column.edit !== undefined && options?.allowEdit !== true) {
    throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" column "${column.field}" sets edit — ` +
        `an editable cell exists only in a relatedList section. Remove edit.`,
    });
  }
  validateEnumOptionTones(`[Feature ${featureName}] Screen "${screenId}"`, column);
  validateBooleanTones(`[Feature ${featureName}] Screen "${screenId}"`, column);
  validateFormatSpecOptions(`[Feature ${featureName}] Screen "${screenId}"`, column);
  validateRelativeTimeFormat(
    `[Feature ${featureName}] Screen "${screenId}"`,
    `column "${column.field}"`,
    column.renderer,
  );
  if (column.linkParamsField !== undefined && column.linkScreenField === undefined) {
    throw bootRuleError(LIST_ROW_GUIDANCE_RULES.linkParamsWithoutScreenField, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" column "${column.field}" sets linkParamsField ` +
        `without linkScreenField — the params belong to the linkScreenField target. ` +
        `Set linkScreenField or remove linkParamsField.`,
    });
  }
  const renderer = column.renderer;
  // skip: only the PlatformComponent form ({ react: { __component: "..." } })
  // is validated structurally. Function, string-QN and null/undefined
  // renderers are all valid other forms — not a form error.
  if (renderer === null || typeof renderer !== "object") return;
  // @cast-boundary schema-walk — feature-config renderer-shape introspection
  const react = (renderer as { react?: unknown }).react;
  // skip: no react branch → either native-only or not a PlatformComponent —
  // both outside this check.
  if (react === undefined || react === null) return;
  if (typeof react !== "object") {
    throw bootRuleError(LIST_SCREEN_RULES.columnRendererReactNotObject, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" column "${column.field}" has a renderer with ` +
        `a non-object \`react\` branch — expected \`{ react: { __component: "Name" } }\`.`,
    });
  }
  // @cast-boundary schema-walk — feature-config react-branch introspection
  const component = (react as { __component?: unknown }).__component;
  // skip: without a __component key this is not the string-key form
  // (e.g. a future direct component ref); not our domain.
  if (component === undefined) return;
  if (typeof component !== "string" || component.length === 0) {
    throw bootRuleError(LIST_SCREEN_RULES.columnRendererComponentInvalid, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" column "${column.field}" has a renderer with ` +
        `\`react.__component\` = ${JSON.stringify(component)} — expected a non-empty string identifying ` +
        `a client-side columnRenderers entry.`,
    });
  }
}

// A typo'd tone would silently fall back to the neutral pill.
export function validateEnumOptionTones(
  prefix: string,
  column: { readonly field: string; readonly renderer?: unknown },
): void {
  const { renderer } = column;
  const isEnumOption =
    typeof renderer === "object" &&
    renderer !== null &&
    propertyOf(renderer, "format") === "enumOption";
  const tones = isEnumOption ? propertyOf(renderer, "tones") : undefined;
  // skip: only an enumOption column with tones has tones to check.
  if (tones === undefined) return;
  const invalid =
    typeof tones !== "object" || tones === null
      ? [String(tones)]
      : Object.values(tones)
          .filter((tone) => !isSelectOptionTone(tone))
          .map(String);
  if (invalid.length > 0) {
    throw bootRuleError(LIST_SCREEN_RULES.enumOptionTonesInvalid, {
      message:
        `${prefix} column "${column.field}" has enumOption tones ${invalid.join(", ")} — ` +
        `expected one of ${SELECT_OPTION_TONES.join(", ")}.`,
    });
  }
}

// A tone without its own label draws an empty pill; a typo'd tone falls back to the neutral pill.
export function validateBooleanTones(
  prefix: string,
  column: { readonly field: string; readonly renderer?: unknown },
): void {
  const { renderer } = column;
  // skip: only a boolean column renderer has trueTone/falseTone.
  if (
    typeof renderer !== "object" ||
    renderer === null ||
    propertyOf(renderer, "format") !== "boolean"
  ) {
    return;
  }
  for (const side of ["true", "false"] as const) {
    const tone = propertyOf(renderer, `${side}Tone`);
    // skip: no tone on this side, nothing to check.
    if (tone === undefined) continue;
    if (!isSelectOptionTone(tone)) {
      throw bootRuleError(LIST_SCREEN_RULES.booleanTonesInvalid, {
        message:
          `${prefix} column "${column.field}" has ${side}Tone ${String(tone)} — ` +
          `expected one of ${SELECT_OPTION_TONES.join(", ")}.`,
      });
    }
    if (propertyOf(renderer, `${side}Label`) === undefined) {
      throw bootRuleError(LIST_SCREEN_RULES.booleanTonesInvalid, {
        message:
          `${prefix} column "${column.field}" sets ${side}Tone without ${side}Label — ` +
          `each tone needs its own label.`,
      });
    }
  }
}

const MAX_FORMAT_FRACTION_DIGITS = 20;

function isValidFractionDigits(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_FORMAT_FRACTION_DIGITS
  );
}

function isKnownAmountIn(amountIn: unknown): boolean {
  return amountIn === undefined || amountIn === "minor" || amountIn === "major";
}

// A typo'd amountIn silently reads major units as minor (money shown 100 times too small),
// and an out-of-range digit option is dropped by the renderer without a trace.
export function validateFormatSpecOptions(
  prefix: string,
  column: { readonly field: string; readonly renderer?: unknown },
): void {
  const { renderer } = column;
  // skip: only a format spec object carries these options.
  if (typeof renderer !== "object" || renderer === null) return;
  const where = `${prefix} column "${column.field}"`;
  const amountIn = propertyOf(renderer, "amountIn");
  if (propertyOf(renderer, "format") === "currency" && !isKnownAmountIn(amountIn)) {
    throw bootRuleError(LIST_SCREEN_RULES.formatSpecOptionsInvalid, {
      message: `${where} has amountIn ${String(amountIn)} — expected "minor" or "major".`,
    });
  }
  const digits = {
    minimumFractionDigits: propertyOf(renderer, "minimumFractionDigits"),
    maximumFractionDigits: propertyOf(renderer, "maximumFractionDigits"),
  };
  for (const [name, value] of Object.entries(digits)) {
    if (value !== undefined && !isValidFractionDigits(value)) {
      throw bootRuleError(LIST_SCREEN_RULES.formatSpecOptionsInvalid, {
        message: `${where} has ${name} ${String(value)} — expected an integer from 0 to ${MAX_FORMAT_FRACTION_DIGITS}.`,
      });
    }
  }
  const { minimumFractionDigits: min, maximumFractionDigits: max } = digits;
  if (typeof min === "number" && typeof max === "number" && min > max) {
    throw bootRuleError(LIST_SCREEN_RULES.formatSpecOptionsInvalid, {
      message: `${where} has minimumFractionDigits ${min} above maximumFractionDigits ${max}.`,
    });
  }
}

// Shared entity-target resolution for reference facets, refEntity columns
// (projectionList/relatedList) and refEntity fields (projectionDetail).
export function assertRefTargetRegistered(
  prefix: string,
  subject: string,
  refTarget: string,
  currentFeatureName: string,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const target = parseRefTarget(refTarget, currentFeatureName);
  const targetFeature = featureMap.get(target.featureName);
  if (targetFeature === undefined) {
    throw bootRuleError(LIST_SCREEN_RULES.refTargetFeatureNotMounted, {
      message:
        `${prefix} ${subject} targets entity "${refTarget}", but feature "${target.featureName}" is not ` +
        `mounted — mount it and declare r.requires({ features: ["${target.featureName}"] }).`,
    });
  }
  if (targetFeature.entities?.[target.entityName] === undefined) {
    throw bootRuleError(LIST_SCREEN_RULES.refTargetEntityUnknown, {
      message:
        `${prefix} ${subject} targets entity "${refTarget}", which does not resolve to a ` +
        `registered entity. Known entities in feature "${target.featureName}": ` +
        `${
          Object.keys(targetFeature.entities ?? {})
            .sort(compareByCodepoint)
            .join(", ") || "(none)"
        }.`,
    });
  }
}

// Facets — unlike filter, a field inventory IS available here: the
// declared columns. A facet on a field with no column is almost always a
// typo (the user never sees the field anywhere), so this is hard-checked
// rather than just documented. Shared by projectionList and relatedList —
// `prefix` carries the caller's own screen/section message lead-in.
//
// `type: "reference"` is exempt from the same-name-column rule: it filters
// by an id field (e.g. "propertyId") but displays a different,
// human-readable column (e.g. "propertyLabel") — a column named after the
// filter field would almost never exist, and requiring one anyway would
// force apps to add a column no design calls for just to satisfy this check.
// Its own `entity` is mandatory on the type (TS, not just this validator) and
// is resolved below — that explicit, checked declaration is this facet type's
// field inventory, filling the same "not just a typo" role the column-name
// check plays for select/boolean facets. select/boolean facets keep the
// column requirement unchanged: both filter and display the same field, so a
// facet with no matching column is still almost always a typo.
export function validateListFacets(
  prefix: string,
  facets: readonly ListFacetSpec[],
  columns: readonly ListColumnSpec[],
  currentFeatureName: string,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
  hasRecord = true,
): void {
  const columnFieldNames = new Set(columns.map((col) => normalizeListColumn(col).field));
  const seenFacetFields = new Set<string>();
  for (const facet of facets) {
    if (!hasRecord && facet.type === "select" && facet.optionTonesField !== undefined) {
      throw bootRuleError(LIST_SCREEN_RULES.facetOptionTonesWithoutRecord, {
        message: `${prefix} facet "${facet.field}" sets optionTonesField, but this list has no enclosing record to read it from. Remove optionTonesField.`,
      });
    }
    if (seenFacetFields.has(facet.field)) {
      throw bootRuleError(LIST_SCREEN_RULES.facetDuplicate, {
        message: `${prefix} declares facet "${facet.field}" more than once. Declare each facet field once.`,
      });
    }
    seenFacetFields.add(facet.field);
    // A param facet names a query parameter, not a column; the query schema is checked in projection-list-screens.
    if (
      facet.type !== "reference" &&
      facet.type !== "param" &&
      !columnFieldNames.has(facet.field)
    ) {
      throw bootRuleError(LIST_SCREEN_RULES.facetUnknownColumn, {
        message:
          `${prefix} facet references field "${facet.field}" which is not a declared column. ` +
          `Known columns: ${[...columnFieldNames].sort(compareByCodepoint).join(", ")}`,
      });
    }
    if (facet.type === "select" && facet.options.length === 0) {
      throw bootRuleError(LIST_SCREEN_RULES.facetSelectNoOptions, {
        message:
          `${prefix} facet "${facet.field}" (type "select") has an empty options list — ` +
          `declare at least one option.`,
      });
    }
    if (facet.type === "reference") {
      assertRefTargetRegistered(
        prefix,
        `facet "${facet.field}" (type "reference")`,
        facet.entity,
        currentFeatureName,
        featureMap,
      );
      assertReferenceListHandlerRegistered(
        prefix,
        `facet "${facet.field}" (type "reference")`,
        facet.entity,
        currentFeatureName,
        featureMap,
      );
    }
  }
}

// The facet's options are loaded at render time by dispatching the target's
// list query (renderer useReferenceLookup, incl. its REFERENCE_LOOKUP_SOURCES
// override); a missing or unregistered handler is swallowed there and leaves
// a permanently empty dropdown, so it has to fail at boot instead.
function assertReferenceListHandlerRegistered(
  prefix: string,
  subject: string,
  refTarget: string,
  currentFeatureName: string,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const target = parseRefTarget(refTarget, currentFeatureName);
  const override = REFERENCE_LOOKUP_SOURCES[`${target.featureName}:${target.entityName}`];
  const expectedQn =
    override?.queryQn ??
    qualifyEntityName(target.featureName, "query", `${target.entityName}:list`);
  for (const feature of featureMap.values()) {
    for (const [handlerName, handler] of Object.entries(feature.queryHandlers ?? {})) {
      // skip: another handler
      if (qualifyEntityName(feature.name, "query", handlerName) !== expectedQn) continue;
      assertNotDispatchOnlyQuery(handler, expectedQn, () => `${prefix} ${subject} options`);
      return;
    }
  }
  throw bootRuleError(LIST_SCREEN_RULES.facetQueryUnregistered, {
    message:
      `${prefix} ${subject} loads its options from query "${expectedQn}", which is not a registered ` +
      `query handler — register the entity's list handler (defineEntityListHandler) or the facet renders an empty dropdown.`,
  });
}
