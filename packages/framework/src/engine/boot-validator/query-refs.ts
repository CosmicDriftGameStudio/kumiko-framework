import type { FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import type {
  DashboardPanelDefinition,
  DashboardScreenDefinition,
  EditLayout,
  ListRowAction,
  ProjectionDetailAction,
  ScreenDefinition,
  ToolbarAction,
} from "@cosmicdrift/kumiko-types/screen";
import { toKebab } from "../qualified-name.ts";
import { isFieldsEditSection, normalizeEditField, sectionFieldSpecs } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { LIST_ROW_GUIDANCE_RULES } from "./list-row-guidance-rules.ts";
import { buildQueryHandlerMap } from "./projection-list-screens.ts";
import { QUERY_RULES } from "./query-rules.ts";
import { type ScreenSite, screenSite } from "./screens-nav-targets.ts";
import { getZodObjectShape } from "./zod-shape.ts";

const NOT_REGISTERED_SUFFIX =
  "is not a registered query-handler. Check the QN spelling (expected " +
  '"<feature>:query:<short>") and that the handler is declared via r.queryHandler(...).';

function isNonEmptyQueryString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function checkQueryRef(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  query: string,
  buildPrefix: () => string,
): void {
  // skip: empty/non-string queries get their own message in screens.ts
  if (!isNonEmptyQueryString(query)) return;
  if (!queryHandlers.has(query)) {
    throw bootRuleError(QUERY_RULES.notRegistered, {
      message: `${buildPrefix()} query "${query}" ${NOT_REGISTERED_SUFFIX}`,
    });
  }
  assertNotDispatchOnlyQuery(queryHandlers.get(query), query, buildPrefix);
}

// For query references the browser loads over /api/query, which answers a dispatchOnly query with 404.
// An unregistered query (undefined handler) passes here; the caller's own registration rule reports it.
export function assertNotDispatchOnlyQuery(
  handler: Pick<QueryHandlerDef, "dispatchOnly"> | undefined,
  query: string,
  buildPrefix: () => string,
): void {
  if (handler?.dispatchOnly !== true) return;
  throw bootRuleError(QUERY_RULES.dispatchOnlyOnScreen, {
    message: `${buildPrefix()} query "${query}" is dispatchOnly, so the browser can never load it. Drop dispatchOnly from the query, or point the reference at a query without it.`,
  });
}

const PROBE_ROUTE_ID = "00000000-0000-4000-8000-000000000000";

// Panel gates run with an empty payload; a screen gate with `idParam` runs with the route id
// under that key. A query needing anything more would fail on every call and the
// screen/panel would stay unavailable with no hint.
function checkVisibleWhenQueryRef(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  query: string,
  buildPrefix: () => string,
  idParam?: string,
): void {
  checkQueryRef(queryHandlers, query, buildPrefix);
  const handler = queryHandlers.get(query);
  // skip: unknown handler, checkQueryRef already threw
  if (handler === undefined) return;
  const probe = idParam === undefined ? {} : { [idParam]: PROBE_ROUTE_ID };
  // skip: the query parses what the gate sends
  if (handler.schema.safeParse(probe).success) return;
  throw bootRuleError(QUERY_RULES.visibleWhenRequiresInput, {
    message:
      idParam === undefined
        ? `${buildPrefix()} query "${query}" requires input; visibleWhen queries run with an empty payload. ` +
          "Make the query's input fields optional, use a query without required input, or (projectionDetail only) set visibleWhen.idParam to receive the route id."
        : `${buildPrefix()} query "${query}" requires input beyond idParam "${idParam}"; visibleWhen queries run with only the route id under that key. ` +
          `Make the other input fields optional or fix idParam "${idParam}".`,
  });
}

function checkDownloadQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  actionPrefix: string,
  actions: readonly (ListRowAction | ProjectionDetailAction)[] | undefined,
): void {
  for (const action of actions ?? []) {
    if (action.kind !== "download") continue;
    checkQueryRef(queryHandlers, action.query, () => `${actionPrefix} "${action.id}" download`);
  }
}

function checkFieldsSectionQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  where: string,
  section: Parameters<typeof sectionFieldSpecs>[0],
): void {
  for (const fieldSpec of sectionFieldSpecs(section)) {
    const { field, fillAction, aiAssist } = normalizeEditField(fieldSpec);
    if (aiAssist !== undefined) {
      checkQueryRef(queryHandlers, aiAssist.query, () => `${where} field "${field}" aiAssist`);
    }
    if (fillAction === undefined) continue;
    checkQueryRef(queryHandlers, fillAction.query, () => `${where} field "${field}" fillAction`);
  }
}

// relatedList is currently only reachable on projectionDetail — screens.ts
// rejects it outright on entityEdit/actionForm/configEdit. Walking
// the shared EditLayout uniformly here (instead of excluding those three
// types) keeps this collector correct if that restriction is ever lifted.
function checkEditLayoutQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  where: string,
  layout: EditLayout,
): void {
  for (const section of layout.sections) {
    if (isFieldsEditSection(section)) checkFieldsSectionQueryRefs(queryHandlers, where, section);
    if (section.kind === "writeForm") {
      checkFormFieldQueryRefs(
        queryHandlers,
        `${where} writeForm section "${section.title ?? section.id}"`,
        section.fieldDefs,
      );
    }
    if (section.kind !== "relatedList") continue;
    const sectionWhere = `${where} relatedList section "${section.title}"`;
    checkQueryRef(queryHandlers, section.query, () => sectionWhere);
    checkDownloadQueryRefs(queryHandlers, `${sectionWhere} rowAction`, section.rowActions);
  }
}

function checkDashboardQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  where: string,
  screen: DashboardScreenDefinition,
): void {
  if (screen.record?.query !== undefined) {
    checkQueryRef(queryHandlers, screen.record.query, () => `${where} record`);
  }
  if (screen.headerSubtitle !== undefined) {
    checkQueryRef(queryHandlers, screen.headerSubtitle.query, () => `${where} headerSubtitle`);
  }
  for (const action of screen.headerActions ?? []) {
    const actionWhere = `${where} headerActions "${action.id}"`;
    checkQueryRef(queryHandlers, action.query, () => actionWhere);
    checkActionGateQueryRefs(queryHandlers, action, actionWhere);
  }
  for (const action of screen.headerNavigation ?? []) {
    checkActionGateQueryRefs(queryHandlers, action, `${where} headerNavigation "${action.id}"`);
  }
  if (screen.emptyStart !== undefined) {
    checkQueryRef(queryHandlers, screen.emptyStart.query, () => `${where} emptyStart`);
    for (const action of screen.emptyStart.actions) {
      checkActionGateQueryRefs(queryHandlers, action, `${where} emptyStart action "${action.id}"`);
    }
  }
  checkDashboardPanelQueryRefs(queryHandlers, where, screen.panels);
  for (const panel of screen.panels) {
    if (panel.kind !== "list") continue;
    checkDownloadQueryRefs(
      queryHandlers,
      `${where} panel "${panel.id}" rowAction`,
      panel.rowActions,
    );
  }
  if (screen.filter?.optionsQuery !== undefined) {
    checkQueryRef(
      queryHandlers,
      screen.filter.optionsQuery,
      () => `${where} filter "${screen.filter?.id}"`,
    );
  }
}

function checkActionGateQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  action: Pick<ToolbarAction, "visibleWhen" | "disabled">,
  where: string,
): void {
  if (typeof action.disabled === "object") {
    checkVisibleWhenQueryRef(queryHandlers, action.disabled.query, () => `${where} disabled`);
  }
  if (action.visibleWhen !== undefined) {
    checkVisibleWhenQueryRef(queryHandlers, action.visibleWhen.query, () => `${where} visibleWhen`);
  }
}

function checkDashboardPanelQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  where: string,
  panels: readonly DashboardPanelDefinition[],
): void {
  for (const panel of panels) {
    if (panel.visibleWhen !== undefined) {
      checkVisibleWhenQueryRef(
        queryHandlers,
        panel.visibleWhen.query,
        () =>
          `${where} ${panel.kind === "screen" ? "screen-panel" : "panel"} "${panel.id}" visibleWhen`,
      );
    }
    if (panel.kind === "screen" || panel.kind === "custom") continue;
    if (panel.kind === "stat-group") {
      for (const stat of panel.stats) {
        checkQueryRef(
          queryHandlers,
          stat.query,
          () => `${where} stat-group "${panel.id}" child "${stat.id}"`,
        );
      }
      continue;
    }
    // skip: a text panel without a query shows only its static blocks
    if (panel.query === undefined) continue;
    checkQueryRef(queryHandlers, panel.query, () => `${where} panel "${panel.id}"`);
  }
}

function checkFormFieldQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  where: string,
  fields: Readonly<Record<string, FieldDefinition>>,
): void {
  for (const [fieldName, field] of Object.entries(fields)) {
    // Only the dispatchOnly gate: a form reference's optionsQuery has no registration rule at boot yet.
    if (field.type === "reference" && field.optionsQuery !== undefined) {
      assertNotDispatchOnlyQuery(
        queryHandlers.get(field.optionsQuery),
        field.optionsQuery,
        () => `${where} reference field "${fieldName}" optionsQuery`,
      );
    }
    if (field.type !== "select" && field.type !== "multiSelect") continue;
    for (const option of ["optionsQuery", "optionsAvailabilityQuery"] as const) {
      const query = field[option];
      if (query === undefined) continue;
      checkQueryRef(
        queryHandlers,
        query,
        () => `${where} ${field.type} field "${fieldName}" ${option}`,
      );
    }
  }
}

type EditFormScreenDefinition = Extract<
  ScreenDefinition,
  { readonly type: "entityEdit" | "actionForm" | "configEdit" | "secretMint" }
>;

function checkFormLoadQueryRef(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  where: string,
  screen: Extract<ScreenDefinition, { readonly type: "actionForm" | "secretMint" }>,
): void {
  // skip: no load declared
  if (screen.load === undefined) return;
  checkQueryRef(queryHandlers, screen.load.query, () => `${where} load`);
  // A singleton load sends no id, so a query that requires input would fail on every open.
  const loadHandler = queryHandlers.get(screen.load.query);
  if (
    (screen.type === "secretMint" || screen.load.singleton === true) &&
    loadHandler !== undefined &&
    !loadHandler.schema.safeParse({}).success
  ) {
    throw bootRuleError(QUERY_RULES.singletonLoadRequiresInput, {
      message:
        `${where} ${screen.type === "secretMint" ? "load" : "load.singleton"} query "${screen.load.query}" ` +
        "requires input; a singleton load runs with an empty payload. Make the query's input fields optional.",
    });
  }
}

function checkEditFormScreenQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  site: ScreenSite,
  screen: EditFormScreenDefinition,
): void {
  const { featureName, screenId, where } = site;
  checkEditLayoutQueryRefs(queryHandlers, where, screen.layout);
  if (screen.type === "actionForm" && screen.fillOnChange !== undefined) {
    checkQueryRef(queryHandlers, screen.fillOnChange.query, () => `${where} fillOnChange`);
  }
  if (screen.type === "actionForm" || screen.type === "secretMint") {
    checkFormLoadQueryRef(queryHandlers, where, screen);
  }
  if (screen.type === "actionForm" && screen.preview !== undefined) {
    checkQueryRef(queryHandlers, screen.preview.query, () => `${where} preview`);
  }
  if (screen.type === "entityEdit") {
    const detailQuery = `${toKebab(featureName)}:query:${toKebab(screen.entity)}:detail`;
    assertNotDispatchOnlyQuery(queryHandlers.get(detailQuery), detailQuery, () => where);
  } else {
    checkFormFieldQueryRefs(queryHandlers, where, screen.fields);
  }
  if (screen.type === "secretMint" && screen.confirm !== undefined) {
    const confirmWhere = screenSite(featureName, screenId, "secretMint confirm").where;
    checkFormFieldQueryRefs(queryHandlers, confirmWhere, screen.confirm.fields);
  }
}

type ListScreenDefinition = Extract<
  ScreenDefinition,
  { readonly type: "projectionList" | "entityList" }
>;

// The list always sends `ids`; a closed input object without it would reject every decoration call.
function checkRowDecorationQueryRef(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  where: string,
  screen: ListScreenDefinition,
): void {
  const decoration = screen.rowDecoration;
  // skip: no rowDecoration declared
  if (decoration === undefined) return;
  const prefix = `${where} rowDecoration`;
  checkQueryRef(queryHandlers, decoration.query, () => prefix);
  const inputShape = getZodObjectShape(queryHandlers.get(decoration.query)?.schema);
  // skip: unregistered or non-introspectable input schema, nothing to pin
  if (inputShape === undefined || "ids" in inputShape) return;
  throw bootRuleError(LIST_ROW_GUIDANCE_RULES.rowDecorationIdsMissing, {
    message: `${prefix} query "${decoration.query}" does not declare "ids" in its input schema. The list sends the loaded row ids as "ids"; add ids: z.array(z.string()).`,
  });
}

function checkListScreenQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  site: ScreenSite,
  screen: ListScreenDefinition,
): void {
  const { featureName, where } = site;
  if (screen.type === "projectionList") {
    checkQueryRef(queryHandlers, screen.query, () => where);
  } else {
    // The renderer loads the entity's own list query; no registration rule exists for it yet.
    const listQuery = `${toKebab(featureName)}:query:${toKebab(screen.entity)}:list`;
    assertNotDispatchOnlyQuery(queryHandlers.get(listQuery), listQuery, () => where);
  }
  for (const action of screen.toolbarActions ?? []) {
    const actionWhere = `${where} toolbarAction "${action.id}"`;
    checkActionGateQueryRefs(queryHandlers, action, actionWhere);
    if (action.kind === "exportCsv" || action.kind === "download") {
      checkQueryRef(queryHandlers, action.query, () => `${actionWhere} ${action.kind}`);
    }
  }
  checkDownloadQueryRefs(queryHandlers, `${where} rowAction`, screen.rowActions);
  checkRowDecorationQueryRef(queryHandlers, where, screen);
  for (const ref of screen.namedFilters ?? []) {
    const query = ref.emptyState?.paramsQuery;
    if (query === undefined) continue;
    checkQueryRef(
      queryHandlers,
      query,
      () => `${where} namedFilters "${ref.id}" emptyState.paramsQuery`,
    );
  }
  if (screen.type === "entityList" && screen.expandableRow !== undefined) {
    const { query, title } = screen.expandableRow;
    checkQueryRef(queryHandlers, query, () => `${where} expandableRow "${title}"`);
  }
}

function checkTimelineQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  where: string,
  screen: Extract<ScreenDefinition, { readonly type: "timeline" }>,
): void {
  for (const lane of screen.lanes) {
    checkQueryRef(queryHandlers, lane.query, () => `${where} lane "${lane.id}"`);
  }
  checkDashboardPanelQueryRefs(queryHandlers, where, screen.panels ?? []);
  if (screen.actionsRecordQuery !== undefined) {
    checkQueryRef(queryHandlers, screen.actionsRecordQuery, () => `${where} actionsRecordQuery`);
  }
}

function checkScreenQueryRefs(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  site: ScreenSite,
  screen: ScreenDefinition,
): void {
  const { where } = site;
  if (screen.visibleWhen !== undefined) {
    const { query, idParam } = screen.visibleWhen;
    if (idParam !== undefined && screen.type !== "projectionDetail") {
      throw bootRuleError(QUERY_RULES.visibleWhenIdParamUnsupported, {
        message:
          `${where} visibleWhen.idParam is only supported on projectionDetail, ` +
          "where the route always carries a record id. Remove idParam or use a projectionDetail screen.",
      });
    }
    checkVisibleWhenQueryRef(queryHandlers, query, () => `${where} visibleWhen`, idParam);
  }
  if (screen.type === "projectionList" || screen.type === "entityList") {
    checkListScreenQueryRefs(queryHandlers, site, screen);
  } else if (screen.type === "projectionDetail") {
    checkQueryRef(queryHandlers, screen.query, () => where);
    checkEditLayoutQueryRefs(queryHandlers, where, screen.layout);
    checkDownloadQueryRefs(queryHandlers, `${where} action`, screen.actions);
  } else if (
    screen.type === "entityEdit" ||
    screen.type === "actionForm" ||
    screen.type === "configEdit" ||
    screen.type === "secretMint"
  ) {
    checkEditFormScreenQueryRefs(queryHandlers, site, screen);
  } else if (screen.type === "dashboard") {
    checkDashboardQueryRefs(queryHandlers, where, screen);
  } else if (screen.type === "timeline") {
    checkTimelineQueryRefs(queryHandlers, where, screen);
  }
}

export function validateQueryRefs(features: readonly FeatureDefinition[]): void {
  const queryHandlers = buildQueryHandlerMap(features);
  for (const feature of features) {
    for (const [keyName, keyDef] of Object.entries(feature.configKeys)) {
      if (keyDef.optionsQuery === undefined) continue;
      checkQueryRef(
        queryHandlers,
        keyDef.optionsQuery,
        () => `[Feature ${feature.name}] Config key "${keyName}" optionsQuery`,
      );
    }
    for (const [navId, nav] of Object.entries(feature.navs)) {
      if (nav.badge === undefined) continue;
      checkQueryRef(
        queryHandlers,
        nav.badge.query,
        () => `[Feature ${feature.name}] Nav entry "${navId}" badge`,
      );
    }
    for (const [screenId, screen] of Object.entries(feature.screens)) {
      checkScreenQueryRefs(queryHandlers, screenSite(feature.name, screenId, screen.type), screen);
    }
  }
}
