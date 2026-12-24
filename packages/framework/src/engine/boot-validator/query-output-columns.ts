import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import type {
  ActionFormScreenDefinition,
  DashboardListPanel,
  DashboardPanelVisibility,
  DashboardScreenDefinition,
  DashboardStatPanel,
  EditLayout,
  EditRelatedListSection,
  EntityListScreenDefinition,
  FieldCondition,
  ListColumnSpec,
  ListRowAction,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import type { ZodType } from "zod";
import { isPagedQueryHandler } from "../define-handler.ts";
import {
  conditionFields,
  isFieldsEditSection,
  normalizeEditField,
  normalizeListColumn,
  sectionFieldSpecs,
} from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { buildQueryHandlerMap } from "./projection-list-screens.ts";
import {
  detailGuidanceFieldRefs,
  listGuidanceFieldRefs,
  phoneRowFieldRefs,
} from "./query-output-guidance.ts";
import { QUERY_RULES } from "./query-rules.ts";
import { validateActionFieldRefs } from "./screens.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import { type ScreenSite, screenSite } from "./screens-nav-targets.ts";
import { getZodArrayFieldElementShape, getZodObjectShape, getZodRowShape } from "./zod-shape.ts";

// Query handlers can now declare `outputSchema` (the Zod shape of
// their actual return value). This validator is entirely opt-in and
// additive — a handler without `outputSchema`, or one whose declared shape
// this can't introspect (e.g. a z.union), leaves every check below a no-op,
// same "capability absent, no throw" policy as the input-schema checks in
// projection-list-screens.ts. Must run after validateQueryRefs:
// an unresolvable query QN is that validator's job to report — by the time
// this runs every `query` string here already resolves.

type ShapeLookup = Record<string, ZodType>;
type QueryHandlers = ReadonlyMap<string, QueryHandlerDef>;

// The fields a query is known to answer with; no shape means nothing can be checked.
type QuerySource = { readonly query: string; readonly shape: ShapeLookup | undefined };

function checkFieldExists(
  shape: ShapeLookup | undefined,
  field: string,
  buildMessage: () => string,
): void {
  // skip: capability absent (no introspectable shape) or field already present — nothing to validate
  if (shape === undefined || field in shape) return;
  throw bootRuleError(QUERY_RULES.outputFieldMissing, { message: buildMessage() });
}

function checkReferencedField(source: QuerySource, field: string, subject: string): void {
  checkFieldExists(
    source.shape,
    field,
    () =>
      `${subject} references field "${field}" which is not present in query "${source.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
  );
}

// Unlike entity-list-screens.ts, `label` does not exempt a column here: query
// screens label nearly every column, so that exemption would leave the check
// validating nothing. Only an explicit `virtual: true` skips the shape check.
function checkColumnFields(
  rows: QuerySource,
  columns: readonly ListColumnSpec[],
  where: string,
): void {
  for (const column of columns) {
    const { field, virtual } = normalizeListColumn(column);
    // A virtual column is a computed cell drawn by a renderer, not a row field.
    if (virtual === true) continue;
    checkFieldExists(
      rows.shape,
      field,
      () =>
        `${where} column "${field}" is not present in query "${rows.query}"'s outputSchema — check for a typo, or set virtual: true on it to mark it a virtual/computed column.`,
    );
  }
}

// A paged handler (definePagedQueryHandler) whose outputSchema describes the
// row shape directly instead of the `{ rows, nextCursor, total? }` envelope
// would otherwise fail silently: getZodRowShape finds no "rows" key and every
// column check above just no-ops, so the author believes columns are checked
// when none are. Catches only the realistic mistake (envelope has no "rows"
// field at all) — an introspectable schema that isn't even a ZodObject is
// still "capability absent" per the module policy above.
function checkPagedHandlerOutputSchemaShape(queryHandlers: QueryHandlers): void {
  for (const [qn, handler] of queryHandlers) {
    if (!isPagedQueryHandler(handler) || handler.outputSchema === undefined) continue;
    const shape = getZodObjectShape(handler.outputSchema);
    if (shape === undefined || "rows" in shape) continue;
    throw bootRuleError(QUERY_RULES.pagedOutputWithoutRows, {
      message: `Query handler "${qn}" is a paged handler (definePagedQueryHandler) but its outputSchema does not describe the paged envelope { rows: [...], nextCursor, total? } — it has no "rows" field. Did you pass the row schema instead of wrapping it in the envelope?`,
    });
  }
}

// Usage-site twin of checkPagedHandlerOutputSchemaShape: a plain
// r.queryHandler/defineQueryHandler feeding a list surface has no paged
// brand, so declaring the row shape instead of the `{ rows, ... }` envelope
// would otherwise make every column check below a silent no-op.
function listRowShapeOf(
  outputSchema: ZodType | undefined,
  queryQn: string,
  usage: string,
): ShapeLookup | undefined {
  const rowShape = getZodRowShape(outputSchema);
  if (rowShape !== undefined) return rowShape;
  const envelopeShape = getZodObjectShape(outputSchema);
  // skip: no introspectable object schema (absent / union) — capability absent per module policy
  if (envelopeShape === undefined || "rows" in envelopeShape) return undefined;
  throw bootRuleError(QUERY_RULES.listSourceOutputWithoutRows, {
    message: `${usage} uses query "${queryQn}" as a list source, but its outputSchema does not describe the paged envelope { rows: [...], nextCursor, total? } — it has no "rows" field. Did you pass the row schema instead of wrapping it in the envelope?`,
  });
}

function resolveListRows(queryHandlers: QueryHandlers, query: string, usage: string): QuerySource {
  const shape = listRowShapeOf(queryHandlers.get(query)?.outputSchema, query, usage);
  return { query, shape };
}

// Row fields a projectionList may name: its list rows plus the rowDecoration rows. An
// undeclared decoration outputSchema could add any field, so then nothing can be pinned.
function resolveProjectionListRows(
  queryHandlers: QueryHandlers,
  usage: string,
  screen: ProjectionListScreenDefinition,
): QuerySource {
  const rows = resolveListRows(queryHandlers, screen.query, usage);
  const { rowDecoration } = screen;
  if (rows.shape === undefined || rowDecoration === undefined) return rows;
  const decoration = resolveListRows(
    queryHandlers,
    rowDecoration.query,
    `${usage} rowDecoration`,
  ).shape;
  const shape = decoration === undefined ? undefined : { ...rows.shape, ...decoration };
  return { query: screen.query, shape };
}

function checkProjectionListOutputColumns(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  screen: ProjectionListScreenDefinition,
): void {
  const rows = resolveProjectionListRows(queryHandlers, site.where, screen);
  checkColumnFields(rows, screen.columns, site.where);
  checkRowActionTypeToConfirmFields(rows, screen.rowActions, site.where);
  for (const { option, field } of listGuidanceFieldRefs(screen)) {
    checkReferencedField(rows, field, `${site.where} ${option}`);
  }
}

function checkEditLayoutOutputColumns(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  layout: EditLayout,
): void {
  for (const section of layout.sections) {
    if (section.kind !== "relatedList") continue;
    const where = `${site.where} relatedList section "${section.title}"`;
    const rows = resolveListRows(queryHandlers, section.query, where);
    checkColumnFields(rows, section.columns, where);
    checkRelatedListColumnEditFields(rows, section, where);
    const { columns, phoneRow } = section;
    for (const { option, field } of listGuidanceFieldRefs({ columns, phoneRow })) {
      checkReferencedField(rows, field, `${where} ${option}`);
    }
    checkRelatedListRowConditions(rows, section, where);
  }
}

// buildCellEditor reads the edited value, the `when` fields and row.id from the
// section query's rows; a missing one leaves placeholder cells, an editor
// writing { id: "" } or a `when` that evaluates against undefined.
function checkRelatedListColumnEditFields(
  rows: QuerySource,
  section: EditRelatedListSection,
  where: string,
): void {
  for (const column of section.columns) {
    const { edit, field } = normalizeListColumn(column);
    if (edit === undefined) continue;
    const label = `column "${field}" edit`;
    checkReferencedField(rows, edit.field ?? field, `${where} ${label}.field`);
    checkReferencedField(rows, "id", `${where} ${label}`);
    checkVisibleWhenFields(rows, edit.when, `${label}.when`, `${where} ${label}.when`);
  }
}

// The confirm dialog reads typeToConfirm.field from the row; a name the row lacks keeps it locked.
function checkRowActionTypeToConfirmFields(
  rows: QuerySource,
  rowActions: readonly ListRowAction[] | undefined,
  where: string,
): void {
  for (const action of rowActions ?? []) {
    const typeToConfirm = "typeToConfirm" in action ? action.typeToConfirm : undefined;
    if (typeToConfirm === undefined || !("field" in typeToConfirm)) continue;
    const subject = `${where} rowAction "${action.id}" typeToConfirm.field`;
    checkReferencedField(rows, typeToConfirm.field, subject);
  }
}

// rowTone rules and rowAction `active` read the section's own row, like columns do.
function checkRelatedListRowConditions(
  rows: QuerySource,
  section: EditRelatedListSection,
  where: string,
): void {
  checkRowActionTypeToConfirmFields(rows, section.rowActions, where);
  for (const action of section.rowActions ?? []) {
    if (
      action.kind === "navigate" ||
      action.kind === "clientAction" ||
      action.kind === "download"
    ) {
      continue;
    }
    checkVisibleWhenFields(
      rows,
      action.active?.when,
      `rowAction "${action.id}" active.when`,
      `${where} rowAction "${action.id}" active.field`,
    );
  }
  const toneRules = section.rowTone === undefined ? [] : [section.rowTone].flat();
  for (const rule of toneRules) {
    checkVisibleWhenFields(rows, rule, "rowTone", `${where} rowTone`);
  }
}

// The shape check runs first: an empty `all` has no fields, so the field check
// below would pass it and `evalFieldCondition` would treat it as true.
function checkVisibleWhenFields(
  source: QuerySource,
  visibleWhen: FieldCondition | undefined,
  where: string,
  subject = where,
): void {
  if (visibleWhen === undefined || typeof visibleWhen === "boolean") return;
  assertConditionShape(where, visibleWhen);
  for (const field of conditionFields(visibleWhen)) {
    checkReferencedField(source, field, subject);
  }
}

type DetailHeader = NonNullable<ProjectionDetailScreenDefinition["header"]>;

const OPTIONAL_HEADER_FIELDS = [
  "shortTitle",
  "narrowSubtitle",
  "subtitleHref",
  "status",
  "secondaryStatus",
  "statusToneField",
] as const;

function checkHeaderFields(
  header: DetailHeader,
  checkRecordField: (field: string, option: string) => void,
): void {
  checkRecordField(header.title, "header.title");
  const { subtitle } = header;
  for (const part of typeof subtitle === "string" ? [subtitle] : (subtitle ?? [])) {
    if (typeof part === "string") {
      checkRecordField(part, "header.subtitle");
      continue;
    }
    checkRecordField(part.field, "header.subtitle");
    if (part.navigate?.entityId !== undefined) {
      checkRecordField(part.navigate.entityId, "header.subtitle");
    }
  }
  for (const part of OPTIONAL_HEADER_FIELDS) {
    const field = header[part];
    if (field !== undefined) checkRecordField(field, `header.${part}`);
  }
}

function checkProjectionDetailOutputFields(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  screen: ProjectionDetailScreenDefinition,
): void {
  const record = {
    query: screen.query,
    shape: getZodObjectShape(queryHandlers.get(screen.query)?.outputSchema),
  };
  const checkRecordField = (field: string, option: string): void =>
    checkReferencedField(record, field, `${site.where} ${option}`);
  const { header, recordTitleField } = screen;
  if (header !== undefined) checkHeaderFields(header, checkRecordField);
  if (recordTitleField !== undefined) checkRecordField(recordTitleField, "recordTitleField");
  for (const metric of screen.metrics ?? []) {
    checkRecordField(metric.field, "metrics");
    checkVisibleWhenFields(
      record,
      metric.visibleWhen,
      `${site.where} metric "${metric.field}" visibleWhen`,
    );
  }
  for (const { option, field } of detailGuidanceFieldRefs(screen)) {
    checkRecordField(field, option);
  }
  checkDetailSectionFields(record, site.where, screen.layout);
  checkRecordActionFieldRefs(record.shape, site, screen);
}

// relatedList toolbarActions and field actions evaluate against the ENCLOSING
// record, not the relatedList's own row, so their field refs are pinned to this
// screen's outputSchema shape instead of an entity's field map.
function checkRecordActionFieldRefs(
  recordShape: ShapeLookup | undefined,
  site: ScreenSite,
  screen: ProjectionDetailScreenDefinition,
): void {
  // skip: no introspectable outputSchema, same additive policy as the rest of this module.
  if (recordShape === undefined) return;
  const fieldNames = new Set(Object.keys(recordShape));
  for (const section of screen.layout.sections) {
    if (section.kind !== "relatedList") continue;
    for (const action of section.toolbarActions ?? []) {
      validateActionFieldRefs(
        site,
        { actionKind: "toolbarAction", actionId: action.id, action },
        { fieldNames, rowMeta: new Set() },
      );
    }
  }
  for (const section of screen.layout.sections) {
    if (!isFieldsEditSection(section)) continue;
    for (const spec of sectionFieldSpecs(section)) {
      const { field, actions } = normalizeEditField(spec);
      for (const action of actions ?? []) {
        validateActionFieldRefs(
          site,
          { actionKind: "fieldAction", actionId: `${field}.${action.id}`, action },
          { fieldNames, rowMeta: new Set() },
        );
      }
    }
  }
}

type DetailSection = ProjectionDetailScreenDefinition["layout"]["sections"][number];

function detailSectionWhere(prefix: string, section: DetailSection): string {
  return `${prefix} section "${section.title ?? section.id ?? "(untitled)"}"`;
}

function checkSeriesSectionFields(
  record: QuerySource,
  prefix: string,
  section: Extract<DetailSection, { kind: "stepList" | "chart" }>,
): void {
  const where = `${prefix} ${section.kind} section "${section.title ?? section.id ?? "(untitled)"}"`;
  checkReferencedField(record, section.field, where);
  const optionFields =
    section.kind === "stepList"
      ? ([
          ["titleField", section.titleField],
          ["subtitleField", section.subtitleField],
        ] as const)
      : ([["subtitleField", section.subtitleField]] as const);
  for (const [option, field] of optionFields) {
    if (field === undefined) continue;
    checkReferencedField(record, field, `${where} ${option}`);
  }
}

function checkSectionReferenceFields(
  record: QuerySource,
  prefix: string,
  section: DetailSection,
): void {
  const where = detailSectionWhere(prefix, section);
  const countField = "countField" in section ? section.countField : undefined;
  if (countField !== undefined) {
    const subject = `${prefix} section "${section.title ?? "(untitled)"}" countField`;
    checkReferencedField(record, countField, subject);
  }
  if (section.kind === "relatedList") {
    if (section.descriptionField !== undefined) {
      checkReferencedField(record, section.descriptionField, `${where} descriptionField`);
    }
    for (const facet of section.facets ?? []) {
      if (facet.type !== "select" || facet.optionTonesField === undefined) continue;
      const subject = `${where} facet "${facet.field}" optionTonesField`;
      checkReferencedField(record, facet.optionTonesField, subject);
    }
  }
  checkVisibleWhenFields(record, section.visibleWhen, `${where} visibleWhen`);
  checkVisibleWhenFields(
    record,
    section.kind === "relatedList" ? section.rowActionsWhen : undefined,
    `${where} rowActionsWhen`,
  );
}

// Field-grid sections read the enclosing record (the query result), so a typo
// is a silently-empty cell. writeForm sections are skipped on purpose: their
// fields are form inputs defined by `fieldDefs`, not necessarily record keys.
function checkDetailSectionFields(
  record: QuerySource,
  prefix: string,
  layout: ProjectionDetailScreenDefinition["layout"],
): void {
  for (const section of layout.sections) {
    checkSectionReferenceFields(record, prefix, section);
    if (section.kind === "stepList" || section.kind === "chart") {
      checkSeriesSectionFields(record, prefix, section);
      continue;
    }
    if (section.kind !== undefined && section.kind !== "fields") continue;
    const where = detailSectionWhere(prefix, section);
    for (const entry of sectionFieldSpecs(section)) {
      const field = typeof entry === "string" ? entry : entry.field;
      checkReferencedField(record, field, where);
    }
  }
}

// A panel with resultField reads one field of the answer, so its field checks run against that field's schema.
function panelOutputSchema(
  queryHandlers: QueryHandlers,
  panel: { readonly query: string; readonly resultField?: string },
  owner: string,
): ZodType | undefined {
  const outputSchema = queryHandlers.get(panel.query)?.outputSchema;
  const { resultField } = panel;
  if (resultField === undefined) return outputSchema;
  const answer = { query: panel.query, shape: getZodObjectShape(outputSchema) };
  checkReferencedField(answer, resultField, `${owner} resultField`);
  return answer.shape?.[resultField];
}

const STAT_PANEL_FIELD_SLOTS = [
  "valueField",
  "labelField",
  "subField",
  "subToneField",
  "toneField",
  "deltaField",
  "deltaDirectionField",
  "deltaToneField",
] as const;

// Stat panels' query contract is a flat record (not the paged `{ rows }`
// envelope) — see DashboardStatPanel's doc in screen.ts — so this checks
// the handler's outputSchema shape directly, not its row shape.
function checkDashboardStatPanelFields(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  panel: DashboardStatPanel,
): void {
  const where = `${site.where} panel "${panel.id}"`;
  const record = {
    query: panel.query,
    shape: getZodObjectShape(panelOutputSchema(queryHandlers, panel, where)),
  };
  for (const slot of STAT_PANEL_FIELD_SLOTS) {
    const field = panel[slot];
    if (field !== undefined) checkReferencedField(record, field, `${where} ${slot}`);
  }
}

// visibleWhen reads a flat record like stat panels; a typo'd field would hide
// the panel or screen forever without any message.
function checkVisibleWhenField(
  queryHandlers: QueryHandlers,
  visibleWhen: DashboardPanelVisibility | undefined,
  owner: string,
): void {
  // skip: always visible, no field to check
  if (visibleWhen === undefined) return;
  const { query, field } = visibleWhen;
  const shape = getZodObjectShape(queryHandlers.get(query)?.outputSchema);
  checkReferencedField({ query, shape }, field, `${owner} visibleWhen`);
}

// Without an introspectable output shape the only fields known to exist are the panel's own columns.
function checkRowFieldsAreColumns(
  site: ScreenSite,
  panel: DashboardListPanel,
  refs: readonly { readonly option: string; readonly field: string }[],
): void {
  const columnFields = new Set(panel.columns.map((column) => normalizeListColumn(column).field));
  for (const { option, field } of refs) {
    if (columnFields.has(field)) continue;
    const isNarrow = option.startsWith("narrow.");
    const isNewRowLink = option === "rowLink.screenField" || option === "rowLink.paramsField";
    if (!isNarrow && !isNewRowLink) continue;
    throw bootRuleError(
      isNarrow ? DASHBOARD_RULES.listNarrowFieldUnknown : DASHBOARD_RULES.listRowLinkInvalid,
      {
        message: `${site.where} list-panel "${panel.id}" ${option} names "${field}", but query "${panel.query}" declares no outputSchema, so only a column of the panel can be checked. Declare the outputSchema or use a column.`,
      },
    );
  }
}

function checkDashboardListPanelFields(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  panel: DashboardListPanel,
): void {
  const usage = `${site.where} panel "${panel.id}"`;
  const outputSchema = panelOutputSchema(queryHandlers, panel, usage);
  const rows = { query: panel.query, shape: listRowShapeOf(outputSchema, panel.query, usage) };
  checkColumnFields(rows, panel.columns, usage);
  const { rowLink, narrow } = panel;
  const rowLinkRefs = [
    { option: "rowLink.paramField", field: rowLink?.paramField },
    { option: "rowLink.screenField", field: rowLink?.screenField },
    { option: "rowLink.paramsField", field: rowLink?.paramsField },
    { option: "narrow.titleField", field: narrow?.titleField },
    { option: "narrow.field", field: narrow?.field },
  ].flatMap(({ option, field }) => (field === undefined ? [] : [{ option, field }]));
  if (rows.shape === undefined) checkRowFieldsAreColumns(site, panel, rowLinkRefs);
  for (const { option, field } of [...listGuidanceFieldRefs(panel), ...rowLinkRefs]) {
    checkReferencedField(rows, field, `${site.where} list-panel "${panel.id}" ${option}`);
  }
}

function checkDashboardOutputFields(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  screen: DashboardScreenDefinition,
): void {
  const { headerSubtitle } = screen;
  if (headerSubtitle !== undefined) {
    const { query, field } = headerSubtitle;
    const shape = getZodObjectShape(queryHandlers.get(query)?.outputSchema);
    checkReferencedField({ query, shape }, field, `${site.where} headerSubtitle`);
  }
  for (const action of screen.headerNavigation ?? []) {
    const where = `${site.where} headerNavigation "${action.id}"`;
    if (typeof action.disabled === "object") {
      checkVisibleWhenField(queryHandlers, action.disabled, `${where} disabled`);
    }
    checkVisibleWhenField(queryHandlers, action.visibleWhen, where);
  }
  for (const panel of screen.panels) {
    checkDashboardPanelOutputFields(queryHandlers, site, panel);
  }
}

function checkDashboardPanelOutputFields(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  panel: DashboardScreenDefinition["panels"][number],
): void {
  const noun = panel.kind === "screen" ? "screen-panel" : "panel";
  checkVisibleWhenField(queryHandlers, panel.visibleWhen, `${site.where} ${noun} "${panel.id}"`);
  const owner = `${site.where} panel "${panel.id}"`;
  if (panel.kind === "stat") {
    checkDashboardStatPanelFields(queryHandlers, site, panel);
  } else if (panel.kind === "stat-group") {
    for (const stat of panel.stats) {
      checkDashboardStatPanelFields(queryHandlers, site, stat);
    }
  } else if (panel.kind === "list") {
    checkDashboardListPanelFields(queryHandlers, site, panel);
  } else if (panel.kind === "chart" || panel.kind === "feed" || panel.kind === "progress-list") {
    // Fixed query-result contract, no author-declared field names; only resultField is checked.
    panelOutputSchema(queryHandlers, panel, owner);
  } else if (panel.kind === "text" && panel.query !== undefined) {
    panelOutputSchema(
      queryHandlers,
      {
        query: panel.query,
        ...(panel.resultField !== undefined && { resultField: panel.resultField }),
      },
      owner,
    );
  }
}

function checkToolbarVisibleWhenFields(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  screen: Extract<ScreenDefinition, { readonly type: "projectionList" | "entityList" }>,
): void {
  for (const action of screen.toolbarActions ?? []) {
    const owner = `${site.where} toolbarAction "${action.id}"`;
    checkVisibleWhenField(queryHandlers, action.visibleWhen, owner);
    if (typeof action.disabled === "object") {
      checkVisibleWhenField(queryHandlers, action.disabled, owner);
    }
  }
}

function checkExpandableRowColumns(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  expandableRow: EntityListScreenDefinition["expandableRow"],
): void {
  // skip: no expandableRow declared
  if (expandableRow === undefined) return;
  const where = `${site.where} expandableRow "${expandableRow.title}"`;
  const rows = resolveListRows(queryHandlers, expandableRow.query, where);
  checkColumnFields(rows, expandableRow.columns, where);
  for (const { option, field } of phoneRowFieldRefs(expandableRow.phoneRow)) {
    checkReferencedField(rows, field, `${where} ${option}`);
  }
}

function checkScreenOutputColumns(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  screen: ScreenDefinition,
): void {
  checkVisibleWhenField(queryHandlers, screen.visibleWhen, site.where);
  if (screen.type === "projectionList") {
    checkToolbarVisibleWhenFields(queryHandlers, site, screen);
    checkProjectionListOutputColumns(queryHandlers, site, screen);
  } else if (screen.type === "entityList") {
    checkToolbarVisibleWhenFields(queryHandlers, site, screen);
    checkExpandableRowColumns(queryHandlers, site, screen.expandableRow);
  } else if (screen.type === "projectionDetail") {
    checkProjectionDetailOutputFields(queryHandlers, site, screen);
    checkEditLayoutOutputColumns(queryHandlers, site, screen.layout);
  } else if (
    screen.type === "entityEdit" ||
    screen.type === "actionForm" ||
    screen.type === "configEdit" ||
    screen.type === "secretMint"
  ) {
    checkEditLayoutOutputColumns(queryHandlers, site, screen.layout);
    if (screen.type === "actionForm") {
      checkSummaryLoadFields(queryHandlers, site, screen);
      checkPreviewOutputFields(queryHandlers, site, screen);
    }
  } else if (screen.type === "dashboard") {
    checkDashboardOutputFields(queryHandlers, site, screen);
  }
}

// summary.paramsFromLoad reads the raw load result, so each name must be an output field of the load query.
function checkSummaryLoadFields(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  screen: ActionFormScreenDefinition,
): void {
  const shape = getZodObjectShape(
    screen.load === undefined ? undefined : queryHandlers.get(screen.load.query)?.outputSchema,
  );
  for (const field of screen.summary?.paramsFromLoad ?? []) {
    checkFieldExists(
      shape,
      field,
      () =>
        `${site.where} summary.paramsFromLoad references field "${field}" which is not present in load query "${screen.load?.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
}

// preview facts and list read the preview query's result, so each name must be an output field of it.
function checkPreviewOutputFields(
  queryHandlers: QueryHandlers,
  site: ScreenSite,
  screen: ActionFormScreenDefinition,
): void {
  const { preview } = screen;
  // skip: no preview declared
  if (preview === undefined) return;
  const outputSchema = queryHandlers.get(preview.query)?.outputSchema;
  const shape = getZodObjectShape(outputSchema);
  const missing = (what: string, field: string): string =>
    `${site.where} preview ${what} "${field}" is not present in query "${preview.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`;
  for (const fact of preview.facts ?? []) {
    checkFieldExists(shape, fact.field, () => missing("fact", fact.field));
  }
  if (preview.list === undefined) return;
  const listField = preview.list.field;
  checkFieldExists(shape, listField, () => missing("list field", listField));
  const rowShape = getZodArrayFieldElementShape(outputSchema, listField);
  for (const column of preview.list.columns) {
    checkFieldExists(rowShape, column.field, () => missing("list column", column.field));
  }
}

export function validateQueryOutputColumns(features: readonly FeatureDefinition[]): void {
  const queryHandlers = buildQueryHandlerMap(features);
  checkPagedHandlerOutputSchemaShape(queryHandlers);
  for (const feature of features) {
    for (const [screenId, screen] of Object.entries(feature.screens)) {
      const site = screenSite(feature.name, screenId, screen.type);
      checkScreenOutputColumns(queryHandlers, site, screen);
    }
  }
}
