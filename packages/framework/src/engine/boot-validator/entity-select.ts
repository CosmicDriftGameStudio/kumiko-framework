import { type FieldDefinition, SELECT_OPTION_TONES } from "@cosmicdrift/kumiko-types/fields";
import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import { NAV_ICON_KEYS } from "@cosmicdrift/kumiko-types/nav-icon";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { ENTITY_SELECT_IMAGE_RULES } from "./entity-select-image-rules.ts";
import { assertNotDispatchOnlyQuery } from "./query-refs.ts";
import { assertRadioVariantIsRadio } from "./screens-forms-layout-rules.ts";
import { isSelectOptionTone } from "./select-option-tone.ts";

export function assertSelectOptionDescriptions(field: FieldDefinition, where: string): void {
  if (field.type !== "select" || field.optionDescriptions === undefined) return;
  for (const optionValue of Object.keys(field.optionDescriptions)) {
    if (!field.options.includes(optionValue)) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.selectOptionDescriptionNotAnOption, {
        message: `${where} optionDescriptions has the key "${optionValue}", which is not one of its options (${field.options.join(", ")}).`,
      });
    }
  }
}

export function validateEntitySelectOptionsQuery(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      const path = `${entityName}.${fieldName}`;
      const where = `[Feature ${feature.name}] Entity select field "${path}"`;
      assertNoSelectOptionsQuery(field, path, feature.name);
      assertSelectOptionTones(field, path, feature.name);
      assertSelectOptionIcons(field, path, feature.name);
      assertSelectOptionDescriptions(field, where);
      assertRadioVariantIsRadio(field, where);
      if (field.type !== "embedded") continue;
      for (const [subName, subField] of Object.entries(field.schema ?? {})) {
        assertNoSelectOptionsQuery(subField, `${path}.${subName}`, feature.name);
        assertSelectOptionTones(subField, `${path}.${subName}`, feature.name);
      }
    }
  }
}

function assertNoSelectOptionsQuery(
  field: { readonly type: string },
  path: string,
  featureName: string,
): void {
  // @cast-boundary schema-walk — embedded sub-field types don't declare optionsQuery, an untyped author may still set it
  const { optionsQuery, optionsQueryPayload } = field as {
    optionsQuery?: unknown;
    optionsQueryPayload?: unknown;
  };
  const declaresOptionsQuery = optionsQuery !== undefined || optionsQueryPayload !== undefined;
  if ((field.type === "select" || field.type === "multiSelect") && declaresOptionsQuery) {
    throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.selectOptionsQueryUnsupported, {
      message: `[Feature ${featureName}] Entity ${field.type} field "${path}" declares optionsQuery — not supported on entity fields because the stored value would not be validated against the query result. Use static options, or a reference field.`,
    });
  }
}

// A typo'd availability QN would only surface as a failed query when the form
// mounts, so it is pinned at boot like the other option queries.
export function validateEntitySelectAvailabilityQuery(
  feature: FeatureDefinition,
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (field.type !== "select" && field.type !== "multiSelect") continue;
      const query = field.optionsAvailabilityQuery;
      if (query === undefined) continue;
      if (query.length === 0 || !queryHandlers.has(query)) {
        throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.selectAvailabilityQueryUnregistered, {
          message: `[Feature ${feature.name}] ${field.type === "select" ? "Select" : "MultiSelect"} field "${fieldName}" on entity "${entityName}" declares optionsAvailabilityQuery "${query}" which is not a registered query-handler. Check the QN spelling (expected "<feature>:query:<short>") and that the handler is declared via r.queryHandler(...).`,
        });
      }
      assertNotDispatchOnlyQuery(
        queryHandlers.get(query),
        query,
        () =>
          `[Feature ${feature.name}] ${field.type} field "${fieldName}" on entity "${entityName}" optionsAvailabilityQuery`,
      );
    }
  }
}

function assertSelectOptionTones(
  field: { readonly type: string; readonly optionTones?: Readonly<Record<string, unknown>> },
  path: string,
  featureName: string,
): void {
  const tones = field.type === "select" ? Object.entries(field.optionTones ?? {}) : [];
  for (const [optionValue, tone] of tones) {
    if (!isSelectOptionTone(tone)) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.selectOptionToneInvalid, {
        message: `[Feature ${featureName}] Entity select field "${path}" optionTones["${optionValue}"] is "${String(tone)}" — expected one of ${SELECT_OPTION_TONES.join(", ")}.`,
      });
    }
  }
}

function assertSelectOptionIcons(field: FieldDefinition, path: string, featureName: string): void {
  if (field.type !== "select" || field.optionIcons === undefined) return;
  for (const [optionValue, icon] of Object.entries(field.optionIcons)) {
    if (!field.options.includes(optionValue)) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.selectOptionIconNotAnOption, {
        message: `[Feature ${featureName}] Entity select field "${path}" optionIcons has the key "${optionValue}", which is not one of its options (${field.options.join(", ")}).`,
      });
    }
    if (!isOneOf(NAV_ICON_KEYS, icon)) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.selectOptionIconInvalid, {
        message: `[Feature ${featureName}] Entity select field "${path}" optionIcons["${optionValue}"] is "${String(icon)}" — expected a key of NAV_ICON_KEYS.`,
      });
    }
  }
}
