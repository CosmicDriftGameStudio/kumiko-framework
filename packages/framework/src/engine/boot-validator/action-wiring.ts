import type {
  EditFieldSpec,
  EditLayout,
  ListColumnSpec,
  ListRowAction,
  ToolbarAction,
} from "@cosmicdrift/kumiko-types/screen";
import {
  isEditLayoutScreen,
  isFieldsEditSection,
  normalizeEditField,
  normalizeListColumn,
  sectionFieldSpecs,
} from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { EditSectionSpec, ScreenDefinition } from "../types/screen.ts";
import { type BootRule, bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import { SCREEN_RULES } from "./screens-rules.ts";

const FUNCTION_DROPPED_HINT =
  "functions are dropped by JSON.stringify when the screen config reaches the client " +
  "bundle — the action/field silently no-ops at runtime instead of failing loudly.";

function throwIfFunction(value: unknown, rule: BootRule, message: string): void {
  if (typeof value === "function") {
    throw bootRuleError(rule, { message });
  }
}

// rowActions/toolbarActions carry row-context extractors (payload/params),
// static visibility conditions and navigate entityId — all declarative-DSL-
// only fields (RowFieldExtractor's `{ pick }`/`{ map }`, FieldCondition's
// `{ field, eq }`/`{ field, ne }`/`{ field, in }`/`{ field, notIn }`, plain
// strings). A function literal here does not type-check against these
// structural DSL types — it only reaches here via a leaked `any`/`as any`,
// which this runtime check backstops.
const ACTION_FUNCTION_FIELDS = ["payload", "params", "entityId", "visible"] as const;

type ActionKind = "rowAction" | "toolbarAction" | "action";

function validateActionNoFunctions(
  place: string,
  actionKind: ActionKind,
  action: ListRowAction | ToolbarAction,
): void {
  const record = action as unknown as Record<string, unknown>;
  for (const field of ACTION_FUNCTION_FIELDS) {
    throwIfFunction(
      record[field],
      SCREEN_RULES.actionFieldFunction,
      `${place} ${actionKind} "${action.id}" ${field} ` +
        `is a function — ${FUNCTION_DROPPED_HINT} Use the declarative DSL ({ pick }, { map }, ` +
        `"fieldName", { field, eq }/{ field, in }) instead.`,
    );
  }
}

function validateDisabledReason(where: string, action: { readonly id: string }): void {
  if (!("disabledReason" in action) || action.disabledReason === undefined) return;
  if (!("disabled" in action) || action.disabled === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.disabledReasonWithoutDisabled, {
      message: `${where} sets disabledReason without disabled — the reason would never show. Add disabled or remove disabledReason.`,
    });
  }
}

function validateSectionActionOptions(place: string, section: EditSectionSpec): void {
  const groups: Array<{
    readonly kind: ActionKind;
    readonly actions: readonly (ListRowAction | ToolbarAction)[];
  }> = [];
  if ("actions" in section && section.actions !== undefined) {
    groups.push({ kind: "action", actions: section.actions });
  }
  if (section.kind === "relatedList") {
    groups.push(
      { kind: "rowAction", actions: section.rowActions ?? [] },
      { kind: "toolbarAction", actions: section.toolbarActions ?? [] },
    );
  }
  if (isFieldsEditSection(section)) {
    for (const spec of sectionFieldSpecs(section)) {
      groups.push({ kind: "action", actions: normalizeEditField(spec).actions ?? [] });
    }
  }
  for (const { kind, actions } of groups) {
    for (const action of actions) {
      validateActionConfirmOptions(place, kind, action);
    }
  }
}

function validateLayoutActionDisabledReasons(featureName: string, screen: ScreenDefinition): void {
  if (!isEditLayoutScreen(screen)) return;
  const place = screenPlace(featureName, screen.id);
  for (const section of screen.layout.sections) validateSectionActionOptions(place, section);
}

function validateActionConfirmOptions(
  place: string,
  actionKind: ActionKind,
  action: ListRowAction | ToolbarAction,
): void {
  const where = `${place} ${actionKind} "${action.id}"`;
  validateDisabledReason(where, action);
  if (actionKind === "rowAction" && typeof action.label !== "string") {
    throw bootRuleError(SCREEN_ACTION_RULES.rowActionLabelRef, {
      message: `${where} sets a { key, params } label — list rows take a plain i18n key. Use a string label or move the action to a record header, banner or step.`,
    });
  }
  if (
    "confirmTitle" in action &&
    action.confirmTitle !== undefined &&
    action.confirm === undefined &&
    action.style !== "danger"
  ) {
    throw bootRuleError(SCREEN_ACTION_RULES.confirmTitleWithoutDialog, {
      message: `${where} sets confirmTitle without confirm or style: "danger" — no confirm dialog opens, so the heading would never show. Add confirm or remove confirmTitle.`,
    });
  }
  if (!("typeToConfirm" in action) || action.typeToConfirm === undefined) return;
  if (!("confirm" in action) || action.confirm === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.typeToConfirmWithoutConfirm, {
      message: `${where} sets typeToConfirm without confirm — there is no dialog to type into. Add confirm or remove typeToConfirm.`,
    });
  }
  if (actionKind === "toolbarAction" && "field" in action.typeToConfirm) {
    throw bootRuleError(SCREEN_ACTION_RULES.typeToConfirmFieldNotAllowed, {
      message: `${where} uses typeToConfirm: { field } but a toolbar action has no row. Use { value }.`,
    });
  }
}

function validateNoHeadingFields(place: string, action: ToolbarAction): void {
  if (!("headingFields" in action) || action.headingFields === undefined) return;
  throw bootRuleError(SCREEN_ACTION_RULES.headingFieldsOutsideRelatedList, {
    message: `${place} toolbarAction "${action.id}" sets headingFields on a list toolbar — there is no enclosing record, so the placeholders would render empty. Use it in a relatedList toolbar or remove headingFields.`,
  });
}

type ScreenOfType<TType extends ScreenDefinition["type"]> = Extract<
  ScreenDefinition,
  { readonly type: TType }
>;

function validateDetailActionWiring(
  featureName: string,
  screen: ScreenOfType<"projectionDetail">,
): void {
  const place = screenPlace(featureName, screen.id);
  for (const action of screen.actions ?? []) {
    if (action.kind === "download") continue;
    validateActionNoFunctions(place, "action", action);
    validateActionConfirmOptions(place, "action", action);
  }
  for (const action of [...(screen.banner?.actions ?? []), ...(screen.steps?.actions ?? [])]) {
    validateActionConfirmOptions(place, "action", action);
  }
}

function validateListActionWiring(
  featureName: string,
  screen: ScreenOfType<"entityList" | "projectionList">,
): void {
  const place = screenPlace(featureName, screen.id);
  for (const action of screen.rowActions ?? []) {
    validateActionNoFunctions(place, "rowAction", action);
    validateActionConfirmOptions(place, "rowAction", action);
  }
  for (const action of screen.toolbarActions ?? []) {
    validateActionNoFunctions(place, "toolbarAction", action);
    validateActionConfirmOptions(place, "toolbarAction", action);
    validateNoHeadingFields(place, action);
  }
  if (screen.type === "entityList" && screen.expandableRow !== undefined) {
    validateColumnsNoFunctions(`${place} (entityList)`, screen.expandableRow.columns);
  }
}

export function validateActionWiring(feature: FeatureDefinition): void {
  for (const screen of Object.values(feature.screens)) {
    validateLayoutActionDisabledReasons(feature.name, screen);
    if (screen.type === "projectionDetail") validateDetailActionWiring(feature.name, screen);
    else if (screen.type === "entityList" || screen.type === "projectionList") {
      validateListActionWiring(feature.name, screen);
    }
  }
}

// EditFieldSpec's visible/readOnly/required are the same FieldCondition DSL
// as rowActions — same footgun, different screen type (entityEdit layouts).
const EDIT_FIELD_FUNCTION_FIELDS = ["visible", "readOnly", "required"] as const;

// `where` is the screen plus its type: `[Feature x] Screen "y" (entityEdit)`.
function validateEditFieldNoFunctions(where: string, fieldSpec: EditFieldSpec): void {
  const normalized = normalizeEditField(fieldSpec);
  const record = normalized as unknown as Record<string, unknown>;
  for (const key of EDIT_FIELD_FUNCTION_FIELDS) {
    throwIfFunction(
      record[key],
      SCREEN_RULES.editFieldConditionFunction,
      `${where} field "${normalized.field}" ` +
        `${key} is a function — ${FUNCTION_DROPPED_HINT} Use a FieldCondition ` +
        `(boolean or { field, eq }/{ field, ne }/{ field, in }/{ field, notIn }) instead.`,
    );
  }
  throwIfFunction(
    normalized.renderer,
    SCREEN_RULES.rendererFunction,
    `${where} field "${normalized.field}" ` +
      `renderer is a function — ${FUNCTION_DROPPED_HINT} Use a FormatSpec ({ format: "..." }) instead.`,
  );
}

function validateColumnsNoFunctions(where: string, columns: readonly ListColumnSpec[]): void {
  for (const col of columns) {
    const normalized = normalizeListColumn(col);
    throwIfFunction(
      normalized.renderer,
      SCREEN_RULES.rendererFunction,
      `${where} column ` +
        `"${normalized.field}" renderer is a function — ${FUNCTION_DROPPED_HINT} ` +
        `Use a FormatSpec ({ format: "..." }) instead.`,
    );
  }
}

function validateEditLayoutNoFunctions(where: string, layout: EditLayout): void {
  for (const section of layout.sections) {
    // relatedList carries `columns` instead of `fields` — route it through
    // the same column check entityList/projectionList top-level columns use.
    if (section.kind === "relatedList") {
      validateColumnsNoFunctions(where, section.columns);
      continue;
    }
    if (!isFieldsEditSection(section)) continue;
    for (const fieldSpec of sectionFieldSpecs(section)) {
      validateEditFieldNoFunctions(where, fieldSpec);
    }
  }
}

// Screen types that carry an EditLayout (entityEdit's layout shape, reused
// verbatim by actionForm/configEdit/projectionDetail) vs. ones that carry
// ListColumnSpec[] (entityList/projectionList, plus dashboard "list" panels)
// both funnel through the same two checks below — a function literal in
// either shape is dropped by JSON.stringify regardless of which screen type
// hosts it.
export function validateFieldWiring(feature: FeatureDefinition): void {
  for (const screen of Object.values(feature.screens)) {
    const where = `${screenPlace(feature.name, screen.id)} (${screen.type})`;
    if (screen.type === "entityList" || screen.type === "projectionList") {
      validateColumnsNoFunctions(where, screen.columns);
    } else if (isEditLayoutScreen(screen)) {
      validateEditLayoutNoFunctions(where, screen.layout);
    } else if (screen.type === "dashboard") {
      for (const panel of screen.panels) {
        if (panel.kind !== "list") continue;
        const panelPlace = screenPlace(feature.name, `${screen.id}:${panel.id}`);
        validateColumnsNoFunctions(`${panelPlace} (dashboard-list)`, panel.columns);
      }
    }
  }
}
