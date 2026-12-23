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
import { validateActionIntent } from "./screens-actions.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import { findNavTargetEntry, type NavigateTargetLookups } from "./screens-nav-targets.ts";
import { isSensitiveOrPasswordField, renderedEditFieldNames } from "./screens-prefill.ts";

function validateBulkActionTarget(
  bulk: string,
  target: unknown,
  rowActions: readonly ListRowAction[],
): void {
  if (typeof target !== "string" || target === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.rowActionMissing, {
      message: `${bulk} needs rowAction: the id of a row action.`,
    });
  }
  const rowAction = rowActions.find((action) => action.id === target);
  if (rowAction === undefined) {
    const known = rowActions.map((action) => action.id).join(", ") || "(none)";
    throw bootRuleError(LIST_BULK_ACTION_RULES.rowActionUndeclared, {
      message:
        `${bulk} points at rowAction "${target}", which is not declared ` +
        `in rowActions. Declared row actions: ${known}.`,
    });
  }
  if (rowAction.kind !== undefined && rowAction.kind !== "writeHandler") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.rowActionNotWriteHandler, {
      message:
        `${bulk} points at rowAction "${target}" of kind "${rowAction.kind}". ` +
        `Bulk actions run one server write per row, so only writeHandler row actions are allowed.`,
    });
  }
}

type ActionFormTarget = Extract<
  NonNullable<ReturnType<typeof findNavTargetEntry>>["screen"],
  { readonly type: "actionForm" }
>;

function assertBulkLabel(bulk: string, entry: Readonly<Record<string, unknown>>): void {
  const label = entry["label"];
  if (typeof label !== "string" || label === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formLabelMissing, {
      message: `${bulk} needs label: the i18n key of its button.`,
    });
  }
}

function resolveBulkFormScreen(
  bulk: string,
  entry: Readonly<Record<string, unknown>>,
  featureName: string,
  lookups: NavigateTargetLookups,
): { readonly screenId: string; readonly form: ActionFormTarget } {
  assertBulkLabel(bulk, entry);
  const screenId = entry["screen"];
  if (typeof screenId !== "string" || screenId === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formScreenMissing, {
      message: `${bulk} needs screen: the id of an actionForm screen.`,
    });
  }
  const target = findNavTargetEntry({ name: featureName }, screenId, lookups);
  if (target === undefined) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formScreenUnresolved, {
      message:
        `${bulk} opens screen "${screenId}", which does not resolve to a ` +
        `registered screen. Use the id of a screen in this feature or <feature>:screen:<id>.`,
    });
  }
  const form = target.screen;
  if (form.type !== "actionForm") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formScreenNotActionForm, {
      message:
        `${bulk} opens screen "${screenId}", a "${form.type}" screen. ` +
        `Point screen at an actionForm screen; it receives the selected ids in idsField.`,
    });
  }
  return { screenId, form };
}

function validateBulkIdsField(
  bulk: string,
  entry: Readonly<Record<string, unknown>>,
  screenId: string,
  form: ActionFormTarget,
): string {
  const idsField = entry["idsField"];
  if (typeof idsField !== "string" || idsField === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldMissing, {
      message:
        `${bulk} needs idsField: the field of form "${screenId}" that ` +
        `receives the selected ids.`,
    });
  }
  const field = Object.hasOwn(form.fields, idsField) ? form.fields[idsField] : undefined;
  if (field === undefined) {
    const known = Object.keys(form.fields).sort(compareByCodepoint).join(", ") || "(none)";
    throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldUnknown, {
      message:
        `${bulk} has idsField "${idsField}", which form "${screenId}" does ` +
        `not declare. Form fields: ${known}.`,
    });
  }
  if (field.type !== "multiSelect" || field.display !== "count") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldNotList, {
      message:
        `${bulk} has idsField "${idsField}", which is not a list field. ` +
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
        `${bulk} has idsField "${idsField}", which form "${screenId}" ` +
        `marks sensitive or leaves out of its layout; the renderer would drop the ids. Add the ` +
        `field to the layout (visible: false still carries the value) and remove sensitive.`,
    });
  }
  return idsField;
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
  bulk: string,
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
        `${bulk} sends the selected ids in "${idsField}" to handler ` +
        `"${form.handler}", whose schema is not an object (or a union of objects), so the bound ` +
        `on that field cannot be read. Declare the handler schema as z.object({ ${idsField}: ` +
        `z.array(...).max(MAX_BULK_SELECTION) }).`,
    });
  }
  if (branches.every((branch) => isIdsFieldBounded(branch, idsField))) return;
  throw bootRuleError(LIST_BULK_ACTION_RULES.formIdsFieldUnbounded, {
    message:
      `${bulk} sends the selected ids in "${idsField}" to handler ` +
      `"${form.handler}", whose schema does not bound that field to at most ${MAX_BULK_SELECTION} ids ` +
      `(in every union option); a direct /api/write would accept an unbounded list. Declare ` +
      `${idsField}: z.array(...).max(MAX_BULK_SELECTION) in the handler schema.`,
  });
}

function isFieldConditionLike(candidate: unknown): candidate is FieldCondition {
  return typeof candidate === "boolean" || isPlainObject(candidate);
}

// Field names are checked where the list's fields are known (entityList).
function validateBulkFormVisible(bulk: string, entry: Readonly<Record<string, unknown>>): void {
  const visible = entry["visible"];
  if (visible === undefined) return;
  if (!isFieldConditionLike(visible)) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.formVisibleNotCondition, {
      message: `${bulk} has a visible that is no field condition. Use a boolean or { field, eq | ne | ... }.`,
    });
  }
  assertConditionShape(`${bulk} visible`, visible);
}

function validateBulkTypeToConfirm(
  bulk: string,
  entry: Readonly<Record<string, unknown>>,
  rowActions: readonly ListRowAction[],
): void {
  const typeToConfirm = entry["typeToConfirm"];
  if (typeToConfirm === undefined) {
    const target = rowActions.find((action) => action.id === entry["rowAction"]);
    if (target !== undefined && "typeToConfirm" in target && target.typeToConfirm !== undefined) {
      throw bootRuleError(LIST_BULK_ACTION_RULES.bulkBypassesTypeToConfirm, {
        message:
          `${bulk} runs row action "${target.id}", which sets typeToConfirm, ` +
          `so the bulk run would skip the typed confirmation. Set typeToConfirm: { value } and confirm on the bulk action.`,
      });
    }
    return;
  }
  if (entry["confirm"] === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.typeToConfirmWithoutConfirm, {
      message: `${bulk} sets typeToConfirm without confirm — there is no dialog to type into. Add confirm or remove typeToConfirm.`,
    });
  }
  if (!isPlainObject(typeToConfirm) || !Object.hasOwn(typeToConfirm, "value")) {
    throw bootRuleError(SCREEN_ACTION_RULES.typeToConfirmFieldNotAllowed, {
      message: `${bulk} needs typeToConfirm: { value } — a bulk action has no single row to read a field from.`,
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
  bulk: string,
  entry: Readonly<Record<string, unknown>>,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  assertBulkLabel(bulk, entry);
  const query = entry["query"];
  if (typeof query !== "string" || query === "") {
    throw bootRuleError(LIST_BULK_ACTION_RULES.downloadQueryMissing, {
      message: `${bulk} needs query: the QN of the query that returns { fileName, url }.`,
    });
  }
  const handler = isValidQn(query)
    ? featureMap.get(parseQn(query).scope)?.queryHandlers[parseQn(query).name]
    : undefined;
  if (handler === undefined) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.downloadQueryUnregistered, {
      message: `${bulk} names query "${query}", which is not a registered query-handler. Check the QN spelling.`,
    });
  }
  const branches = objectBranchesOf(handler.schema);
  if (branches === undefined || !branches.every((branch) => isIdsFieldBounded(branch, "ids"))) {
    throw bootRuleError(LIST_BULK_ACTION_RULES.downloadIdsUnbounded, {
      message:
        `${bulk} sends the selected ids to query "${query}", whose schema does not bound ` +
        `"ids" to at most ${MAX_BULK_SELECTION} (in every union option). Declare ids: z.array(z.string()).max(MAX_BULK_SELECTION).`,
    });
  }
}

function rejectUnknownBulkKeys(
  bulk: string,
  entry: Readonly<Record<string, unknown>>,
  allowedKeys: readonly string[],
): void {
  const unknown = Object.keys(entry).filter((key) => !allowedKeys.includes(key));
  if (unknown.length === 0) return;
  throw bootRuleError(LIST_BULK_ACTION_RULES.unknownKey, {
    message:
      `${bulk} has unknown key(s) ${unknown.map((k) => `"${k}"`).join(", ")}. ` +
      `Allowed keys: ${allowedKeys.join(", ")}.`,
  });
}

/** `where` is the full message prefix, e.g. `[Feature x] Screen "y" (entityList)`. */
export function validateListBulkActions(
  ctx: ScreenValidationContext,
  where: string,
  list: {
    readonly bulkActions?: unknown;
    readonly rowActions?: readonly ListRowAction[] | undefined;
  },
): void {
  const { bulkActions, rowActions } = list;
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
    const bulk = `${where} bulk action "${id}"`;
    validateActionIntent(`${where} bulk`, { id, intent: entry["intent"] });
    if (entry["kind"] === "download") {
      rejectUnknownBulkKeys(bulk, entry, LIST_BULK_DOWNLOAD_ACTION_KEYS);
      validateBulkDownloadTarget(bulk, entry, ctx.featureMap);
      continue;
    }
    const opensForm = Object.hasOwn(entry, "screen");
    if (opensForm && Object.hasOwn(entry, "typeToConfirm")) {
      throw bootRuleError(LIST_BULK_ACTION_RULES.typeToConfirmOnFormBulk, {
        message: `${bulk} opens a form screen and has no confirm dialog, so typeToConfirm has no effect. Remove it and confirm inside the opened form.`,
      });
    }
    rejectUnknownBulkKeys(
      bulk,
      entry,
      opensForm ? LIST_BULK_FORM_ACTION_KEYS : LIST_BULK_ACTION_KEYS,
    );
    if (opensForm) {
      const { screenId, form } = resolveBulkFormScreen(bulk, entry, ctx.feature.name, ctx);
      const idsField = validateBulkIdsField(bulk, entry, screenId, form);
      validateBulkIdsBounded(bulk, idsField, form, ctx.featureMap);
      validateBulkFormVisible(bulk, entry);
    } else {
      validateBulkActionTarget(bulk, entry["rowAction"], rowActions ?? []);
      validateBulkTypeToConfirm(bulk, entry, rowActions ?? []);
    }
  }
}
