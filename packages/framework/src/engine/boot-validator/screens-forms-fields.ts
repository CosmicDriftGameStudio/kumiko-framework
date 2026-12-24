import {
  type FieldDefinition,
  type MultiSelectFieldDef,
  type OptionsQueryPayload,
  optionsQueryFieldRefs,
  type SelectFieldDef,
} from "@cosmicdrift/kumiko-types/fields";
import type { FeatureDefinition } from "../types/index.ts";
import type { ConfigEditScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertSelectOptionDescriptions } from "./entity-select.ts";
import { screenPlace } from "./place.ts";
import { assertRadioVariantIsRadio } from "./screens-forms-layout-rules.ts";
import { FORM_FIELD_RULES } from "./screens-forms-rules.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

// Every field entry must carry a `type` discriminator. An author typo
// (`title: { required: true }` without a type) would otherwise let
// RenderField silently fall through to the default renderer and submit an
// empty string. `allowEmpty` is only ever true for a secretMint's own mint
// step (the secret is server-generated) — actionForm and the confirm step
// always require at least one field.
export function validateFormFieldsMap(
  site: ScreenSite,
  fields: Readonly<Record<string, FieldDefinition>>,
  allowEmpty: boolean,
): Set<string> {
  const fieldNames = new Set(Object.keys(fields));
  if (fieldNames.size === 0 && !allowEmpty) {
    throw bootRuleError(FORM_FIELD_RULES.fieldsEmpty, {
      message: `${site.where} has empty fields map — declare at least one field.`,
    });
  }
  const { screenKind } = site;
  for (const [fname, fdef] of Object.entries(fields)) {
    // @cast-boundary schema-walk — feature-config inspection (Author may circumvent type-check)
    const ftype = (fdef as { type?: unknown }).type;
    if (typeof ftype !== "string" || ftype.length === 0) {
      throw bootRuleError(FORM_FIELD_RULES.fieldTypeMissing, {
        message:
          `${site.where} field "${fname}" has no ` +
          `\`type\` set. Each field must declare a type (e.g. "text", "number", "select").`,
      });
    }
    if (ftype === "money") {
      validateFormMoneyCurrency(`${site.where} money field "${fname}"`, fdef);
    }
    validateFormSelectOptions(site, screenKind, fname, fdef, fieldNames);
    rejectWriteOnlyFormField(site, screenKind, fname, fdef);
  }
  return fieldNames;
}

// Fail-closed currency-source gate, the runtime half of the
// narrowed `FormFieldDefinition` — an untyped JS consumer has no compiler to
// stop it. An inline form screen has no entity, so a money field there can't
// borrow `entity.defaultCurrency`: without a declared source the renderer
// seeds a bare `0` and the handler's zod schema rejects the submit. Entity
// money fields are exempt — create-app already refuses an entity that holds
// money without a `defaultCurrency`.
function validateFormMoneyCurrency(where: string, fdef: unknown): void {
  const validForms =
    `Declare \`currency: { kind: "literal", code: "EUR" }\` for a fixed currency, or ` +
    `\`currency: { kind: "tenant" }\` to take the tenant-settings bundle's per-tenant currency.`;
  // @cast-boundary schema-walk — feature-config inspection (Author may circumvent type-check)
  const currency = (fdef as { currency?: { kind?: unknown; code?: unknown } | null }).currency;
  if (currency === undefined) {
    throw bootRuleError(FORM_FIELD_RULES.moneyCurrencyMissing, {
      message:
        `${where} must declare where its currency comes from — this screen has no entity whose ` +
        `\`defaultCurrency\` it could inherit, so the form would seed a bare \`0\` that the ` +
        `handler's schema rejects. ${validForms}`,
    });
  }
  if (typeof currency !== "object" || currency === null) {
    throw bootRuleError(FORM_FIELD_RULES.moneyCurrencyNotObject, {
      message: `${where} has a non-object \`currency\`. ${validForms}`,
    });
  }
  const kind = currency.kind;
  if (kind === "literal") {
    const code = currency.code;
    if (typeof code !== "string" || code.trim() === "") {
      throw bootRuleError(FORM_FIELD_RULES.moneyCurrencyLiteralCode, {
        message:
          `${where} declares \`currency: { kind: "literal" }\` with an empty or non-string \`code\`. ` +
          `Pass the ISO code, e.g. { kind: "literal", code: "EUR" }.`,
      });
    }
  } else if (kind !== "tenant") {
    throw bootRuleError(FORM_FIELD_RULES.moneyCurrencyUnknownKind, {
      message: `${where} declares an unknown currency kind ${JSON.stringify(kind)}. ${validForms}`,
    });
  }
}

// Static options XOR optionsQuery on inline-form select fields, and `{ field }`
// payload refs must name another field of the same form (the payload also feeds
// optionsAvailabilityQuery). The QN existence check
// lives in query-refs.ts with the other query refs.
const CONDITIONAL_OPTIONS_ENTITY_ONLY =
  "conditionalOptions is only supported on entity select fields (enforced by the entity write path)";

function validateOptionsQueryFieldRefs(
  where: string,
  fieldName: string,
  payload: OptionsQueryPayload | undefined,
  siblingFieldNames: ReadonlySet<string>,
): void {
  for (const ref of optionsQueryFieldRefs(payload)) {
    if (ref === fieldName) {
      throw bootRuleError(FORM_FIELD_RULES.optionsQueryPayloadSelfReference, {
        message: `${where} optionsQueryPayload references itself ({ field: "${ref}" }). Reference a different field of the form.`,
      });
    }
    if (!siblingFieldNames.has(ref)) {
      throw bootRuleError(FORM_FIELD_RULES.optionsQueryPayloadUnknownField, {
        message: `${where} optionsQueryPayload references unknown field "${ref}" — it must be another field of the same form`,
      });
    }
  }
}

function validateFormOptionsQuery(
  where: string,
  fieldName: string,
  fdef: SelectFieldDef | MultiSelectFieldDef,
  siblingFieldNames: ReadonlySet<string>,
): void {
  if (fdef.optionsQuery === undefined) return;
  if (fdef.optionsQuery.length === 0) {
    throw bootRuleError(FORM_FIELD_RULES.selectOptionsQueryEmpty, {
      message: `${where} has an empty optionsQuery. Set it to a query name or remove it.`,
    });
  }
  if (fdef.options.length > 0) {
    throw bootRuleError(FORM_FIELD_RULES.selectOptionsAndQuery, {
      message: `${where} declares both options and optionsQuery — pick one`,
    });
  }
  if (fdef.optionsAvailabilityQuery !== undefined) {
    throw bootRuleError(FORM_FIELD_RULES.selectQueryAndAvailability, {
      message: `${where} declares both optionsQuery and optionsAvailabilityQuery — availability only applies to static options`,
    });
  }
  validateOptionsQueryFieldRefs(where, fieldName, fdef.optionsQueryPayload, siblingFieldNames);
}

export function validateFormSelectOptions(
  site: ScreenSite,
  context: string,
  fieldName: string,
  fdef: FieldDefinition,
  siblingFieldNames: ReadonlySet<string>,
): void {
  const { featureName, screenId } = site;
  const where = `${screenPlace(
    featureName,
    screenId,
  )} (${context}) ${fdef.type} field "${fieldName}"`;
  if (fdef.type === "select") {
    validateSelectOptions(where, fieldName, fdef, siblingFieldNames);
  } else if (fdef.type === "multiSelect") {
    validateMultiSelectOptions(where, fieldName, fdef, siblingFieldNames);
  }
}

function validateSelectOptions(
  where: string,
  fieldName: string,
  fdef: SelectFieldDef,
  siblingFieldNames: ReadonlySet<string>,
): void {
  assertRadioVariantIsRadio(fdef, where);
  assertSelectOptionDescriptions(fdef, where);
  if (fdef.conditionalOptions !== undefined) {
    throw bootRuleError(FORM_FIELD_RULES.selectConditionalOptions, {
      message: `${where} declares conditionalOptions — ${CONDITIONAL_OPTIONS_ENTITY_ONLY}. Remove conditionalOptions from this field.`,
    });
  }
  if (fdef.optionsQuery !== undefined) {
    validateFormOptionsQuery(where, fieldName, fdef, siblingFieldNames);
  } else if (fdef.optionsAvailabilityQuery !== undefined) {
    assertAvailabilityQueryNotEmpty(where, fdef.optionsAvailabilityQuery);
    validateOptionsQueryFieldRefs(where, fieldName, fdef.optionsQueryPayload, siblingFieldNames);
  } else if (fdef.optionsQueryPayload !== undefined) {
    rejectPayloadWithoutQuery(where);
  }
}

function validateMultiSelectOptions(
  where: string,
  fieldName: string,
  fdef: MultiSelectFieldDef,
  siblingFieldNames: ReadonlySet<string>,
): void {
  if (fdef.display === "grouped" && fdef.optionsQuery === undefined) {
    throw bootRuleError(FORM_FIELD_RULES.groupedWithoutOptionsQuery, {
      message: `${where} sets display "grouped" without optionsQuery — only query rows can name their group. Set optionsQuery or use another display.`,
    });
  }
  if (fdef.optionsQuery !== undefined) {
    validateFormOptionsQuery(where, fieldName, fdef, siblingFieldNames);
  } else if (fdef.optionsQueryPayload !== undefined) {
    rejectPayloadWithoutQuery(where);
  } else if (fdef.optionsAvailabilityQuery !== undefined) {
    assertAvailabilityQueryNotEmpty(where, fdef.optionsAvailabilityQuery);
  }
}

function assertAvailabilityQueryNotEmpty(where: string, query: string): void {
  if (query.length === 0) {
    throw bootRuleError(FORM_FIELD_RULES.optionsAvailabilityQueryEmpty, {
      message: `${where} has an empty optionsAvailabilityQuery. Set it to a query name or remove it.`,
    });
  }
}

function rejectPayloadWithoutQuery(where: string): never {
  throw bootRuleError(FORM_FIELD_RULES.optionsQueryPayloadWithoutQuery, {
    message: `${where} has optionsQueryPayload without optionsQuery. Set optionsQuery or remove optionsQueryPayload.`,
  });
}

export function isWriteOnlyField(fdef: FieldDefinition | undefined): boolean {
  return (fdef as { writeOnly?: unknown } | undefined)?.writeOnly === true; // @cast-boundary schema-walk
}

export function validateConfigEditSecretField(
  featureName: string,
  screen: ConfigEditScreenDefinition,
  fieldName: string,
  secretQn: string,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const where = `${screenPlace(featureName, screen.id)} (configEdit) field "${fieldName}"`;
  if (screen.configKeys[fieldName] !== undefined) {
    throw bootRuleError(FORM_FIELD_RULES.configSecretAlsoConfigKey, {
      message: `${where} is mapped in both configKeys and secretKeys — keep one.`,
    });
  }
  // A secret keeps its value out of the client like an encrypted config key does. The secrets
  // store only exists per tenant and, for scope "system", platform-wide under the system tenant.
  if (screen.scope === "user") {
    throw bootRuleError(FORM_FIELD_RULES.configSecretScope, {
      message: `${where} maps secret "${secretQn}" on a user-scope screen — secrets exist per tenant or platform-wide (scope "system"), not per user.`,
    });
  }
  const fdef = screen.fields[fieldName];
  if (fdef?.type !== "text" || !isWriteOnlyField(fdef)) {
    throw bootRuleError(FORM_FIELD_RULES.configSecretFieldType, {
      message: `${where} maps secret "${secretQn}" but is no writeOnly text field — a stored secret never goes back to the client.`,
    });
  }
  const declared = [...featureMap.values()].some((feature) =>
    Object.values(feature.secretKeys ?? {}).some((def) => def.qualifiedName === secretQn),
  );
  if (!declared) {
    throw bootRuleError(FORM_FIELD_RULES.configSecretUndeclared, {
      message: `${where} → secret "${secretQn}" is not declared via r.secret() in any feature.`,
    });
  }
}

// Inline forms have no stored value to hide or keep: writeOnly there would
// render a "set / keep" affordance with nothing behind it.
export function rejectWriteOnlyFormField(
  site: ScreenSite,
  context: string,
  fieldName: string,
  fdef: FieldDefinition,
): void {
  const { featureName, screenId } = site;
  if (isWriteOnlyField(fdef)) {
    throw bootRuleError(FORM_FIELD_RULES.writeOnlyField, {
      message:
        `${screenPlace(
          featureName,
          screenId,
        )} (${context}) field "${fieldName}" declares writeOnly — ` +
        `writeOnly only applies to entity fields (nothing to hide on a form that stores no value). ` +
        `Use format: "password" for a masked input.`,
    });
  }
}
