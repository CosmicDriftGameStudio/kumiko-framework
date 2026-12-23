import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import type {
  ActionFormScreenDefinition,
  DashboardListPanel,
  DashboardPanelVisibility,
  DashboardScreenDefinition,
  DashboardStatPanel,
  EditLayout,
  EditRelatedListSection,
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
import { detailGuidanceFieldRefs, listGuidanceFieldRefs } from "./query-output-guidance.ts";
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

function checkFieldExists(
  shape: ShapeLookup | undefined,
  field: string,
  buildMessage: () => string,
): void {
  // skip: capability absent (no introspectable shape) or field already present — nothing to validate
  if (shape === undefined || field in shape) return;
  throw bootRuleError(QUERY_RULES.outputFieldMissing, { message: buildMessage() });
}

function checkReferencedField(
  shape: ShapeLookup | undefined,
  field: string,
  subject: string,
  query: string,
): void {
  checkFieldExists(
    shape,
    field,
    () =>
      `${subject} references field "${field}" which is not present in query "${query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
  );
}

// Unlike entity-list-screens.ts, `label` does not exempt a column here: query
// screens label nearly every column, so that exemption would leave the check
// validating nothing. Only an explicit `virtual: true` skips the shape check.
function checkColumnField(
  rowShape: ShapeLookup | undefined,
  column: ListColumnSpec,
  where: string,
  query: string,
): void {
  const { field, virtual } = normalizeListColumn(column);
  // skip: virtual column is a computed cell drawn by a renderer, not a row field
  if (virtual === true) return;
  checkFieldExists(
    rowShape,
    field,
    () =>
      `${where} column "${field}" is not present in query "${query}"'s outputSchema — check for a typo, or set virtual: true on it to mark it a virtual/computed column.`,
  );
}

// A paged handler (definePagedQueryHandler) whose outputSchema describes the
// row shape directly instead of the `{ rows, nextCursor, total? }` envelope
// would otherwise fail silently: getZodRowShape finds no "rows" key and every
// column check above just no-ops, so the author believes columns are checked
// when none are. Catches only the realistic mistake (envelope has no "rows"
// field at all) — an introspectable schema that isn't even a ZodObject is
// still "capability absent" per the module policy above.
function checkPagedHandlerOutputSchemaShape(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
): void {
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

function resolveListRowShape(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  queryQn: string,
  usage: string,
): ShapeLookup | undefined {
  return listRowShapeOf(queryHandlers.get(queryQn)?.outputSchema, queryQn, usage);
}

// Row fields a projectionList may name: its list rows plus the rowDecoration rows. An
// undeclared decoration outputSchema could add any field, so then nothing can be pinned.
function listRowShapeWithDecoration(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  rowShape: ShapeLookup | undefined,
  decoration: ProjectionListScreenDefinition["rowDecoration"],
  usage: string,
): ShapeLookup | undefined {
  if (rowShape === undefined || decoration === undefined) return rowShape;
  const decorationShape = resolveListRowShape(queryHandlers, decoration.query, usage);
  return decorationShape === undefined ? undefined : { ...rowShape, ...decorationShape };
}

function checkProjectionListOutputColumns(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  screen: ProjectionListScreenDefinition,
): void {
  const usage = `[Feature ${featureName}] Screen "${screenId}" (projectionList)`;
  const rowShape = listRowShapeWithDecoration(
    queryHandlers,
    resolveListRowShape(queryHandlers, screen.query, usage),
    screen.rowDecoration,
    `${usage} rowDecoration`,
  );
  for (const column of screen.columns) {
    checkColumnField(rowShape, column, usage, screen.query);
  }
  checkRowActionTypeToConfirmFields(rowShape, screen.rowActions, usage, screen.query);
  for (const { option, field } of listGuidanceFieldRefs(screen)) {
    checkReferencedField(rowShape, field, `${usage} ${option}`, screen.query);
  }
}

function checkEditLayoutOutputColumns(
  site: ScreenSite,
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  layout: EditLayout,
): void {
  for (const section of layout.sections) {
    if (section.kind !== "relatedList") continue;
    const where = `${site.where} relatedList section "${section.title}"`;
    const rowShape = resolveListRowShape(queryHandlers, section.query, where);
    for (const column of section.columns) {
      checkColumnField(rowShape, column, where, section.query);
    }
    checkRelatedListColumnEditFields(rowShape, section, where);
    for (const { option, field } of listGuidanceFieldRefs({ columns: section.columns })) {
      checkReferencedField(rowShape, field, `${where} ${option}`, section.query);
    }
    checkRelatedListRowConditions(rowShape, section, where);
  }
}

// buildCellEditor reads the edited value, the `when` fields and row.id from the
// section query's rows; a missing one leaves placeholder cells, an editor
// writing { id: "" } or a `when` that evaluates against undefined.
function checkRelatedListColumnEditFields(
  rowShape: ShapeLookup | undefined,
  section: EditRelatedListSection,
  where: string,
): void {
  for (const column of section.columns) {
    const { edit, field } = normalizeListColumn(column);
    if (edit === undefined) continue;
    const label = `column "${field}" edit`;
    const editField = edit.field ?? field;
    checkReferencedField(rowShape, editField, `${where} ${label}.field`, section.query);
    checkReferencedField(rowShape, "id", `${where} ${label}`, section.query);
    checkVisibleWhenFields(
      rowShape,
      edit.when,
      `${label}.when`,
      section.query,
      `${where} ${label}.when`,
    );
  }
}

// The confirm dialog reads typeToConfirm.field from the row; a name the row lacks keeps it locked.
function checkRowActionTypeToConfirmFields(
  rowShape: ShapeLookup | undefined,
  rowActions: readonly ListRowAction[] | undefined,
  where: string,
  query: string,
): void {
  for (const action of rowActions ?? []) {
    const typeToConfirm = "typeToConfirm" in action ? action.typeToConfirm : undefined;
    if (typeToConfirm === undefined || !("field" in typeToConfirm)) continue;
    const subject = `${where} rowAction "${action.id}" typeToConfirm.field`;
    checkReferencedField(rowShape, typeToConfirm.field, subject, query);
  }
}

// rowTone rules and rowAction `active` read the section's own row, like columns do.
function checkRelatedListRowConditions(
  rowShape: ShapeLookup | undefined,
  section: EditRelatedListSection,
  where: string,
): void {
  checkRowActionTypeToConfirmFields(rowShape, section.rowActions, where, section.query);
  for (const action of section.rowActions ?? []) {
    if (
      action.kind === "navigate" ||
      action.kind === "clientAction" ||
      action.kind === "download"
    ) {
      continue;
    }
    checkVisibleWhenFields(
      rowShape,
      action.active?.when,
      `rowAction "${action.id}" active.when`,
      section.query,
      `${where} rowAction "${action.id}" active.field`,
    );
  }
  const toneRules = section.rowTone === undefined ? [] : [section.rowTone].flat();
  for (const rule of toneRules) {
    checkVisibleWhenFields(rowShape, rule, "rowTone", section.query, `${where} rowTone`);
  }
}

// The shape check runs first: an empty `all` has no fields, so the field check
// below would pass it and `evalFieldCondition` would treat it as true.
function checkVisibleWhenFields(
  shape: ShapeLookup | undefined,
  visibleWhen: FieldCondition | undefined,
  where: string,
  query: string,
  subject = where,
): void {
  if (visibleWhen === undefined || typeof visibleWhen === "boolean") return;
  assertConditionShape(where, visibleWhen);
  for (const field of conditionFields(visibleWhen)) {
    checkReferencedField(shape, field, subject, query);
  }
}

function checkProjectionDetailOutputFields(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  const recordShape = getZodObjectShape(queryHandlers.get(screen.query)?.outputSchema);
  const prefix = `[Feature ${featureName}] Screen "${screenId}" (projectionDetail)`;
  const checkRecordField = (field: string, option: string): void =>
    checkReferencedField(recordShape, field, `${prefix} ${option}`, screen.query);
  const { header, recordTitleField } = screen;
  if (header !== undefined) {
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
    const optionalParts = [
      "shortTitle",
      "narrowSubtitle",
      "subtitleHref",
      "status",
      "secondaryStatus",
      "statusToneField",
    ] as const;
    for (const part of optionalParts) {
      const field = header[part];
      if (field !== undefined) checkRecordField(field, `header.${part}`);
    }
  }
  if (recordTitleField !== undefined) checkRecordField(recordTitleField, "recordTitleField");
  for (const metric of screen.metrics ?? []) {
    checkRecordField(metric.field, "metrics");
    checkVisibleWhenFields(
      recordShape,
      metric.visibleWhen,
      `${prefix} metric "${metric.field}" visibleWhen`,
      screen.query,
    );
  }
  for (const { option, field } of detailGuidanceFieldRefs(screen)) {
    checkRecordField(field, option);
  }
  checkDetailSectionFields(recordShape, prefix, screen);
  checkRecordActionFieldRefs(
    recordShape,
    screenSite(featureName, screenId, "projectionDetail"),
    screen,
  );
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

function checkSeriesSectionFields(
  recordShape: ShapeLookup | undefined,
  prefix: string,
  screen: ProjectionDetailScreenDefinition,
  section: Extract<DetailSection, { kind: "stepList" | "chart" }>,
): void {
  const where = `${prefix} ${section.kind} section "${section.title ?? section.id ?? "(untitled)"}"`;
  checkReferencedField(recordShape, section.field, where, screen.query);
  const optionFields =
    section.kind === "stepList"
      ? ([
          ["titleField", section.titleField],
          ["subtitleField", section.subtitleField],
        ] as const)
      : ([["subtitleField", section.subtitleField]] as const);
  for (const [option, field] of optionFields) {
    if (field === undefined) continue;
    checkReferencedField(recordShape, field, `${where} ${option}`, screen.query);
  }
}

function checkSectionReferenceFields(
  recordShape: ShapeLookup | undefined,
  prefix: string,
  screen: ProjectionDetailScreenDefinition,
  section: DetailSection,
): void {
  const where = `${prefix} section "${section.title ?? section.id ?? "(untitled)"}"`;
  const countField = "countField" in section ? section.countField : undefined;
  if (countField !== undefined) {
    const subject = `${prefix} section "${section.title ?? "(untitled)"}" countField`;
    checkReferencedField(recordShape, countField, subject, screen.query);
  }
  if (section.kind === "relatedList") {
    if (section.descriptionField !== undefined) {
      const subject = `${where} descriptionField`;
      checkReferencedField(recordShape, section.descriptionField, subject, screen.query);
    }
    for (const facet of section.facets ?? []) {
      if (facet.type !== "select" || facet.optionTonesField === undefined) continue;
      const subject = `${where} facet "${facet.field}" optionTonesField`;
      checkReferencedField(recordShape, facet.optionTonesField, subject, screen.query);
    }
  }
  checkVisibleWhenFields(recordShape, section.visibleWhen, `${where} visibleWhen`, screen.query);
  checkVisibleWhenFields(
    recordShape,
    section.kind === "relatedList" ? section.rowActionsWhen : undefined,
    `${where} rowActionsWhen`,
    screen.query,
  );
}

// Field-grid sections read the enclosing record (the query result), so a typo
// is a silently-empty cell. writeForm sections are skipped on purpose: their
// fields are form inputs defined by `fieldDefs`, not necessarily record keys.
function checkDetailSectionFields(
  recordShape: ShapeLookup | undefined,
  prefix: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  for (const section of screen.layout.sections) {
    checkSectionReferenceFields(recordShape, prefix, screen, section);
    if (section.kind === "stepList" || section.kind === "chart") {
      checkSeriesSectionFields(recordShape, prefix, screen, section);
      continue;
    }
    if (section.kind !== undefined && section.kind !== "fields") continue;
    const where = `${prefix} section "${section.title ?? section.id ?? "(untitled)"}"`;
    for (const entry of sectionFieldSpecs(section)) {
      const field = typeof entry === "string" ? entry : entry.field;
      checkReferencedField(recordShape, field, where, screen.query);
    }
  }
}

// A panel with resultField reads one field of the answer, so its field checks run against that field's schema.
function panelOutputSchema(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  panel: { readonly query: string; readonly resultField?: string },
  owner: string,
): ZodType | undefined {
  const outputSchema = queryHandlers.get(panel.query)?.outputSchema;
  const { resultField } = panel;
  if (resultField === undefined) return outputSchema;
  const answerShape = getZodObjectShape(outputSchema);
  checkReferencedField(answerShape, resultField, `${owner} resultField`, panel.query);
  return answerShape?.[resultField];
}

// Stat panels' query contract is a flat record (not the paged `{ rows }`
// envelope) — see DashboardStatPanel's doc in screen.ts — so this checks
// the handler's outputSchema shape directly, not its row shape.
function checkDashboardStatPanelFields(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  panel: DashboardStatPanel,
): void {
  const prefix = `[Feature ${featureName}] Screen "${screenId}" (dashboard) panel "${panel.id}"`;
  const recordShape = getZodObjectShape(panelOutputSchema(queryHandlers, panel, prefix));
  const checkPanelField = (part: string, field: string | undefined): void => {
    // skip: this stat-panel field slot is optional and wasn't declared — nothing to validate
    if (field === undefined) return;
    checkReferencedField(recordShape, field, `${prefix} ${part}`, panel.query);
  };
  checkPanelField("valueField", panel.valueField);
  checkPanelField("labelField", panel.labelField);
  checkPanelField("subField", panel.subField);
  checkPanelField("subToneField", panel.subToneField);
  checkPanelField("toneField", panel.toneField);
  checkPanelField("deltaField", panel.deltaField);
  checkPanelField("deltaDirectionField", panel.deltaDirectionField);
  checkPanelField("deltaToneField", panel.deltaToneField);
}

// visibleWhen reads a flat record like stat panels; a typo'd field would hide
// the panel or screen forever without any message.
function checkVisibleWhenField(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  visibleWhen: DashboardPanelVisibility | undefined,
  owner: string,
): void {
  // skip: always visible, no field to check
  if (visibleWhen === undefined) return;
  const { query, field } = visibleWhen;
  const shape = getZodObjectShape(queryHandlers.get(query)?.outputSchema);
  checkReferencedField(shape, field, `${owner} visibleWhen`, query);
}

// Without an introspectable output shape the only fields known to exist are the panel's own columns.
function checkRowFieldsAreColumns(
  featureName: string,
  screenId: string,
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
        message: `[Feature ${featureName}] Screen "${screenId}" (dashboard) list-panel "${panel.id}" ${option} names "${field}", but query "${panel.query}" declares no outputSchema, so only a column of the panel can be checked. Declare the outputSchema or use a column.`,
      },
    );
  }
}

function checkDashboardListPanelFields(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  panel: DashboardListPanel,
): void {
  const usage = `[Feature ${featureName}] Screen "${screenId}" (dashboard) panel "${panel.id}"`;
  const rowShape = listRowShapeOf(
    panelOutputSchema(queryHandlers, panel, usage),
    panel.query,
    usage,
  );
  for (const column of panel.columns) {
    checkColumnField(rowShape, column, usage, panel.query);
  }
  const { rowLink, narrow } = panel;
  const rowLinkRefs = [
    { option: "rowLink.paramField", field: rowLink?.paramField },
    { option: "rowLink.screenField", field: rowLink?.screenField },
    { option: "rowLink.paramsField", field: rowLink?.paramsField },
    { option: "narrow.titleField", field: narrow?.titleField },
    { option: "narrow.field", field: narrow?.field },
  ].flatMap(({ option, field }) => (field === undefined ? [] : [{ option, field }]));
  if (rowShape === undefined) {
    checkRowFieldsAreColumns(featureName, screenId, panel, rowLinkRefs);
  }
  for (const { option, field } of [...listGuidanceFieldRefs(panel), ...rowLinkRefs]) {
    const subject = `[Feature ${featureName}] Screen "${screenId}" (dashboard) list-panel "${panel.id}" ${option}`;
    checkReferencedField(rowShape, field, subject, panel.query);
  }
}

function checkDashboardOutputFields(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  screen: DashboardScreenDefinition,
): void {
  const { headerSubtitle } = screen;
  if (headerSubtitle !== undefined) {
    const { query, field } = headerSubtitle;
    const shape = getZodObjectShape(queryHandlers.get(query)?.outputSchema);
    const subject = `[Feature ${featureName}] Screen "${screenId}" (dashboard) headerSubtitle`;
    checkReferencedField(shape, field, subject, query);
  }
  for (const action of screen.headerNavigation ?? []) {
    const where = `[Feature ${featureName}] Screen "${screenId}" (dashboard) headerNavigation "${action.id}"`;
    if (typeof action.disabled === "object") {
      checkVisibleWhenField(queryHandlers, action.disabled, `${where} disabled`);
    }
    checkVisibleWhenField(queryHandlers, action.visibleWhen, where);
  }
  for (const panel of screen.panels) {
    checkDashboardPanelOutputFields(queryHandlers, featureName, screenId, panel);
  }
}

function checkDashboardPanelOutputFields(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  panel: DashboardScreenDefinition["panels"][number],
): void {
  checkVisibleWhenField(
    queryHandlers,
    panel.visibleWhen,
    `[Feature ${featureName}] Screen "${screenId}" (dashboard) ${panel.kind === "screen" ? "screen-panel" : "panel"} "${panel.id}"`,
  );
  const owner = `[Feature ${featureName}] Screen "${screenId}" (dashboard) panel "${panel.id}"`;
  if (panel.kind === "stat") {
    checkDashboardStatPanelFields(queryHandlers, featureName, screenId, panel);
  } else if (panel.kind === "stat-group") {
    for (const stat of panel.stats) {
      checkDashboardStatPanelFields(queryHandlers, featureName, screenId, stat);
    }
  } else if (panel.kind === "list") {
    checkDashboardListPanelFields(queryHandlers, featureName, screenId, panel);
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
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  screen: Extract<ScreenDefinition, { readonly type: "projectionList" | "entityList" }>,
): void {
  for (const action of screen.toolbarActions ?? []) {
    const owner = `[Feature ${featureName}] Screen "${screenId}" (${screen.type}) toolbarAction "${action.id}"`;
    checkVisibleWhenField(queryHandlers, action.visibleWhen, owner);
    if (typeof action.disabled === "object") {
      checkVisibleWhenField(queryHandlers, action.disabled, owner);
    }
  }
}

function checkScreenOutputColumns(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  screen: ScreenDefinition,
): void {
  checkVisibleWhenField(
    queryHandlers,
    screen.visibleWhen,
    `[Feature ${featureName}] Screen "${screenId}" (${screen.type})`,
  );
  if (screen.type === "projectionList") {
    checkToolbarVisibleWhenFields(queryHandlers, featureName, screenId, screen);
    checkProjectionListOutputColumns(queryHandlers, featureName, screenId, screen);
  } else if (screen.type === "entityList") {
    checkToolbarVisibleWhenFields(queryHandlers, featureName, screenId, screen);
    const { expandableRow } = screen;
    if (expandableRow !== undefined) {
      const where = `[Feature ${featureName}] Screen "${screenId}" (entityList) expandableRow "${expandableRow.title}"`;
      const rowShape = resolveListRowShape(queryHandlers, expandableRow.query, where);
      for (const column of expandableRow.columns) {
        checkColumnField(rowShape, column, where, expandableRow.query);
      }
    }
  } else if (screen.type === "projectionDetail") {
    checkProjectionDetailOutputFields(queryHandlers, featureName, screenId, screen);
    checkEditLayoutOutputColumns(
      screenSite(featureName, screenId, "projectionDetail"),
      queryHandlers,
      screen.layout,
    );
  } else if (
    screen.type === "entityEdit" ||
    screen.type === "actionForm" ||
    screen.type === "configEdit" ||
    screen.type === "secretMint"
  ) {
    checkEditLayoutOutputColumns(
      screenSite(featureName, screenId, screen.type),
      queryHandlers,
      screen.layout,
    );
    if (screen.type === "actionForm") {
      checkSummaryLoadFields(queryHandlers, featureName, screenId, screen);
      checkPreviewOutputFields(queryHandlers, featureName, screenId, screen);
    }
  } else if (screen.type === "dashboard") {
    checkDashboardOutputFields(queryHandlers, featureName, screenId, screen);
  }
}

// summary.paramsFromLoad reads the raw load result, so each name must be an output field of the load query.
function checkSummaryLoadFields(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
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
        `[Feature ${featureName}] Screen "${screenId}" (actionForm) summary.paramsFromLoad references field "${field}" which is not present in load query "${screen.load?.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
}

// preview facts and list read the preview query's result, so each name must be an output field of it.
function checkPreviewOutputFields(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  screen: ActionFormScreenDefinition,
): void {
  const { preview } = screen;
  // skip: no preview declared
  if (preview === undefined) return;
  const outputSchema = queryHandlers.get(preview.query)?.outputSchema;
  const shape = getZodObjectShape(outputSchema);
  const missing = (what: string, field: string): string =>
    `[Feature ${featureName}] Screen "${screenId}" (actionForm) preview ${what} "${field}" is not present in query "${preview.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`;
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
      checkScreenOutputColumns(queryHandlers, feature.name, screenId, screen);
    }
  }
}
