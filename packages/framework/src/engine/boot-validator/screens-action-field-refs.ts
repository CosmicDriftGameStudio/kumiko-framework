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
import type { ScreenSite } from "./screens-nav-targets.ts";

const NO_DERIVED_FIELDS: ReadonlySet<string> = new Set();

type ActionKind = "rowAction" | "toolbarAction" | "fieldAction";

type ActionFieldRefSite = ScreenSite & {
  readonly actionKind: ActionKind | "bulkAction";
  readonly actionId: string;
};

export type RowFieldRefs = {
  readonly fieldNames: ReadonlySet<string>;
  readonly rowMeta: ReadonlySet<string>;
  readonly derivedFieldNames?: ReadonlySet<string>;
};

function sortedOrNone(names: Iterable<string>): string {
  return [...names].sort(compareByCodepoint).join(", ") || "(none)";
}

function checkExtractorFieldRefs(
  site: ActionFieldRefSite,
  label: string,
  extractor: RowFieldExtractor | undefined,
  fields: RowFieldRefs,
): void {
  const { fieldNames, rowMeta } = fields;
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
          `${label} references unknown field "${source}". Known fields: ${sortedOrNone(
            fieldNames,
          )}.`,
      });
    }
  }
}

function checkNavigateFilterFieldRefs(
  site: ActionFieldRefSite,
  action: ListRowAction | ToolbarAction | RelatedListToolbarAction,
  fields: RowFieldRefs,
): void {
  const filter = "filter" in action ? action.filter : undefined;
  const rowFields = [filter?.valueField, filter?.labelField].filter(
    (name): name is string => name !== undefined,
  );
  checkExtractorFieldRefs(
    site,
    "filter",
    rowFields.length > 0 ? { pick: rowFields } : undefined,
    fields,
  );
}

function checkVisibleFieldRef(
  site: ActionFieldRefSite,
  visible: FieldCondition | undefined,
  fields: RowFieldRefs,
  property: "visible" | "disabled" | "active" = "visible",
): void {
  const { fieldNames, rowMeta, derivedFieldNames = NO_DERIVED_FIELDS } = fields;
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
  fields: RowFieldRefs,
): void {
  const { fieldNames, rowMeta, derivedFieldNames = NO_DERIVED_FIELDS } = fields;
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
  site: ScreenSite,
  bulk: { readonly id: string; readonly visible: FieldCondition },
  fields: RowFieldRefs,
): void {
  checkVisibleFieldRef(
    { ...site, actionKind: "bulkAction", actionId: bulk.id },
    bulk.visible,
    fields,
  );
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
  site: ScreenSite,
  entry: {
    readonly actionKind: ActionKind;
    readonly actionId: string;
    readonly action: ListRowAction | ToolbarAction | RelatedListToolbarAction;
  },
  fields: RowFieldRefs,
): void {
  const { featureName, screenId } = site;
  const { actionKind, actionId, action } = entry;
  const { fieldNames } = fields;
  const ref: ActionFieldRefSite = { ...site, actionKind, actionId };
  // ToolbarAction.payload is a STATIC record (no row context) — only real
  // pick/map extractors are checked against the field names.
  const isExtractor = (v: unknown): v is RowFieldExtractor =>
    typeof v === "object" && v !== null && ("pick" in v || "map" in v);
  const payload = "payload" in action && isExtractor(action.payload) ? action.payload : undefined;
  const params = "params" in action && isExtractor(action.params) ? action.params : undefined;
  const visible: FieldCondition | undefined = "visible" in action ? action.visible : undefined;
  const entityId: string | undefined = "entityId" in action ? action.entityId : undefined;
  checkExtractorFieldRefs(ref, "payload", payload, fields);
  checkExtractorFieldRefs(ref, "params", params, fields);
  checkNavigateFilterFieldRefs(ref, action, fields);
  const headingFields = "headingFields" in action ? action.headingFields : undefined;
  checkExtractorFieldRefs(ref, "headingFields", headingFields && { pick: headingFields }, fields);
  checkVisibleFieldRef(ref, visible, fields);
  const disabled: FieldCondition | undefined = "disabled" in action ? action.disabled : undefined;
  checkVisibleFieldRef(ref, disabled, fields, "disabled");
  const activeWhen = "active" in action ? action.active?.when : undefined;
  checkVisibleFieldRef(ref, activeWhen, fields, "active");
  checkTypeToConfirmFieldRef(ref, action, fields);
  if (entityId !== undefined && entityId !== "id" && !fieldNames.has(entityId)) {
    throw bootRuleError(SCREEN_ACTION_RULES.actionEntityIdUnknownField, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" ${actionKind} "${actionId}" ` +
        `entityId references unknown field "${entityId}". Known fields: ${sortedOrNone(
          fieldNames,
        )}.`,
    });
  }
}
