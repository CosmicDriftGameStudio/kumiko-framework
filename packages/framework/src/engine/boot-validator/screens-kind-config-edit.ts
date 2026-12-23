import { compareByCodepoint } from "../../utils/compare.ts";
import { isEncryptedAtRest } from "../config-helpers.ts";
import {
  isExtensionEditSection,
  normalizeEditField,
  sectionFieldSpecs,
} from "../screen-helpers.ts";
import type {
  ConfigEditScreenDefinition,
  EditExtensionSection,
  EditSectionSpec,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { CONFIG_EDIT_ACTION_RULES } from "./config-edit-action-rules.ts";
import { rejectFieldActions } from "./screens-field-actions.ts";
import {
  isWriteOnlyField,
  validateConfigEditSecretField,
  validateFormSelectOptions,
} from "./screens-forms-fields.ts";
import { validateFieldsXorGroups, validateWizardLayout } from "./screens-forms-layout.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import {
  assertExtensionSectionHasComponent,
  rejectEmptySections,
  rejectProjectionDetailOnlyCardsOptions,
  rejectProjectionDetailOnlySection,
  type ScreenValidationContext,
} from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

function validateConfigEditFields(
  site: ScreenSite<"configEdit">,
  screen: ConfigEditScreenDefinition,
  fieldNames: ReadonlySet<string>,
): void {
  if (fieldNames.size === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.configEditFieldsEmpty, {
      message: `${site.where} has empty fields map — ` + `declare at least one field.`,
    });
  }
  for (const [fname, fdef] of Object.entries(screen.fields)) {
    const fieldType: unknown = fdef.type;
    if (typeof fieldType !== "string" || fieldType.length === 0) {
      throw bootRuleError(SCREEN_KIND_RULES.configEditFieldTypeMissing, {
        message:
          `${site.where} field "${fname}" has no ` +
          `\`type\` set. Each field must declare a type (e.g. "text", "number", "select").`,
      });
    }
    validateFormSelectOptions(site, "configEdit", fname, fdef, fieldNames);
  }
}

function validateConfigEditFieldsSection(
  site: ScreenSite<"configEdit">,
  fieldNames: ReadonlySet<string>,
  section: Exclude<EditSectionSpec, EditExtensionSection>,
): void {
  rejectProjectionDetailOnlySection(site, section);
  validateFieldsXorGroups(site.where, section);
  for (const fieldSpec of sectionFieldSpecs(section)) {
    const normalized = normalizeEditField(fieldSpec);
    rejectFieldActions(site, "configEdit", normalized);
    if (!fieldNames.has(normalized.field)) {
      throw bootRuleError(SCREEN_KIND_RULES.configEditLayoutUnknownField, {
        message:
          `${site.where} layout references unknown ` +
          `field "${normalized.field}". Known fields: ${[...fieldNames]
            .sort(compareByCodepoint)
            .join(", ")}`,
      });
    }
  }
}

function validateConfigKeyMapping(
  ctx: ScreenValidationContext,
  site: ScreenSite<"configEdit">,
  screen: ConfigEditScreenDefinition,
  fname: string,
): void {
  const qualified = screen.configKeys[fname];
  if (qualified === undefined) {
    throw bootRuleError(SCREEN_KIND_RULES.configEditFieldWithoutConfigKey, {
      message:
        `${site.where} field "${fname}" has ` +
        `no entry in the configKeys map. Every declared field needs a mapping to a ` +
        `qualified config key (\`<feature>:config:<short>\`). Add one to configKeys.`,
    });
  }
  const configKeyDef = ctx.configKeyDefsByQn.get(qualified);
  if (configKeyDef === undefined) {
    throw bootRuleError(SCREEN_KIND_RULES.configEditConfigKeyUnknown, {
      message:
        `${site.where} field "${fname}" → ` +
        `Config key "${qualified}" is not declared in any feature registry. Typo? ` +
        `Expected format: "<feature>:config:<short>". Known keys: ${
          [...ctx.configKeyDefsByQn.keys()].sort(compareByCodepoint).join(", ") || "(none)"
        }`,
    });
  }
  if (isWriteOnlyField(screen.fields[fname]) && !isEncryptedAtRest(configKeyDef)) {
    throw bootRuleError(SCREEN_KIND_RULES.configEditWriteOnlyNotEncrypted, {
      message:
        `${site.where} field "${fname}" declares writeOnly ` +
        `but config key "${qualified}" is not encrypted at rest — writeOnly on a configEdit field ` +
        `only hides a stored secret (declare the key with encrypted: true or backing: "secrets").`,
    });
  }
}

function layoutFieldNames(screen: ConfigEditScreenDefinition): ReadonlySet<string> {
  const names = new Set<string>();
  for (const section of screen.layout.sections) {
    if (
      isExtensionEditSection(section) ||
      section.kind === "relatedList" ||
      section.kind === "stepList" ||
      section.kind === "chart" ||
      section.kind === "writeForm"
    ) {
      continue;
    }
    for (const spec of sectionFieldSpecs(section)) names.add(normalizeEditField(spec).field);
  }
  return names;
}

function validateConfigEditActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<"configEdit">,
  screen: ConfigEditScreenDefinition,
): void {
  const where = `${site.where} action`;
  const inLayout = layoutFieldNames(screen);
  const seen = new Set<string>();
  for (const action of screen.actions ?? []) {
    if (seen.has(action.id)) {
      throw bootRuleError(CONFIG_EDIT_ACTION_RULES.duplicateId, {
        message: `${where} id "${action.id}" is declared twice — ids must be unique.`,
      });
    }
    seen.add(action.id);
    if (!ctx.allWriteHandlerQns.has(action.handler)) {
      throw bootRuleError(CONFIG_EDIT_ACTION_RULES.unknownHandler, {
        message:
          `${where} "${action.id}" → handler "${action.handler}" is not a registered write handler ` +
          `(expected "<feature>:write:<handler>").`,
      });
    }
    if (!inLayout.has(action.afterField)) {
      throw bootRuleError(CONFIG_EDIT_ACTION_RULES.unknownAfterField, {
        message:
          `${where} "${action.id}" afterField "${action.afterField}" is not a field of the layout. ` +
          `Known fields: ${[...inLayout].sort(compareByCodepoint).join(", ")}`,
      });
    }
  }
}

// Validate configEdit layout and fields like actionForm, then verify that
// every qualified config key is registered and its scope matches the key.
export function validateConfigEditScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"configEdit">,
  screen: ConfigEditScreenDefinition,
): void {
  const featureName = ctx.feature.name;
  const fieldNames = new Set(Object.keys(screen.fields));
  validateConfigEditFields(site, screen, fieldNames);
  rejectEmptySections(site, screen.layout.sections.length);
  rejectProjectionDetailOnlyCardsOptions(site, screen.layout);
  for (const section of screen.layout.sections) {
    if (isExtensionEditSection(section)) {
      assertExtensionSectionHasComponent(site, section);
    } else {
      validateConfigEditFieldsSection(site, fieldNames, section);
    }
  }
  validateWizardLayout(ctx, site, screen.layout);
  for (const fname of Object.keys(screen.secretKeys ?? {})) {
    if (!fieldNames.has(fname)) {
      throw bootRuleError(SCREEN_KIND_RULES.configEditSecretKeyUnknownField, {
        message: `${site.where} secretKeys names unknown field "${fname}".`,
      });
    }
  }
  // Every field is either a secret or needs a configKeys entry naming a registered key.
  for (const fname of fieldNames) {
    const secretQn = screen.secretKeys?.[fname];
    if (secretQn !== undefined) {
      validateConfigEditSecretField(featureName, screen, fname, secretQn, ctx.featureMap);
    } else {
      validateConfigKeyMapping(ctx, site, screen, fname);
    }
  }
  validateConfigEditActions(ctx, site, screen);
}
