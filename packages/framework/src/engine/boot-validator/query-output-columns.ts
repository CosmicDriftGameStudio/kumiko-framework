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

// Unlike entity-list-screens.ts, `label` does not exempt a column here: query
// screens label nearly every column, so that exemption would leave the check
// validating nothing. Only an explicit `virtual: true` skips the shape check.
function checkColumnField(
  rowShape: ShapeLookup | undefined,
  column: ListColumnSpec,
  buildMessage: (field: string) => string,
): void {
  const normalized = normalizeListColumn(column);
  // skip: virtual column is a computed cell drawn by a renderer, not a row field
  if (normalized.virtual === true) return;
  checkFieldExists(rowShape, normalized.field, () => buildMessage(normalized.field));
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
    checkColumnField(
      rowShape,
      column,
      (field) =>
        `[Feature ${featureName}] Screen "${screenId}" (projectionList) column "${field}" is not present in query "${screen.query}"'s outputSchema — check for a typo, or set virtual: true on it to mark it a virtual/computed column.`,
    );
  }
  checkRowActionTypeToConfirmFields(
    rowShape,
    screen.rowActions,
    (rule, field) =>
      `[Feature ${featureName}] Screen "${screenId}" (projectionList) ${rule} references field "${field}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
  );
  const rowLinkRefs = [
    { option: "rowLink.screenField", field: screen.rowLink?.screenField },
    { option: "rowLink.paramsField", field: screen.rowLink?.paramsField },
  ].flatMap(({ option, field }) => (field === undefined ? [] : [{ option, field }]));
  for (const { option, field } of [...listGuidanceFieldRefs(screen), ...rowLinkRefs]) {
    checkFieldExists(
      rowShape,
      field,
      () =>
        `[Feature ${featureName}] Screen "${screenId}" (projectionList) ${option} references field "${field}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
}

function checkEditLayoutOutputColumns(
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
  featureName: string,
  screenId: string,
  screenType: string,
  layout: EditLayout,
): void {
  for (const section of layout.sections) {
    if (section.kind !== "relatedList") continue;
    const rowShape = resolveListRowShape(
      queryHandlers,
      section.query,
      `[Feature ${featureName}] Screen "${screenId}" (${screenType}) relatedList section "${section.title}"`,
    );
    for (const column of section.columns) {
      checkColumnField(
        rowShape,
        column,
        (field) =>
          `[Feature ${featureName}] Screen "${screenId}" (${screenType}) relatedList section "${section.title}" column "${field}" is not present in query "${section.query}"'s outputSchema — check for a typo, or set virtual: true on it to mark it a virtual/computed column.`,
      );
    }
    checkRelatedListColumnEditFields(
      rowShape,
      section,
      (rule, field) =>
        `[Feature ${featureName}] Screen "${screenId}" (${screenType}) relatedList section "${section.title}" ${rule} references field "${field}" which is not present in query "${section.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
    for (const { option, field } of listGuidanceFieldRefs({ columns: section.columns })) {
      checkFieldExists(
        rowShape,
        field,
        () =>
          `[Feature ${featureName}] Screen "${screenId}" (${screenType}) relatedList section "${section.title}" ${option} references field "${field}" which is not present in query "${section.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
      );
    }
    checkRelatedListRowConditions(
      rowShape,
      section,
      (rule, field) =>
        `[Feature ${featureName}] Screen "${screenId}" (${screenType}) relatedList section "${section.title}" ${rule} references field "${field}" which is not present in query "${section.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
}

// buildCellEditor reads the edited value, the `when` fields and row.id from the
// section query's rows; a missing one leaves placeholder cells, an editor
// writing { id: "" } or a `when` that evaluates against undefined.
function checkRelatedListColumnEditFields(
  rowShape: ShapeLookup | undefined,
  section: EditRelatedListSection,
  describe: (rule: string, field: string) => string,
): void {
  for (const column of section.columns) {
    const { edit, field } = normalizeListColumn(column);
    if (edit === undefined) continue;
    const label = `column "${field}" edit`;
    const editField = edit.field ?? field;
    checkFieldExists(rowShape, editField, () => describe(`${label}.field`, editField));
    checkFieldExists(rowShape, "id", () => describe(label, "id"));
    checkVisibleWhenFields(rowShape, edit.when, `${label}.when`, (name) =>
      describe(`${label}.when`, name),
    );
  }
}

// The confirm dialog reads typeToConfirm.field from the row; a name the row lacks keeps it locked.
function checkRowActionTypeToConfirmFields(
  rowShape: ShapeLookup | undefined,
  rowActions: readonly ListRowAction[] | undefined,
  describe: (rule: string, field: string) => string,
): void {
  for (const action of rowActions ?? []) {
    const typeToConfirm = "typeToConfirm" in action ? action.typeToConfirm : undefined;
    if (typeToConfirm === undefined || !("field" in typeToConfirm)) continue;
    const rule = `rowAction "${action.id}" typeToConfirm.field`;
    checkFieldExists(rowShape, typeToConfirm.field, () => describe(rule, typeToConfirm.field));
  }
}

// rowTone rules and rowAction `active` read the section's own row, like columns do.
function checkRelatedListRowConditions(
  rowShape: ShapeLookup | undefined,
  section: EditRelatedListSection,
  describe: (rule: string, field: string) => string,
): void {
  checkRowActionTypeToConfirmFields(rowShape, section.rowActions, describe);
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
      (field) => describe(`rowAction "${action.id}" active.field`, field),
    );
  }
  const toneRules = section.rowTone === undefined ? [] : [section.rowTone].flat();
  for (const rule of toneRules) {
    checkVisibleWhenFields(rowShape, rule, "rowTone", (field) => describe("rowTone", field));
  }
}

// The shape check runs first: an empty `all` has no fields, so the field check
// below would pass it and `evalFieldCondition` would treat it as true.
function checkVisibleWhenFields(
  shape: ShapeLookup | undefined,
  visibleWhen: FieldCondition | undefined,
  where: string,
  describe: (field: string) => string,
): void {
  if (visibleWhen === undefined || typeof visibleWhen === "boolean") return;
  assertConditionShape(where, visibleWhen);
  for (const field of conditionFields(visibleWhen)) {
    checkFieldExists(shape, field, () => describe(field));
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
  const checkHeaderField = (
    part:
      | "title"
      | "shortTitle"
      | "subtitle"
      | "narrowSubtitle"
      | "subtitleHref"
      | "status"
      | "secondaryStatus"
      | "statusToneField",
    field: string,
  ): void => {
    checkFieldExists(
      recordShape,
      field,
      () =>
        `${prefix} header.${part} references field "${field}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  };
  if (screen.header !== undefined) {
    checkHeaderField("title", screen.header.title);
    const subtitle = screen.header.subtitle;
    if (typeof subtitle === "string") checkHeaderField("subtitle", subtitle);
    else if (subtitle !== undefined) {
      for (const part of subtitle) {
        if (typeof part === "string") {
          checkHeaderField("subtitle", part);
          continue;
        }
        checkHeaderField("subtitle", part.field);
        if (part.navigate?.entityId !== undefined) {
          checkHeaderField("subtitle", part.navigate.entityId);
        }
      }
    }
    const { shortTitle, narrowSubtitle, subtitleHref, status, secondaryStatus, statusToneField } =
      screen.header;
    const optionalParts = [
      ["shortTitle", shortTitle],
      ["narrowSubtitle", narrowSubtitle],
      ["subtitleHref", subtitleHref],
      ["status", status],
      ["secondaryStatus", secondaryStatus],
      ["statusToneField", statusToneField],
    ] as const;
    for (const [part, field] of optionalParts) {
      if (field !== undefined) checkHeaderField(part, field);
    }
  }
  if (screen.recordTitleField !== undefined) {
    const field = screen.recordTitleField;
    checkFieldExists(
      recordShape,
      field,
      () =>
        `${prefix} recordTitleField references field "${field}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
  for (const metric of screen.metrics ?? []) {
    const field = metric.field;
    checkFieldExists(
      recordShape,
      field,
      () =>
        `${prefix} metrics references field "${field}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
    checkVisibleWhenFields(
      recordShape,
      metric.visibleWhen,
      `${prefix} metric "${field}" visibleWhen`,
      (conditionField) =>
        `${prefix} metric "${field}" visibleWhen references field "${conditionField}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
  for (const { option, field } of detailGuidanceFieldRefs(screen)) {
    checkFieldExists(
      recordShape,
      field,
      () =>
        `${prefix} ${option} references field "${field}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
  checkDetailSectionFields(recordShape, prefix, screen);
  checkRelatedListToolbarActionFields(recordShape, featureName, screenId, screen);
  checkFieldActionFields(recordShape, featureName, screenId, screen);
}

// Field actions run against the enclosing record like section actions, so their
// visible/disabled/params/payload field refs are pinned to the same outputSchema shape.
function checkFieldActionFields(
  recordShape: ShapeLookup | undefined,
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  // skip: no introspectable outputSchema, same additive policy as the rest of this module.
  if (recordShape === undefined) return;
  const fieldNames = new Set(Object.keys(recordShape));
  for (const section of screen.layout.sections) {
    if (!isFieldsEditSection(section)) continue;
    for (const spec of sectionFieldSpecs(section)) {
      const { field, actions } = normalizeEditField(spec);
      for (const action of actions ?? []) {
        validateActionFieldRefs(
          featureName,
          screenId,
          "fieldAction",
          `${field}.${action.id}`,
          action,
          fieldNames,
          new Set(),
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
  const dataField = section.field;
  checkFieldExists(
    recordShape,
    dataField,
    () =>
      `${prefix} ${section.kind} section "${section.title ?? section.id ?? "(untitled)"}" references field "${dataField}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
  );
  const optionFields =
    section.kind === "stepList"
      ? ([
          ["titleField", section.titleField],
          ["subtitleField", section.subtitleField],
        ] as const)
      : ([["subtitleField", section.subtitleField]] as const);
  for (const [option, field] of optionFields) {
    if (field === undefined) continue;
    checkFieldExists(
      recordShape,
      field,
      () =>
        `${prefix} ${section.kind} section "${section.title ?? section.id ?? "(untitled)"}" ${option} references field "${field}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
}

type RelatedListDetailSection = Extract<DetailSection, { readonly kind: "relatedList" }>;

function checkRelatedListSectionFields(
  recordShape: ShapeLookup | undefined,
  prefix: string,
  screen: ProjectionDetailScreenDefinition,
  section: RelatedListDetailSection,
): void {
  if (section.descriptionField !== undefined) {
    const descriptionField = section.descriptionField;
    checkFieldExists(
      recordShape,
      descriptionField,
      () =>
        `${prefix} section "${section.title ?? section.id ?? "(untitled)"}" descriptionField references field "${descriptionField}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
  for (const facet of section.facets ?? []) {
    if (facet.type !== "select" || facet.optionTonesField === undefined) continue;
    const tonesField = facet.optionTonesField;
    checkFieldExists(
      recordShape,
      tonesField,
      () =>
        `${prefix} section "${section.title ?? section.id ?? "(untitled)"}" facet "${facet.field}" optionTonesField references field "${tonesField}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
}

function checkSectionConditionFields(
  recordShape: ShapeLookup | undefined,
  prefix: string,
  screen: ProjectionDetailScreenDefinition,
  section: DetailSection,
): void {
  const countField = "countField" in section ? section.countField : undefined;
  if (countField !== undefined) {
    checkFieldExists(
      recordShape,
      countField,
      () =>
        `${prefix} section "${section.title ?? "(untitled)"}" countField references field "${countField}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
  }
  if (section.kind === "relatedList") {
    checkRelatedListSectionFields(recordShape, prefix, screen, section);
  }
  checkVisibleWhenFields(
    recordShape,
    section.visibleWhen,
    `${prefix} section "${section.title ?? section.id ?? "(untitled)"}" visibleWhen`,
    (conditionField) =>
      `${prefix} section "${section.title ?? section.id ?? "(untitled)"}" visibleWhen references field "${conditionField}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
  );
  checkVisibleWhenFields(
    recordShape,
    section.kind === "relatedList" ? section.rowActionsWhen : undefined,
    `${prefix} section "${section.title ?? section.id ?? "(untitled)"}" rowActionsWhen`,
    (conditionField) =>
      `${prefix} section "${section.title ?? section.id ?? "(untitled)"}" rowActionsWhen references field "${conditionField}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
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
    checkSectionConditionFields(recordShape, prefix, screen, section);
    if (section.kind === "stepList" || section.kind === "chart") {
      checkSeriesSectionFields(recordShape, prefix, screen, section);
      continue;
    }
    if (section.kind !== undefined && section.kind !== "fields") continue;
    for (const entry of sectionFieldSpecs(section)) {
      const field = typeof entry === "string" ? entry : entry.field;
      checkFieldExists(
        recordShape,
        field,
        () =>
          `${prefix} section "${section.title ?? section.id ?? "(untitled)"}" references field "${field}" which is not present in query "${screen.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
      );
    }
  }
}

// relatedList toolbarActions' visible/params evaluate against the ENCLOSING
// projectionDetail's record, not the relatedList's own row — reuses the
// same per-action field-ref check as rowActions/toolbarActions elsewhere
// (validateActionFieldRefs), pinned to this screen's own outputSchema shape
// instead of an entity's field map. Same additive policy as the rest of this
// module: no introspectable outputSchema → no-op, not a throw.
function checkRelatedListToolbarActionFields(
  recordShape: ShapeLookup | undefined,
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  // skip: no introspectable outputSchema — same additive policy as the rest of this module.
  if (recordShape === undefined) return;
  const fieldNames = new Set(Object.keys(recordShape));
  for (const section of screen.layout.sections) {
    if (section.kind !== "relatedList") continue;
    for (const action of section.toolbarActions ?? []) {
      validateActionFieldRefs(
        featureName,
        screenId,
        "toolbarAction",
        action.id,
        action,
        fieldNames,
        new Set(),
      );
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
  checkFieldExists(
    answerShape,
    resultField,
    () =>
      `${owner} resultField references field "${resultField}" which is not present in query "${panel.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
  );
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
    checkFieldExists(
      recordShape,
      field,
      () =>
        `${prefix} ${part} references field "${field}" which is not present in query "${panel.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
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
  checkFieldExists(
    getZodObjectShape(queryHandlers.get(query)?.outputSchema),
    field,
    () =>
      `${owner} visibleWhen references field "${field}" which is not present in query "${query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
  );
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
    checkColumnField(
      rowShape,
      column,
      (field) =>
        `[Feature ${featureName}] Screen "${screenId}" (dashboard) panel "${panel.id}" column "${field}" is not present in query "${panel.query}"'s outputSchema — check for a typo, or set virtual: true on it to mark it a virtual/computed column.`,
    );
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
    checkFieldExists(
      rowShape,
      field,
      () =>
        `[Feature ${featureName}] Screen "${screenId}" (dashboard) list-panel "${panel.id}" ${option} references field "${field}" which is not present in query "${panel.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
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
    checkFieldExists(
      getZodObjectShape(queryHandlers.get(headerSubtitle.query)?.outputSchema),
      headerSubtitle.field,
      () =>
        `[Feature ${featureName}] Screen "${screenId}" (dashboard) headerSubtitle references field "${headerSubtitle.field}" which is not present in query "${headerSubtitle.query}"'s outputSchema. Check the field name for a typo or add the field to the outputSchema.`,
    );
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
    panelOutputSchema(
      queryHandlers,
      panel,
      `[Feature ${featureName}] Screen "${screenId}" (dashboard) panel "${panel.id}"`,
    );
  } else if (panel.kind === "text" && panel.query !== undefined) {
    panelOutputSchema(
      queryHandlers,
      {
        query: panel.query,
        ...(panel.resultField !== undefined && { resultField: panel.resultField }),
      },
      `[Feature ${featureName}] Screen "${screenId}" (dashboard) panel "${panel.id}"`,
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
    if (screen.expandableRow !== undefined) {
      const rowShape = resolveListRowShape(
        queryHandlers,
        screen.expandableRow.query,
        `[Feature ${featureName}] Screen "${screenId}" (entityList) expandableRow "${screen.expandableRow.title}"`,
      );
      for (const column of screen.expandableRow.columns) {
        checkColumnField(
          rowShape,
          column,
          (field) =>
            `[Feature ${featureName}] Screen "${screenId}" (entityList) expandableRow "${screen.expandableRow?.title}" column "${field}" is not present in query "${screen.expandableRow?.query}"'s outputSchema — check for a typo, or set virtual: true on it to mark it a virtual/computed column.`,
        );
      }
    }
  } else if (screen.type === "projectionDetail") {
    checkProjectionDetailOutputFields(queryHandlers, featureName, screenId, screen);
    checkEditLayoutOutputColumns(
      queryHandlers,
      featureName,
      screenId,
      "projectionDetail",
      screen.layout,
    );
  } else if (
    screen.type === "entityEdit" ||
    screen.type === "actionForm" ||
    screen.type === "configEdit" ||
    screen.type === "secretMint"
  ) {
    checkEditLayoutOutputColumns(queryHandlers, featureName, screenId, screen.type, screen.layout);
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
