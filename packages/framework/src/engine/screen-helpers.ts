import type { SortNulls } from "@cosmicdrift/kumiko-types/fields";
import type { FieldConditionLeaf } from "@cosmicdrift/kumiko-types/screen";
import { createFallbackLogger } from "../logging/utils.ts";
import type { FieldDefinition, SelectFieldDef } from "./types/fields.ts";
import type {
  ActionFormScreenDefinition,
  ConfigEditScreenDefinition,
  EditExtensionSection,
  EditFieldSpec,
  EditFieldsSection,
  EditSectionSpec,
  EditStepListSection,
  EditWriteFormFooterSection,
  EditWriteFormSection,
  EntityEditScreenDefinition,
  FieldCondition,
  FormatSpec,
  ListColumnSpec,
  ProjectionDetailScreenDefinition,
  RowAction,
  RowActionDownload,
  ScreenDefinition,
  SecretMintScreenDefinition,
  ToolbarAction,
} from "./types/screen.ts";

const log = createFallbackLogger("kumiko");

// Entity name the renderer gives the synthesized entity of an actionForm, secretMint or confirm
// step. It is not registered, so nothing server-side may treat it as a real entity.
export const ACTION_FORM_PSEUDO_ENTITY = "__action-form__";

// Every screen type carrying `listScreenId` declares it identically; centralizing
// here keeps the switch the only place that grows for a new screen type.
export function explicitListScreenId(screen: ScreenDefinition): string | undefined {
  switch (screen.type) {
    case "custom":
    case "projectionDetail":
    case "entityEdit":
    case "actionForm":
    case "secretMint":
    case "entityList":
    case "projectionList":
    case "configEdit":
    case "dashboard":
      return screen.listScreenId;
    default:
      return undefined;
  }
}

// Screen refs may be short ids or `<feature>:screen:<id>` QNs (boot-validator
// accepts both for navigate targets and listScreenId); compare on the short id.
export function screenShortId(ref: string): string {
  return ref.slice(ref.lastIndexOf(":") + 1);
}

// Shared by the renderer breadcrumb and the boot-validator so both resolve
// parents the same way; `getId` lets each caller normalize `screen.id`.
export function resolveNavParentScreen(
  screens: readonly ScreenDefinition[],
  detail: ScreenDefinition,
  getId: (screen: ScreenDefinition) => string,
): ScreenDefinition | undefined {
  const detailScreenId = screenShortId(getId(detail));

  const listFromExplicit = ((): ScreenDefinition | undefined => {
    const explicitId = explicitListScreenId(detail);
    return explicitId !== undefined
      ? screens.find((s) => screenShortId(getId(s)) === screenShortId(explicitId))
      : undefined;
  })();

  // rowActions, toolbarActions, the `actions` of a record screen, and drawer-kind actions (which
  // mount inline and have no page of their own) all count as "reached from" that screen.
  const navigatesToDetail = (
    actions: readonly (RowAction | RowActionDownload | ToolbarAction)[] | undefined,
  ): boolean =>
    (actions ?? []).some(
      (a) =>
        (a.kind === "navigate" || a.kind === "drawer") &&
        a.screen !== undefined &&
        screenShortId(a.screen) === detailScreenId,
    );
  // A form opened only from a record screen (e.g. a status dialog) has that record as its parent.
  const recordFromAction = screens.find(
    (s) =>
      (s.type === "projectionDetail" || s.type === "entityEdit") &&
      screenShortId(getId(s)) !== detailScreenId &&
      navigatesToDetail(s.actions),
  );
  // The create button of an entityList navigates to its createScreen, so the
  // list is that screen's parent just like for a rowAction target.
  const listFromRowAction = screens.find((s) => {
    if (
      s.type === "entityList" &&
      s.createScreen !== undefined &&
      screenShortId(s.createScreen) === detailScreenId
    )
      return true;
    if (s.type !== "entityList" && s.type !== "projectionList") return false;
    return navigatesToDetail(s.rowActions) || navigatesToDetail(s.toolbarActions);
  });

  const listFromEntity =
    detail.type === "entityEdit"
      ? screens.find((s) => s.type === "entityList" && s.entity === detail.entity)
      : undefined;

  return listFromExplicit ?? listFromRowAction ?? recordFromAction ?? listFromEntity;
}

export type EditLayoutScreen =
  | ProjectionDetailScreenDefinition
  | EntityEditScreenDefinition
  | ActionFormScreenDefinition
  | ConfigEditScreenDefinition
  | SecretMintScreenDefinition;

// Shared by boot-validators that walk the EditLayout shape (entityEdit's
// layout, reused verbatim by projectionDetail/actionForm/configEdit/secretMint).
export function isEditLayoutScreen(screen: ScreenDefinition): screen is EditLayoutScreen {
  return (
    screen.type === "projectionDetail" ||
    screen.type === "entityEdit" ||
    screen.type === "actionForm" ||
    screen.type === "configEdit" ||
    screen.type === "secretMint"
  );
}

export function isExtensionEditSection(section: EditSectionSpec): section is EditExtensionSection {
  return section.kind === "extension";
}

export function isFieldsEditSection(section: EditSectionSpec): section is EditFieldsSection {
  return section.kind === undefined || section.kind === "fields";
}

export function isWriteFormEditSection(section: EditSectionSpec): section is EditWriteFormSection {
  return section.kind === "writeForm";
}

export function isAboveTabsStepList(
  section: ProjectionDetailScreenDefinition["layout"]["sections"][number],
): section is EditStepListSection {
  return "kind" in section && section.kind === "stepList" && section.placement === "above-tabs";
}

export function isFooterWriteForm(section: EditSectionSpec): section is EditWriteFormFooterSection {
  return isWriteFormEditSection(section) && section.placement === "footer";
}

/** Structural reader contract for every section that can carry `fields` and/or `groups`: the
 *  `EditFieldsSection` union members and `EditWriteFormSection` all assign without narrowing. */
export type FieldsOrGroupsSection = {
  readonly fields?: readonly EditFieldSpec[];
  readonly groups?: readonly {
    readonly title: string;
    readonly fields: readonly EditFieldSpec[];
  }[];
};

// Union of both sources, unlike the boot-validator's either-or flattening: that
// one runs after the fields-XOR-groups check, collectors run without it and must
// not drop a source.
export function sectionFieldSpecs(section: FieldsOrGroupsSection): readonly EditFieldSpec[] {
  return [...(section.fields ?? []), ...(section.groups?.flatMap((group) => group.fields) ?? [])];
}

// Type guard — narrows FieldRenderer to FormatSpec. Useful for renderer
// authors who branch on the three FieldRenderer variants without manual
// "format" in renderer checks.
export function isFormatSpec(r: unknown): r is FormatSpec {
  return typeof r === "object" && r !== null && "format" in r && typeof r.format === "string";
}

// Collapse the string-shorthand into the object form. Both the boot-validator
// and (later) ui-core's view-model builder iterate over fields/columns — the
// helper keeps that loop from growing two branches everywhere.
export function normalizeListColumn(c: ListColumnSpec): Exclude<ListColumnSpec, string> {
  const col = typeof c === "string" ? { field: c } : c;
  if (
    typeof process !== "undefined" &&
    process.env.NODE_ENV !== "production" &&
    col.renderer !== undefined &&
    typeof col.renderer === "function"
  ) {
    log.warn(
      `normalizeListColumn: field "${col.field}" has a function renderer, which JSON.stringify drops. Migrate it to a FormatSpec ({ format: "..." }).`,
    );
  }
  return col;
}

export function declaredSortNulls(field: FieldDefinition | undefined): SortNulls | undefined {
  return field !== undefined && "sortNulls" in field ? field.sortNulls : undefined;
}

// Postgres' own null order without an explicit NULLS clause: last ascending, first descending.
export function nullsSortFirst(descending: boolean, declared: SortNulls | undefined): boolean {
  return declared === undefined ? descending : declared === "first";
}

const ISO_INSTANT_PATTERN = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/;

/** Fixed-width text of an ISO instant, undefined for any other string. Instant.toString()
 *  drops trailing fraction zeros, so "…00.5Z" and "…00.25Z" only compare by time this way. */
export function instantSortKey(value: string): string | undefined {
  const match = ISO_INSTANT_PATTERN.exec(value);
  if (match === null) return undefined;
  return `${match[1]}.${(match[2] ?? "").padEnd(9, "0")}Z`;
}

/** Evaluates a declarative FieldCondition against the current row/form
 *  values. THE single implementation — renderer (row-action visibility),
 *  headless view-model (visible/readOnly/required) and render-edit
 *  (form-condition closures) reuse it; three hand-rolled copies had
 *  already drifted in shape. */
export function evalFieldCondition(cond: FieldCondition, values: Record<string, unknown>): boolean {
  if (typeof cond === "boolean") return cond;
  if ("all" in cond) return cond.all.every((part) => evalFieldCondition(part, values));
  // A missing field is null, so `eq: null`, `ne: null` and `notIn: [null, ""]` treat it like an empty one.
  const val = values[cond.field] ?? null;
  if ("eq" in cond) return val === cond.eq;
  if ("in" in cond) return cond.in.includes(val);
  if ("notIn" in cond) return !cond.notIn.includes(val);
  return val !== cond.ne;
}

/** The single-field conditions an `all` combines (the condition itself when it is no `all`). */
export function conditionLeaves(
  cond: Exclude<FieldCondition, boolean>,
): readonly FieldConditionLeaf[] {
  return "all" in cond ? cond.all.flatMap(conditionLeaves) : [cond];
}

/** Every field name the condition reads, in declaration order. */
export function conditionFields(cond: Exclude<FieldCondition, boolean>): readonly string[] {
  return conditionLeaves(cond).map((leaf) => leaf.field);
}

type EmptyStateText = { readonly title: string; readonly description?: string | undefined };

/** Picks the first emptyState variant whose `when` matches the record, else the base emptyState.
 *  Shared by the renderer and the specs' tests so they cannot diverge. */
export function pickEmptyStateText<
  Variant extends EmptyStateText & { readonly when: FieldCondition },
  EmptyState extends EmptyStateText & { readonly variants?: readonly Variant[] },
>(
  emptyState: EmptyState | undefined,
  record: Readonly<Record<string, unknown>>,
): EmptyState | Variant | undefined {
  if (emptyState === undefined) return undefined;
  return (
    emptyState.variants?.find((variant) => evalFieldCondition(variant.when, { ...record })) ??
    emptyState
  );
}

// A row that lacks the condition's field counts as locked: an unreadable lock state
// must not open the record.
export function isRecordLocked(
  lockedWhen: FieldCondition | undefined,
  row: Readonly<Record<string, unknown>>,
): boolean {
  if (lockedWhen === undefined) return false;
  if (typeof lockedWhen === "object" && !conditionFields(lockedWhen).every((name) => name in row))
    return true;
  return evalFieldCondition(lockedWhen, { ...row });
}

type SelectOptionRules = Pick<SelectFieldDef, "options" | "conditionalOptions">;

export type UnavailableSelectOption = {
  readonly field: string;
  readonly value: string;
  readonly allowed: readonly string[];
};

/** Options of a select field that are offered for the given row values, in declaration order. */
export function availableSelectOptions(
  field: SelectOptionRules,
  values: Record<string, unknown>,
): readonly string[] {
  const rules = field.conditionalOptions;
  if (!rules || rules.length === 0) return field.options;
  return field.options.filter((option) =>
    rules.every((rule) => !rule.options.includes(option) || evalFieldCondition(rule.when, values)),
  );
}

// Key-order-stable: stored jsonb and schema-parsed rows order object keys differently.
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (!nested || typeof nested !== "object" || Array.isArray(nested)) return nested;
    return Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a.localeCompare(b)));
  });
}

export function isUnchangedValue(a: unknown, b: unknown): boolean {
  return stableJson(a) === stableJson(b);
}

/** Select values that violate a `conditionalOptions` rule. With `previous`, a field is only
 *  checked when it or one of its condition fields changed, so legacy rows stay editable. */
export function findUnavailableSelectOptions(
  fields: Readonly<Record<string, FieldDefinition>>,
  values: Record<string, unknown>,
  previous?: Record<string, unknown>,
): readonly UnavailableSelectOption[] {
  const unavailable: UnavailableSelectOption[] = [];
  for (const [name, def] of Object.entries(fields)) {
    if (def.type !== "select" || !def.conditionalOptions) continue;
    const value = values[name];
    if (typeof value !== "string" || value === "") continue;
    if (previous) {
      const watched = [
        name,
        ...def.conditionalOptions.flatMap((rule) => conditionFields(rule.when)),
      ];
      if (watched.every((key) => isUnchangedValue(values[key], previous[key]))) continue;
    }
    const allowed = availableSelectOptions(def, values);
    if (!allowed.includes(value)) unavailable.push({ field: name, value, allowed });
  }
  return unavailable;
}

export function normalizeEditField(f: EditFieldSpec): Exclude<EditFieldSpec, string> {
  return typeof f === "string" ? { field: f } : f;
}
