import type {
  EditFieldSpec,
  EditFieldsSection,
  EntityDefinition,
  EntityEditScreenDefinition,
  FormDerivationScreen,
  RowAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  evalFieldCondition,
  isFieldRequired,
  isFieldVisible,
  isFormDerivationInputMode,
  isUnusedFallbackOperand,
  normalizeEditField,
  parseRefTarget,
  sectionFieldSpecs,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { definedProps, translatedProps } from "./defined-props.ts";
import { deriveFieldHints, type EntityFieldDef } from "./edit-field-hints.ts";
import type { NormalizedEditField } from "./field-affix-hints.ts";
import { resolveFieldText } from "./field-text.ts";
import { fieldLabelKey } from "./list.ts";
import type { EditFieldViewModel, EditSectionViewModel, Translate } from "./types.ts";

export type ComputeEditViewModelInput<
  TValues extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
> = {
  readonly screen: EntityEditScreenDefinition;
  readonly entity: Pick<EntityDefinition, "fields" | "defaultCurrency">;
  readonly values: TValues;
  readonly translate: Translate;
  readonly featureName: string;
  /** Which write the form drives. Applies the screen's `writeExcludedFields`
   *  for that verb (create hides them, update shows them read-only); omitted
   *  means no exclusion applies. */
  readonly mode?: EditFormMode;
  /** The record being edited; omitted on create. */
  readonly entityId?: string;
  /** actionForm `derive`: computed fields render read-only (and never block submit
   *  as required) unless their derivation currently leaves them to the user. */
  readonly derivation?: FormDerivationScreen;
  /** Qualified name of the actionForm or configEdit screen this form belongs to. File fields then
   *  upload for that screen (`uploadActionForm`) instead of for an entity; the server resolves the
   *  field from the screen. Set explicitly: secretMint and confirm forms share the pseudo-entity
   *  but cannot take uploads. */
  readonly actionFormScreenQn?: string;
};

export type EditFormMode = "create" | "update";

export type FieldsSectionContext = ComputeEditViewModelInput & {
  readonly excludedFields: ReadonlySet<string>;
  readonly documentFieldNames: ReadonlySet<string>;
};

export function computeFieldsSectionViewModel(
  sectionSpec: EditFieldsSection,
  context: FieldsSectionContext,
): EditSectionViewModel {
  const { screen, values, translate } = context;
  // `groups` flattens into the same per-field pipeline as plain `fields`;
  // the group structure just re-groups the computed views by name.
  const declaredFieldSpecs = sectionFieldSpecs(sectionSpec);
  const fields = declaredFieldSpecs
    .filter((fieldSpec) => !isHiddenByExclusion(fieldSpec, context))
    .map((fieldSpec) => computeFieldViewModel(fieldSpec, context));
  const groups = computeGroups(sectionSpec, fields, context);
  return {
    kind: "fields" as const,
    ...definedProps(sectionSpec, ["id"]),
    // The boot-validator rejects declared-empty sections (screens.ts), but a
    // create-excluded field list can still empty one here: then `visible` is false.
    visible: hasVisibleContent(fields, sectionSpec.actions, values),
    emptiedByWriteExclusion: declaredFieldSpecs.length > 0 && fields.length === 0,
    ...translatedProps(
      sectionSpec,
      ["title", "description", "subtitle", "upNextHint", "descriptionNarrow"],
      translate,
    ),
    ...definedProps(sectionSpec, ["summaryField"]),
    // Tabs mode renders this section as its own panel, where two columns reads
    // better than the single-column default a stacked form keeps.
    columns: sectionSpec.columns ?? (screen.layout.mode === "tabs" ? 2 : 1),
    ...(sectionSpec.columns !== undefined && { columnsDeclared: true as const }),
    ...(sectionSpec.flow === false && { flow: false as const }),
    fields,
    ...(groups !== undefined && { groups }),
    ...definedProps(sectionSpec, ["icon", "actions", "collapsed"]),
  };
}

function isHiddenByExclusion(
  fieldSpec: EditFieldSpec,
  { mode, excludedFields }: FieldsSectionContext,
): boolean {
  return mode === "create" && excludedFields.has(normalizeEditField(fieldSpec).field);
}

function computeGroups(
  sectionSpec: EditFieldsSection,
  fields: readonly EditFieldViewModel[],
  context: FieldsSectionContext,
) {
  const groups = "groups" in sectionSpec ? sectionSpec.groups : undefined;
  return groups
    ?.map((group) => ({
      ...group,
      fields: group.fields.filter((f) => !isHiddenByExclusion(f, context)),
    }))
    .filter((group) => group.fields.length > 0)
    .map((group) => ({
      title: context.translate(group.title),
      columns: group.columns ?? 2,
      ...(group.columns !== undefined && { columnsDeclared: true as const }),
      fields: group.fields.map((fieldSpec) => {
        const fieldName = normalizeEditField(fieldSpec).field;
        const fieldView = fields.find((f) => f.field === fieldName);
        if (fieldView === undefined) {
          throw new Error(
            `computeEditViewModel: screen "${context.screen.id}" group "${group.title}" references field ` +
              `"${fieldName}" that failed to resolve.`,
          );
        }
        return fieldView;
      }),
    }));
}

function computeFieldViewModel(
  fieldSpec: EditFieldSpec,
  context: FieldsSectionContext,
): EditFieldViewModel {
  const { screen, entity, values, translate, featureName, mode } = context;
  const normalized = normalizeEditField(fieldSpec);
  const { field } = normalized;
  const fieldDef = entity.fields[field];
  if (!fieldDef) {
    throw new Error(
      `computeEditViewModel: screen "${screen.id}" references unknown field "${field}" on entity "${screen.entity}"`,
    );
  }
  // Declared reference metadata (EditFieldSpec.refEntity) serves projectionDetail fields, whose
  // pseudo-entity declares every field as "text". A real non-text field keeps its own type and hints.
  const declaredRefTarget =
    normalized.refEntity !== undefined && fieldDef.type === "text"
      ? parseRefTarget(normalized.refEntity, featureName)
      : undefined;
  const textEntity = screen.fieldTextEntities?.[field] ?? screen.entity;
  const labelKey = screen.fieldLabels?.[field] ?? fieldLabelKey(featureName, textEntity, field);
  const lockedByDerivation = isLockedByDerivation(context.derivation, values, field);
  const readOnly =
    (mode === "update" && context.excludedFields.has(field)) ||
    lockedByDerivation ||
    (normalized.readOnly !== undefined && evalFieldCondition(normalized.readOnly, values));
  return {
    field,
    label: resolveFieldText(labelKey, values, translate).text,
    type: declaredRefTarget !== undefined ? "reference" : fieldDef.type,
    value: values[field],
    visible: isEditFieldVisible(normalized, fieldDef, values),
    readOnly,
    // A screen-level `required: false` overrides an entity-required field.
    required: !lockedByDerivation && isEditFieldRequired(normalized, fieldDef, values),
    ...definedProps(normalized, ["span", "renderer"]),
    ...deriveFieldHints({
      fieldDef,
      normalized,
      declaredRefTarget,
      values,
      translate,
      featureName,
      textEntity,
      entityName: screen.entity,
      defaultCurrency: entity.defaultCurrency,
      entityId: context.entityId,
      actionFormScreenQn: context.actionFormScreenQn,
      documentFieldNames: context.documentFieldNames,
    }),
  };
}

// A section whose only content is an action (a conditional field plus a delete button) stays on the screen.
function hasVisibleContent(
  fields: readonly EditFieldViewModel[],
  actions: readonly RowAction[] | undefined,
  values: Readonly<Record<string, unknown>>,
): boolean {
  if (fields.some((field) => field.visible)) return true;
  return (actions ?? []).some(
    (action) => action.visible === undefined || evalFieldCondition(action.visible, values),
  );
}

// A computed field the user can't currently type into, or a fallback operand
// that the list rows make irrelevant: read-only and never blocking as required.
function isLockedByDerivation(
  derivation: FormDerivationScreen | undefined,
  values: Readonly<Record<string, unknown>>,
  field: string,
): boolean {
  if (derivation === undefined) return false;
  const isDerivedAndLocked =
    derivation.derive?.[field] !== undefined &&
    !isFormDerivationInputMode(derivation, values, field);
  return isDerivedAndLocked || isUnusedFallbackOperand(derivation, values, field);
}

// A screen-spec condition overrides the entity's own visibleWhen / required / requiredWhen.
function isEditFieldVisible(
  normalized: NormalizedEditField,
  fieldDef: EntityFieldDef,
  values: Readonly<Record<string, unknown>>,
): boolean {
  return normalized.visible !== undefined
    ? evalFieldCondition(normalized.visible, values)
    : isFieldVisible(fieldDef, values);
}

function isEditFieldRequired(
  normalized: NormalizedEditField,
  fieldDef: EntityFieldDef,
  values: Readonly<Record<string, unknown>>,
): boolean {
  return normalized.required !== undefined
    ? evalFieldCondition(normalized.required, values)
    : isFieldRequired(fieldDef, values);
}
