import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { zodArrayMaximum, zodDef, zodShapeField } from "../../env/_zod-introspect.ts";
import { compareByCodepoint } from "../../utils/compare.ts";
import { unwrapSchemaThroughPipesTo } from "../handler-field-references.ts";
import { isKebabSegment, isValidQn, parseQn } from "../qualified-name.ts";
import type { FeatureDefinition } from "../types/index.ts";
import {
  type FieldCondition,
  LIST_BULK_ACTION_KEYS,
  LIST_BULK_FORM_ACTION_KEYS,
  type ListRowAction,
  MAX_BULK_SELECTION,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { LIST_BULK_ACTION_RULES } from "./list-bulk-actions-rules.ts";
import {
  findNavTargetEntry,
  isSensitiveOrPasswordField,
  type NavigateTargetLookups,
  renderedEditFieldNames,
  validateActionIntent,
} from "./screens-actions.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";

function validateBulkActionTarget(
  where: string,
  bulkId: string,
  target: unknown,
  rowActions: readonly ListRowAction[],
): void {
  if (typeof target !== "string" || target === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.rowActionMissing, {
      message: `${where} bulk action "${bulkId}" needs rowAction: the id of a row action.`,
    });
  }
  const rowAction = rowActions.find((action) => action.id === target);
  if (rowAction === undefined) {
    const known = rowActions.map((action) => action.id).join(", ") || "(none)";
    throw bootRuleError(LIST_BULK_ACTION_RULES.rowActionUndeclared, {
      message:
        `${where} bulk action "${bulkId}" points at rowAction "${target}", which is not declared ` +
        `in rowActions. Declared row actions: ${known}.`,
    });
  }
  if (rowAction.kind !== undefined && rowAction.kind !== "writeHandler") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.rowActionNotWriteHandler, {
      message:
        `${where} bulk action "${bulkId}" points at rowAction "${target}" of kind "${rowAction.kind}". ` +
        `Bulk actions run one server write per row, so only writeHandler row actions are allowed.`,
    });
  }
}

type ActionFormTarget = Extract<
  NonNullable<ReturnType<typeof findNavTargetEntry>>["screen"],
  { readonly type: "actionForm" }
>;

function resolveBulkFormScreen(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
  featureName: string,
  lookups: NavigateTargetLookups,
): { readonly screenId: string; readonly form: ActionFormTarget } {
  const label = entry["label"];
  if (typeof label !== "string" || label === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formLabelMissing, {
      message: `${where} bulk action "${bulkId}" needs label: the i18n key of its button.`,
    });
  }
  const screenId = entry["screen"];
  if (typeof screenId !== "string" || screenId === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formScreenMissing, {
      message: `${where} bulk action "${bulkId}" needs screen: the id of an actionForm screen.`,
    });
  }
  const target = findNavTargetEntry({ name: featureName }, screenId, lookups);
  if (target === undefined) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formScreenUnresolved, {
      message:
        `${where} bulk action "${bulkId}" opens screen "${screenId}", which does not resolve to a ` +
        `registered screen. Use the id of a screen in this feature or <feature>:screen:<id>.`,
    });
  }
  const form = target.screen;
  if (form.type !== "actionForm") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formScreenNotActionForm, {
      message:
        `${where} bulk action "${bulkId}" opens screen "${screenId}", a "${form.type}" screen. ` +
        `Point screen at an actionForm screen; it receives the selected ids in idsField.`,
    });
  }
  return { screenId, form };
}

function validateBulkIdsField(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
  screenId: string,
  form: ActionFormTarget,
): void {
  const idsField = entry["idsField"];
  if (typeof idsField !== "string" || idsField === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldMissing, {
      message:
        `${where} bulk action "${bulkId}" needs idsField: the field of form "${screenId}" that ` +
        `receives the selected ids.`,
    });
  }
  const field = Object.hasOwn(form.fields, idsField) ? form.fields[idsField] : undefined;
  if (field === undefined) {
    const known = Object.keys(form.fields).sort(compareByCodepoint).join(", ") || "(none)";
    throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldUnknown, {
      message:
        `${where} bulk action "${bulkId}" has idsField "${idsField}", which form "${screenId}" does ` +
        `not declare. Form fields: ${known}.`,
    });
  }
  if (field.type !== "multiSelect" || field.display !== "count") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldNotList, {
      message:
        `${where} bulk action "${bulkId}" has idsField "${idsField}", which is not a list field. ` +
        `Declare it on form "${screenId}" as { type: "multiSelect", options: [], display: "count" }; ` +
        `the handler then receives the ids as a string array.`,
    });
  }
  if (
    isSensitiveOrPasswordField(field) ||
    !renderedEditFieldNames(form.layout.sections).has(idsField)
  ) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldNotRendered, {
      message:
        `${where} bulk action "${bulkId}" has idsField "${idsField}", which form "${screenId}" ` +
        `marks sensitive or leaves out of its layout; the renderer would drop the ids. Add the ` +
        `field to the layout (visible: false still carries the value) and remove sensitive.`,
    });
  }
}

function isArraySchema(candidate: z.ZodType): candidate is z.ZodArray {
  return candidate instanceof z.ZodArray;
}

function isObjectOrUnionSchema(candidate: z.ZodType): candidate is z.ZodObject | z.ZodUnion {
  return candidate instanceof z.ZodObject || candidate instanceof z.ZodUnion;
}

// Every option of a (discriminated) union is a possible input; undefined when any branch is no object.
function objectBranchesOf(schema: z.ZodType): readonly z.ZodObject[] | undefined {
  const resolved = unwrapSchemaThroughPipesTo(schema, isObjectOrUnionSchema);
  if (resolved === undefined) return undefined;
  if (resolved instanceof z.ZodObject) return [resolved];
  const branches: z.ZodObject[] = [];
  for (const option of zodDef(resolved)?.options ?? []) {
    const optionBranches = objectBranchesOf(option);
    if (optionBranches === undefined) return undefined;
    branches.push(...optionBranches);
  }
  return branches;
}

const MAX_SCHEMA_WALK_DEPTH = 8;

// A transform rewrites the value, so a bound further down the pipe no longer binds the input.
function passesValueThrough(schema: z.ZodType, depth = 0): boolean {
  if (depth >= MAX_SCHEMA_WALK_DEPTH) return false;
  if (schema instanceof z.ZodTransform) return false;
  const def = zodDef(schema);
  if (def?.innerType !== undefined) return passesValueThrough(def.innerType, depth + 1);
  if (def?.in !== undefined && def.out !== undefined) {
    return passesValueThrough(def.in, depth + 1) && passesValueThrough(def.out, depth + 1);
  }
  return true;
}

// Largest array length the schema accepts as input; undefined when no array is reachable.
function inputArrayMaximum(schema: z.ZodType, depth = 0): number | undefined {
  if (depth >= MAX_SCHEMA_WALK_DEPTH) return undefined;
  if (isArraySchema(schema)) return zodArrayMaximum(schema);
  const def = zodDef(schema);
  if (def?.innerType !== undefined) return inputArrayMaximum(def.innerType, depth + 1);
  if (def?.in === undefined || def.out === undefined) return undefined;
  const inMaximum = inputArrayMaximum(def.in, depth + 1);
  const outMaximum = inputArrayMaximum(def.out, depth + 1);
  if (inMaximum === undefined) return outMaximum;
  if (outMaximum === undefined || !passesValueThrough(def.in)) return inMaximum;
  return Math.min(inMaximum, outMaximum);
}

function isIdsFieldBounded(branch: z.ZodObject, idsField: string): boolean {
  const field = zodShapeField(branch, idsField);
  const maximum = field === undefined ? undefined : inputArrayMaximum(field);
  return maximum !== undefined && maximum <= MAX_BULK_SELECTION;
}

// The client cap MAX_BULK_SELECTION does not bind a direct /api/write, so the handler schema must.
function validateBulkIdsBounded(
  where: string,
  bulkId: string,
  idsField: string,
  form: ActionFormTarget,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  // skip: an unresolvable handler is reported by the write-handler registration rule
  if (!isValidQn(form.handler)) return;
  const { scope, name } = parseQn(form.handler);
  const schema = featureMap.get(scope)?.writeHandlers[name]?.schema;
  // skip: an unknown handler is reported by the write-handler registration rule
  if (schema === undefined) return;
  const branches = objectBranchesOf(schema);
  if (branches === undefined) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldUnbounded, {
      message:
        `${where} bulk action "${bulkId}" sends the selected ids in "${idsField}" to handler ` +
        `"${form.handler}", whose schema is not an object (or a union of objects), so the bound ` +
        `on that field cannot be read. Declare the handler schema as z.object({ ${idsField}: ` +
        `z.array(...).max(MAX_BULK_SELECTION) }).`,
    });
  }
  if (branches.every((branch) => isIdsFieldBounded(branch, idsField))) return;
  throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldUnbounded, {
    message:
      `${where} bulk action "${bulkId}" sends the selected ids in "${idsField}" to handler ` +
      `"${form.handler}", whose schema does not bound that field to at most ${MAX_BULK_SELECTION} ids ` +
      `(in every union option); a direct /api/write would accept an unbounded list. Declare ` +
      `${idsField}: z.array(...).max(MAX_BULK_SELECTION) in the handler schema.`,
  });
}

function isFieldConditionLike(candidate: unknown): candidate is FieldCondition {
  return typeof candidate === "boolean" || isPlainObject(candidate);
}

// Field names are checked where the list's fields are known (entityList).
function validateBulkFormVisible(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
): void {
  const visible = entry["visible"];
  if (visible === undefined) return;
  if (!isFieldConditionLike(visible)) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formVisibleNotCondition, {
      message: `${where} bulk action "${bulkId}" has a visible that is no field condition. Use a boolean or { field, eq | ne | ... }.`,
    });
  }
  assertConditionShape(`${where} bulk action "${bulkId}" visible`, visible);
}

function validateBulkFormTarget(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
  featureName: string,
  lookups: NavigateTargetLookups,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const { screenId, form } = resolveBulkFormScreen(where, bulkId, entry, featureName, lookups);
  validateBulkIdsField(where, bulkId, entry, screenId, form);
  validateBulkIdsBounded(where, bulkId, String(entry["idsField"]), form, featureMap);
  validateBulkFormVisible(where, bulkId, entry);
}

function rejectTypeToConfirmOnFormBulk(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
): void {
  if (!Object.hasOwn(entry, "typeToConfirm")) return;
  throw bootRuleError(LIST_BULK_ACTION_RULES.typeToConfirmOnFormBulk, {
    message: `${where} bulk action "${bulkId}" opens a form screen and has no confirm dialog, so typeToConfirm has no effect. Remove it and confirm inside the opened form.`,
  });
}

function validateBulkTypeToConfirm(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
  rowActions: readonly ListRowAction[],
): void {
  const typeToConfirm = entry["typeToConfirm"];
  if (typeToConfirm === undefined) {
    const target = rowActions.find((action) => action.id === entry["rowAction"]);
    if (target !== undefined && "typeToConfirm" in target && target.typeToConfirm !== undefined) {
      throw bootRuleError(LIST_BULK_ACTION_RULES.bulkBypassesTypeToConfirm, {
        message:
          `${where} bulk action "${bulkId}" runs row action "${target.id}", which sets typeToConfirm, ` +
          `so the bulk run would skip the typed confirmation. Set typeToConfirm: { value } and confirm on the bulk action.`,
      });
    }
    return;
  }
  if (entry["confirm"] === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.typeToConfirmWithoutConfirm, {
      message: `${where} bulk action "${bulkId}" sets typeToConfirm without confirm — there is no dialog to type into. Add confirm or remove typeToConfirm.`,
    });
  }
  if (!isPlainObject(typeToConfirm) || !Object.hasOwn(typeToConfirm, "value")) {
    throw bootRuleError(SCREEN_ACTION_RULES.typeToConfirmFieldNotAllowed, {
      message: `${where} bulk action "${bulkId}" needs typeToConfirm: { value } — a bulk action has no single row to read a field from.`,
    });
  }
}

const LIST_BULK_DOWNLOAD_ACTION_KEYS: readonly string[] = [
  "kind",
  "id",
  "label",
  "icon",
  "intent",
  "query",
];

// The query's `ids` input is the one place the selection cap can be enforced for a direct /api/query.
function validateBulkDownloadTarget(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const label = entry["label"];
  if (typeof label !== "string" || label === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formLabelMissing, {
      message: `${where} bulk action "${bulkId}" needs label: the i18n key of its button.`,
    });
  }
  const query = entry["query"];
  if (typeof query !== "string" || query === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.downloadQueryMissing, {
      message: `${where} bulk action "${bulkId}" needs query: the QN of the query that returns { fileName, url }.`,
    });
  }
  const handler = isValidQn(query)
    ? featureMap.get(parseQn(query).scope)?.queryHandlers[parseQn(query).name]
    : undefined;
  if (handler === undefined) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.downloadQueryUnregistered, {
      message: `${where} bulk action "${bulkId}" names query "${query}", which is not a registered query-handler. Check the QN spelling.`,
    });
  }
  const branches = objectBranchesOf(handler.schema);
  if (branches === undefined || !branches.every((branch) => isIdsFieldBounded(branch, "ids"))) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.downloadIdsUnbounded, {
      message:
        `${where} bulk action "${bulkId}" sends the selected ids to query "${query}", whose schema does not bound ` +
        `"ids" to at most ${MAX_BULK_SELECTION} (in every union option). Declare ids: z.array(z.string()).max(MAX_BULK_SELECTION).`,
    });
  }
}

function rejectUnknownBulkKeys(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
  allowedKeys: readonly string[],
): void {
  const unknown = Object.keys(entry).filter((key) => !allowedKeys.includes(key));
  if (unknown.length === 0) return;
  throw bootRuleError(LIST_BULK_ACTION_RULES.unknownKey, {
    message:
      `${where} bulk action "${bulkId}" has unknown key(s) ${unknown.map((k) => `"${k}"`).join(", ")}. ` +
      `Allowed keys: ${allowedKeys.join(", ")}.`,
  });
}

function validateBulkRowActionEntry(
  where: string,
  bulkId: string,
  entry: Readonly<Record<string, unknown>>,
  rowActions: readonly ListRowAction[],
): void {
  validateBulkActionTarget(where, bulkId, entry["rowAction"], rowActions);
  validateBulkTypeToConfirm(where, bulkId, entry, rowActions);
}

/** `where` is the full message prefix, e.g. `[Feature x] Screen "y" (entityList)`. */
export function validateListBulkActions(
  where: string,
  bulkActions: unknown,
  rowActions: readonly ListRowAction[] | undefined,
  featureName: string,
  lookups: NavigateTargetLookups,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  // skip: no bulk actions declared
  if (bulkActions === undefined) return;
  if (!Array.isArray(bulkActions) || bulkActions.length === 0) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.notArray, {
      message: `${where} bulkActions must be a non-empty array like [{ id: "archive", rowAction: "archive" }].`,
    });
  }
  const seen = new Set<string>();
  for (const entry of bulkActions) {
    if (!isPlainObject(entry)) {
      throw bootRuleError(LIST_BULK_ACTION_RULES.entryNotObject, {
        message: `${where} bulkActions entries must be objects with id and rowAction, or id, label, screen and idsField.`,
      });
    }
    const id = entry["id"];
    if (typeof id !== "string" || !isKebabSegment(id)) {
      throw bootRuleError(LIST_BULK_ACTION_RULES.idNotKebab, {
        message: `${where} bulk action id ${JSON.stringify(id)} must be a kebab-case string.`,
      });
    }
    if (seen.has(id))
      throw bootRuleError(LIST_BULK_ACTION_RULES.idDuplicate, {
        message: `${where} declares bulk action "${id}" twice.`,
      });
    seen.add(id);
    validateActionIntent(`${where} bulk`, { id, intent: entry["intent"] });
    if (entry["kind"] === "download") {
      rejectUnknownBulkKeys(where, id, entry, LIST_BULK_DOWNLOAD_ACTION_KEYS);
      validateBulkDownloadTarget(where, id, entry, featureMap);
      continue;
    }
    const opensForm = Object.hasOwn(entry, "screen");
    if (opensForm) rejectTypeToConfirmOnFormBulk(where, id, entry);
    rejectUnknownBulkKeys(
      where,
      id,
      entry,
      opensForm ? LIST_BULK_FORM_ACTION_KEYS : LIST_BULK_ACTION_KEYS,
    );
    if (opensForm) validateBulkFormTarget(where, id, entry, featureName, lookups, featureMap);
    else validateBulkRowActionEntry(where, id, entry, rowActions ?? []);
  }
}
