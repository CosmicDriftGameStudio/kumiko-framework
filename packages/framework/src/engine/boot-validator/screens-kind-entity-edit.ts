import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { compareByCodepoint } from "../../utils/compare.ts";
import {
  conditionFields,
  isExtensionEditSection,
  normalizeEditField,
  sectionFieldSpecs,
} from "../screen-helpers.ts";
import type { EditSectionSpec, EntityEditScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { rejectFieldActions } from "./screens-field-actions.ts";
import {
  validateEditFieldExtras,
  validateNoWidgetRequiredField,
} from "./screens-forms-entity-fields.ts";
import { validateFieldFormRefs, validateFillActionTarget } from "./screens-forms-field-extras.ts";
import { validateFieldsXorGroups, validateWizardLayout } from "./screens-forms-layout.ts";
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
import type { ScreenSite } from "./screens-nav-targets.ts";
import { validateRedirectTarget } from "./screens-redirect.ts";

type EditedEntity = { name: string; def: EntityDefinition; fieldNames: ReadonlySet<string> };

function validateEntityEditField(
  site: ScreenSite<"entityEdit">,
  entity: EditedEntity,
  fieldSpec: Parameters<typeof normalizeEditField>[0],
): void {
  const { def, fieldNames } = entity;
  const normalized = normalizeEditField(fieldSpec);
  if (!fieldNames.has(normalized.field)) {
    throw bootRuleError(SCREEN_KIND_RULES.unknownFieldReference, {
      message: buildUnknownFieldMessage(site, normalized.field, entity.name, fieldNames),
    });
  }
  rejectFieldActions(site, "entityEdit", normalized);
  validateNoWidgetRequiredField(site, def, normalized);
  validateEditFieldExtras(site, def, normalized);
  const fieldWhere = `${site.where} field "${normalized.field}"`;
  validateFieldFormRefs(fieldWhere, normalized, fieldNames);
  validateFillActionTarget(fieldWhere, normalized, def.fields[normalized.field]);
}

function validateEntityEditSection(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityEdit">,
  entity: EditedEntity,
  section: EditSectionSpec,
): void {
  validateRecordSectionActions(ctx, site, section);
  if (isExtensionEditSection(section)) {
    assertExtensionSectionHasComponent(site, section);
  } else {
    rejectProjectionDetailOnlySection(site, section);
    validateFieldsXorGroups(site.where, section);
    for (const fieldSpec of sectionFieldSpecs(section)) {
      validateEntityEditField(site, entity, fieldSpec);
    }
  }
}

export function validateEntityEditScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"entityEdit">,
  screen: EntityEditScreenDefinition,
): void {
  const entityDef = resolveScreenEntity(ctx, site, screen.entity);
  const fieldNames = new Set(Object.keys(entityDef.fields));
  const entity = { name: screen.entity, def: entityDef, fieldNames };
  rejectEmptySections(site, screen.layout.sections.length);
  rejectProjectionDetailOnlyCardsOptions(site, screen.layout);
  for (const section of screen.layout.sections) {
    validateEntityEditSection(ctx, site, entity, section);
  }
  validateWizardLayout(ctx, site, screen.layout);
  for (const action of screen.actions ?? []) {
    validateRecordHeaderAction(ctx, site, screen.entity, action);
  }
  if (screen.recordTitleField !== undefined && !fieldNames.has(screen.recordTitleField)) {
    throw bootRuleError(SCREEN_KIND_RULES.entityEditRecordTitleFieldUnknown, {
      message:
        `${site.where} recordTitleField ` +
        `"${screen.recordTitleField}" is not a field of entity "${screen.entity}" ` +
        `(known: ${[...fieldNames].sort(compareByCodepoint).join(", ")}).`,
    });
  }
  if (screen.readOnly !== undefined) {
    assertConditionShape(`${site.where} readOnly`, screen.readOnly);
  }
  const unknownReadOnlyField =
    typeof screen.readOnly === "object"
      ? conditionFields(screen.readOnly).find((field) => !fieldNames.has(field))
      : undefined;
  if (unknownReadOnlyField !== undefined) {
    throw bootRuleError(SCREEN_KIND_RULES.entityEditReadOnlyFieldUnknown, {
      message:
        `${site.where} readOnly condition field ` +
        `"${unknownReadOnlyField}" is not a field of entity "${screen.entity}" ` +
        `(known: ${[...fieldNames].sort(compareByCodepoint).join(", ")}).`,
    });
  }
  if (screen.redirect !== undefined) {
    validateRedirectTarget(ctx, site, screen.redirect);
  }
}
