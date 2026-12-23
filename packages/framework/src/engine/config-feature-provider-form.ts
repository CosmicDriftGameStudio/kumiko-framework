// One form for an extension selector and the settings of every provider it offers: a single
// save writes all of it, so switching sections can't drop typed input. Each plugin's fields
// are shown only while its provider is picked in the form; hidden fields are not saved.

import { CONFIG_EDIT_ENTITY, fieldLabelKey } from "../i18n/required-surface-keys.ts";
import type { HubContext } from "./config-feature-screen.ts";
import { createTextField } from "./factories.ts";
import {
  type FieldsOrGroupsSection,
  isFieldsEditSection,
  sectionFieldSpecs,
} from "./screen-helpers.ts";
import type { TranslationEntry } from "./types/config.ts";
import type { FieldCondition, FieldDefinition } from "./types/fields.ts";
import type { AccessRule } from "./types/handlers.ts";
import type {
  ConfigEditScreenDefinition,
  EditFieldSpec,
  EditFieldsSection,
  SecretsEditScreenDefinition,
} from "./types/screen.ts";

// The empty option of a provider select means "no own provider, the platform handles it". A selector
// names it through `<field label key>.platformDefault`, else this generic text applies.
const PLATFORM_DEFAULT_LABEL_SUFFIX = ".platformDefault";
const PLATFORM_DEFAULT_FALLBACK_KEY = "config.settings.provider.platformDefault";
const SECRETS_SECTION_DESCRIPTION_KEY = "config.secrets.description";

type PluginSecrets = {
  readonly screen: SecretsEditScreenDefinition;
  readonly feature: string;
  readonly visible: FieldCondition;
  readonly pluginSection: EditFieldsSection | undefined;
};

export class ProviderFormBuilder {
  private readonly configKeys: Record<string, string>;
  private readonly secretKeys: Record<string, string> = {};
  private readonly fields: Record<string, FieldDefinition>;
  private readonly fieldLabels: Record<string, string>;
  private readonly fieldDescriptions: Record<string, string>;
  private readonly requiredFields: string[];
  private readonly sections: EditFieldsSection[];

  constructor(
    private readonly screenId: string,
    readonly base: ConfigEditScreenDefinition,
  ) {
    this.configKeys = { ...base.configKeys };
    this.fields = { ...base.fields };
    this.fieldLabels = { ...base.fieldLabels };
    this.fieldDescriptions = { ...base.fieldDescriptions };
    this.requiredFields = [...(base.requiredFields ?? [])];
    this.sections = base.layout.sections.filter(isFieldsEditSection);
  }

  fieldIdOfConfigKey(qn: string): string {
    const entry = Object.entries(this.base.configKeys).find(([, keyQn]) => keyQn === qn);
    if (entry === undefined) {
      throw new Error(`[Settings-Hub] selector key "${qn}" is not on "${this.screenId}".`);
    }
    return entry[0];
  }

  addConfigFields(
    pluginScreen: ConfigEditScreenDefinition,
    visible: FieldCondition,
  ): EditFieldsSection | undefined {
    for (const [id, qn] of Object.entries(pluginScreen.configKeys)) {
      this.claim(id, qn);
      this.configKeys[id] = qn;
      const field = pluginScreen.fields[id];
      if (field !== undefined) this.fields[id] = field;
    }
    Object.assign(this.fieldLabels, pluginScreen.fieldLabels);
    Object.assign(this.fieldDescriptions, pluginScreen.fieldDescriptions);
    this.requiredFields.push(...(pluginScreen.requiredFields ?? []));
    const section = pluginScreen.layout.sections.find(isFieldsEditSection);
    if (section === undefined) return undefined;
    const widened: typeof section & FieldsOrGroupsSection = section;
    const { groups: _groups, fields: _fields, ...sectionBase } = widened;
    const gated: EditFieldsSection = {
      ...sectionBase,
      fields: gateFields(sectionFieldSpecs(section), visible),
    };
    this.sections.push(gated);
    return gated;
  }

  // A plugin's sign-in data gets its own section when the plugin names one, else it
  // continues the plugin's settings section.
  addSecretFields({ screen: secretsScreen, feature, visible, pluginSection }: PluginSecrets): void {
    for (const [id, qn] of Object.entries(secretsScreen.secretKeys)) {
      this.claim(id, qn);
      this.secretKeys[id] = qn;
      this.fields[id] = createTextField({
        personal: false,
        reason: "system_metadata",
        writeOnly: true,
      });
    }
    Object.assign(this.fieldLabels, secretsScreen.fieldLabels);
    Object.assign(this.fieldDescriptions, secretsScreen.fieldHints);
    this.requiredFields.push(...(secretsScreen.requiredFields ?? []));
    const secretsTitleKey = `${feature}.settings.secrets`;
    for (const section of secretsScreen.sections) {
      const fields = gateFields(section.fields, visible);
      if (section.title === secretsTitleKey || pluginSection === undefined) {
        this.sections.push({
          title: section.title ?? `${feature}.settings`,
          description: SECRETS_SECTION_DESCRIPTION_KEY,
          fields,
        });
        continue;
      }
      const index = this.sections.indexOf(pluginSection);
      this.sections[index] = {
        ...pluginSection,
        fields: [...sectionFieldSpecs(pluginSection), ...fields],
      };
    }
  }

  build(access: AccessRule): ConfigEditScreenDefinition {
    const {
      fieldDescriptions: _baseDescriptions,
      requiredFields: _baseRequired,
      ...base
    } = this.base;
    return {
      ...base,
      configKeys: this.configKeys,
      ...(Object.keys(this.secretKeys).length > 0 && { secretKeys: this.secretKeys }),
      fields: this.fields,
      fieldLabels: this.fieldLabels,
      ...(Object.keys(this.fieldDescriptions).length > 0 && {
        fieldDescriptions: this.fieldDescriptions,
      }),
      ...(this.requiredFields.length > 0 && { requiredFields: this.requiredFields }),
      layout: { ...base.layout, sections: this.sections },
      access,
    };
  }

  private claim(id: string, qn: string): void {
    const previous = this.configKeys[id] ?? this.secretKeys[id];
    if (previous !== undefined) {
      throw new Error(
        `[Settings-Hub] "${previous}" and "${qn}" both resolve to field id "${id}" on "${this.screenId}" — rename one key.`,
      );
    }
  }
}

function gateFields(fields: readonly EditFieldSpec[], visible: FieldCondition): EditFieldSpec[] {
  return fields.map((spec) =>
    typeof spec === "string" ? { field: spec, visible } : { ...spec, visible },
  );
}

// Option labels of the provider select: each plugin feature's `<feature>.settings`
// copy, under the option-label key the configEdit renderer already derives.
export function providerOptionTranslations(
  selectionScreen: ConfigEditScreenDefinition,
  hub: HubContext,
): Record<string, TranslationEntry> {
  const out: Record<string, TranslationEntry> = {};
  for (const [fieldId, qn] of Object.entries(selectionScreen.configKeys)) {
    const featureByPluginId = hub.selectorOptionFeatures.get(qn);
    if (featureByPluginId === undefined) continue;
    const optionKey = `${fieldLabelKey(hub.featureName, CONFIG_EDIT_ENTITY, fieldId)}:option:`;
    const labelKey = selectionScreen.fieldLabels?.[fieldId];
    const ownKey = `${labelKey}${PLATFORM_DEFAULT_LABEL_SUFFIX}`;
    const platformDefault =
      (labelKey ? hub.translationsByKey.get(ownKey) : undefined) ??
      hub.translationsByKey.get(PLATFORM_DEFAULT_FALLBACK_KEY);
    if (platformDefault !== undefined) out[optionKey] = platformDefault;
    for (const [pluginId, feature] of featureByPluginId) {
      const label = hub.translationsByKey.get(`${feature}.settings`);
      if (label !== undefined) out[`${optionKey}${pluginId}`] = label;
    }
  }
  return out;
}
