import { compareByCodepoint } from "../../utils/compare.ts";
import { conditionFields } from "../screen-helpers.ts";
import type {
  FieldCondition,
  ListRowAction,
  RelatedListToolbarAction,
  RowFieldExtractor,
  ToolbarAction,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";

const NO_DERIVED_FIELDS: ReadonlySet<string> = new Set();

type ActionFieldRefSite = {
  readonly featureName: string;
  readonly screenId: string;
  readonly actionKind: "rowAction" | "toolbarAction" | "fieldAction" | "bulkAction";
  readonly actionId: string;
};

function sortedOrNone(names: Iterable<string>): string {
  return [...names].sort(compareByCodepoint).join(", ") || "(none)";
}

function checkExtractorFieldRefs(
  site: ActionFieldRefSite,
  label: string,
  extractor: RowFieldExtractor | undefined,
  fieldNames: ReadonlySet<string>,
  rowMeta: ReadonlySet<string>,
): void {
  // skip: the extractor is an optional action slot — without it there are
  // no field references to validate.
  if (extractor === undefined) {
    return;
  }
  const sources = "pick" in extractor ? extractor.pick : Object.values(extractor.map);
  for (const source of sources) {
    if (rowMeta.has(source)) continue;
    if (!fieldNames.has(source)) {
      throw bootRuleError(SCREEN_ACTION_RULES.actionUnknownFieldRef, {
        message:
          `[Feature ${site.featureName}] Screen "${site.screenId}" ${site.actionKind} "${site.actionId}" ` +
          `${label} references unknown field "${source}". Known fields: ${sortedOrNone(fieldNames)}.`,
      });
    }
  }
}

function checkNavigateFilterFieldRefs(
  site: ActionFieldRefSite,
  action: ListRowAction | ToolbarAction | RelatedListToolbarAction,
  fieldNames: ReadonlySet<string>,
  rowMeta: ReadonlySet<string>,
): void {
  const filter = "filter" in action ? action.filter : undefined;
  const rowFields = [filter?.valueField, filter?.labelField].filter(
    (name): name is string => name !== undefined,
  );
  checkExtractorFieldRefs(
    site,
    "filter",
    rowFields.length > 0 ? { pick: rowFields } : undefined,
    fieldNames,
    rowMeta,
  );
}

function checkVisibleFieldRef(
  site: ActionFieldRefSite,
  visible: FieldCondition | undefined,
  fieldNames: ReadonlySet<string>,
  rowMeta: ReadonlySet<string>,
  derivedFieldNames: ReadonlySet<string>,
  property: "visible" | "disabled" | "active" = "visible",
): void {
  // skip: a missing or static condition has no field to check
  if (visible === undefined || typeof visible === "boolean") return;
  assertConditionShape(
    `[Feature ${site.featureName}] Screen "${site.screenId}" ${site.actionKind} "${site.actionId}" ${property}`,
    visible,
  );
  for (const name of conditionFields(visible)) {
    if (rowMeta.has(name) || fieldNames.has(name) || derivedFieldNames.has(name)) continue;
    const knownWithDerived = sortedOrNone([...fieldNames, ...derivedFieldNames]);
    throw bootRuleError(SCREEN_ACTION_RULES.actionVisibleUnknownField, {
      message:
        `[Feature ${site.featureName}] Screen "${site.screenId}" ${site.actionKind} "${site.actionId}" ` +
        `${property}.field references unknown field "${name}". Known fields: ${knownWithDerived}.`,
    });
  }
}

function checkTypeToConfirmFieldRef(
  site: ActionFieldRefSite,
  action: ListRowAction | ToolbarAction | RelatedListToolbarAction,
  fieldNames: ReadonlySet<string>,
  rowMeta: ReadonlySet<string>,
  derivedFieldNames: ReadonlySet<string>,
): void {
  const typeToConfirm = "typeToConfirm" in action ? action.typeToConfirm : undefined;
  if (typeToConfirm === undefined || !("field" in typeToConfirm)) return;
  const name = typeToConfirm.field;
  if (rowMeta.has(name) || fieldNames.has(name) || derivedFieldNames.has(name)) return;
  throw bootRuleError(SCREEN_ACTION_RULES.typeToConfirmUnknownField, {
    message:
      `[Feature ${site.featureName}] Screen "${site.screenId}" ${site.actionKind} "${site.actionId}" ` +
      `typeToConfirm.field references unknown field "${name}" — the confirm dialog would stay locked. ` +
      `Known fields: ${sortedOrNone([...fieldNames, ...derivedFieldNames])}.`,
  });
}

/** A bulk form action's `visible` runs against the list's rows, like a row action's. */
export function validateBulkFormVisibleFieldRefs(
  featureName: string,
  screenId: string,
  bulkId: string,
  visible: FieldCondition,
  fieldNames: ReadonlySet<string>,
  rowMeta: ReadonlySet<string>,
  derivedFieldNames: ReadonlySet<string>,
): void {
  const site: ActionFieldRefSite = {
    featureName,
    screenId,
    actionKind: "bulkAction",
    actionId: bulkId,
  };
  checkVisibleFieldRef(site, visible, fieldNames, rowMeta, derivedFieldNames);
}

// Pin an action's declarative field references against the entity
// fields — a typo in pick/map source fields or visible.field would otherwise
// silently yield `undefined` in the payload or permanently wrong visibility
// (same "typo only surfaces on click" class as navigate/handler). Exported for
// query-output-columns.ts, which reuses it against a projectionDetail's
// outputSchema-derived record shape instead of an entity's field map
// (relatedList toolbarActions' visible/params). visible.field may also name a
// read-time derived field of the entity (derivedFieldNames), because the list
// handler puts it on every row; extractors and entityId may not, because a
// derived value is display-only.
export function validateActionFieldRefs(
  featureName: string,
  screenId: string,
  actionKind: "rowAction" | "toolbarAction" | "fieldAction",
  actionId: string,
  action: ListRowAction | ToolbarAction | RelatedListToolbarAction,
  fieldNames: ReadonlySet<string>,
  rowMeta: ReadonlySet<string>,
  derivedFieldNames: ReadonlySet<string> = NO_DERIVED_FIELDS,
): void {
  const site: ActionFieldRefSite = { featureName, screenId, actionKind, actionId };
  // ToolbarAction.payload is a STATIC record (no row context) — only real
  // pick/map extractors are checked against the field names.
  const isExtractor = (v: unknown): v is RowFieldExtractor =>
    typeof v === "object" && v !== null && ("pick" in v || "map" in v);
  const payload = "payload" in action && isExtractor(action.payload) ? action.payload : undefined;
  const params = "params" in action && isExtractor(action.params) ? action.params : undefined;
  const visible: FieldCondition | undefined = "visible" in action ? action.visible : undefined;
  const entityId: string | undefined = "entityId" in action ? action.entityId : undefined;
  checkExtractorFieldRefs(site, "payload", payload, fieldNames, rowMeta);
  checkExtractorFieldRefs(site, "params", params, fieldNames, rowMeta);
  checkNavigateFilterFieldRefs(site, action, fieldNames, rowMeta);
  const headingFields = "headingFields" in action ? action.headingFields : undefined;
  checkExtractorFieldRefs(
    site,
    "headingFields",
    headingFields && { pick: headingFields },
    fieldNames,
    rowMeta,
  );
  checkVisibleFieldRef(site, visible, fieldNames, rowMeta, derivedFieldNames);
  const disabled: FieldCondition | undefined = "disabled" in action ? action.disabled : undefined;
  checkVisibleFieldRef(site, disabled, fieldNames, rowMeta, derivedFieldNames, "disabled");
  const activeWhen = "active" in action ? action.active?.when : undefined;
  checkVisibleFieldRef(site, activeWhen, fieldNames, rowMeta, derivedFieldNames, "active");
  checkTypeToConfirmFieldRef(site, action, fieldNames, rowMeta, derivedFieldNames);
  if (entityId !== undefined && entityId !== "id" && !fieldNames.has(entityId)) {
    throw bootRuleError(SCREEN_ACTION_RULES.actionEntityIdUnknownField, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" ${actionKind} "${actionId}" ` +
        `entityId references unknown field "${entityId}". Known fields: ${sortedOrNone(fieldNames)}.`,
    });
  }
}
