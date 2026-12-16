import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  conditionFields,
  isExtensionEditSection,
  normalizeEditField,
  sectionFieldSpecs,
} from "../screen-helpers.ts";
import type { EditSectionSpec, EntityEditScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { validateRedirectTarget } from "./screens-actions.ts";
import { rejectFieldActions } from "./screens-field-actions.ts";
import {
  validateEditFieldExtras,
  validateFieldsXorGroups,
  validateNoWidgetRequiredField,
  validateWizardLayout,
} from "./screens-forms.ts";
import {
  validateFieldExtrasByType,
  validateFieldFormRefs,
  validateFillActionTarget,
} from "./screens-forms-field-extras.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import {
  assertExtensionSectionHasComponent,
  buildUnknownFieldMessage,
  rejectEmptySections,
  rejectProjectionDetailOnlyCardsOptions,
  rejectProjectionDetailOnlySection,
  resolveScreenEntity,
  type ScreenValidationContext,
  validateRecordHeaderAction,
  validateRecordSectionActions,
} from "./screens-kind-shared.ts";

function validateEntityEditField(
  featureName: string,
  screenId: string,
  entityName: string,
  entityDef: EntityDefinition,
  fieldNames: ReadonlySet<string>,
  fieldSpec: Parameters<typeof normalizeEditField>[0],
  allWriteHandlerQns: ReadonlySet<string>,
): void {
  const normalized = normalizeEditField(fieldSpec);
  if (!fieldNames.has(normalized.field)) {
    throw bootRuleError(SCREEN_KIND_RULES.unknownFieldReference, {
      message: buildUnknownFieldMessage(
        featureName,
        screenId,
        normalized.field,
        entityName,
        fieldNames,
      ),
    });
  }
  rejectFieldActions(featureName, screenId, "entityEdit", normalized);
  validateNoWidgetRequiredField(featureName, screenId, entityDef, normalized);
  validateEditFieldExtras(featureName, screenId, entityDef, normalized);
  const fieldWhere = `[Feature ${featureName}] Screen "${screenId}" (entityEdit) field "${normalized.field}"`;
  validateFieldFormRefs(fieldWhere, normalized, fieldNames);
  validateFillActionTarget(fieldWhere, normalized, entityDef.fields[normalized.field]);
  validateFieldExtrasByType(fieldWhere, normalized, entityDef.fields, allWriteHandlerQns);
}

function validateEntityEditSection(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityEditScreenDefinition,
  entityDef: EntityDefinition,
  fieldNames: ReadonlySet<string>,
  section: EditSectionSpec,
): void {
  const featureName = ctx.feature.name;
  validateRecordSectionActions(ctx, screenId, "entityEdit", section);
  if (isExtensionEditSection(section)) {
    assertExtensionSectionHasComponent(featureName, screenId, "entityEdit", section);
  } else {
    rejectProjectionDetailOnlySection(featureName, screenId, "entityEdit", section);
    validateFieldsXorGroups(`[Feature ${featureName}] Screen "${screenId}" (entityEdit)`, section);
    for (const fieldSpec of sectionFieldSpecs(section)) {
      validateEntityEditField(
        featureName,
        screenId,
        screen.entity,
        entityDef,
        fieldNames,
        fieldSpec,
        ctx.allWriteHandlerQns,
      );
    }
  }
}

export function validateEntityEditScreen(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: EntityEditScreenDefinition,
): void {
  const featureName = ctx.feature.name;
  const entityDef = resolveScreenEntity(ctx, screenId, screen.entity);
  const fieldNames = new Set(Object.keys(entityDef.fields));
  rejectEmptySections(featureName, screenId, "entityEdit", screen.layout.sections.length);
  rejectProjectionDetailOnlyCardsOptions(featureName, screenId, "entityEdit", screen.layout);
  for (const section of screen.layout.sections) {
    validateEntityEditSection(ctx, screenId, screen, entityDef, fieldNames, section);
  }
  validateWizardLayout(featureName, screenId, "entityEdit", screen.layout, ctx.featureMap);
  for (const action of screen.actions ?? []) {
    validateRecordHeaderAction(ctx, screenId, "entityEdit", screen.entity, action);
  }
  if (screen.recordTitleField !== undefined && !fieldNames.has(screen.recordTitleField)) {
    throw bootRuleError(SCREEN_KIND_RULES.entityEditRecordTitleFieldUnknown, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (entityEdit) recordTitleField ` +
        `"${screen.recordTitleField}" is not a field of entity "${screen.entity}" ` +
        `(known: ${[...fieldNames].sort().join(", ")}).`,
    });
  }
  if (screen.readOnly !== undefined) {
    assertConditionShape(
      `[Feature ${featureName}] Screen "${screenId}" (entityEdit) readOnly`,
      screen.readOnly,
    );
  }
  const unknownReadOnlyField =
    typeof screen.readOnly === "object"
      ? conditionFields(screen.readOnly).find((field) => !fieldNames.has(field))
      : undefined;
  if (unknownReadOnlyField !== undefined) {
    throw bootRuleError(SCREEN_KIND_RULES.entityEditReadOnlyFieldUnknown, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (entityEdit) readOnly condition field ` +
        `"${unknownReadOnlyField}" is not a field of entity "${screen.entity}" ` +
        `(known: ${[...fieldNames].sort().join(", ")}).`,
    });
  }
  if (screen.redirect !== undefined) {
    validateRedirectTarget(ctx.feature, screenId, "entityEdit", screen.redirect, ctx);
  }
}
