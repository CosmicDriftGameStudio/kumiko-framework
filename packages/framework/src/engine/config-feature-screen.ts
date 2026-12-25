// Builds one generated configEdit screen (fields, sections, preview) and the registry
// lookups it reads, built once per registry.

import { collectDeclaredTranslations } from "../i18n/declared-i18n.ts";
import type { ConfigScope } from "./constants.ts";
import { deriveField, type MaskedKey } from "./derive-config-field.ts";
import {
  isSelectableInSettings,
  settingsSelectablePluginIds,
} from "./extension-selector-plugins.ts";
import { toKebab } from "./qualified-name.ts";
import type { TranslationEntry } from "./types/config.ts";
import type { Registry } from "./types/feature.ts";
import type { FieldDefinition } from "./types/fields.ts";
import type { AccessRule } from "./types/handlers.ts";
import type {
  ConfigEditPreview,
  ConfigEditPreviewLine,
  ConfigEditScreenDefinition,
  EditFieldSpec,
  EditFieldsSection,
} from "./types/screen.ts";

export type ConfigScreenSpec = {
  readonly shortId: string;
  readonly scope: ConfigScope;
  readonly feature: string;
  readonly keys: readonly MaskedKey[];
  readonly access: AccessRule;
};

// description: undefined → the audience sentence, null → none (screen embedded in a dashboard panel).
type ScreenOptions = {
  readonly description?: string | null;
  readonly sectionTitle?: string;
  readonly fieldIdOf?: (k: MaskedKey) => string;
};

type FieldIdOf = (k: MaskedKey) => string;

export type HubContext = {
  readonly featureName: string;
  readonly declaredTranslationKeys: ReadonlySet<string>;
  readonly selectorOptions: ReadonlyMap<string, readonly string[]>;
  readonly selectorOptionFeatures: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly translationsByKey: ReadonlyMap<string, TranslationEntry>;
};

export function buildHubContext(registry: Registry, featureName: string): HubContext {
  const translationsByKey = collectDeclaredTranslations(registry);
  return {
    featureName,
    declaredTranslationKeys: new Set(translationsByKey.keys()),
    selectorOptions: collectSelectorOptions(registry),
    selectorOptionFeatures: collectSelectorOptionFeatures(registry),
    translationsByKey,
  };
}

// A selector whose plugins are all hidden from settings still renders as a select
// (with no option), never as a free text field.
function collectSelectorOptions(registry: Registry): Map<string, readonly string[]> {
  const options = new Map<string, readonly string[]>();
  for (const [extensionName, selectorKey] of registry.getAllExtensionSelectors()) {
    if (registry.getExtensionUsages(extensionName).length === 0) continue;
    options.set(selectorKey, settingsSelectablePluginIds(registry, extensionName));
  }
  return options;
}

// selector key → plugin id → plugin feature, for every selectable plugin, also those
// without settings of their own (no panel, but still an option with a name).
function collectSelectorOptionFeatures(
  registry: Registry,
): Map<string, ReadonlyMap<string, string>> {
  const byKey = new Map<string, ReadonlyMap<string, string>>();
  for (const [extensionName, selectorKey] of registry.getAllExtensionSelectors()) {
    const featureByPluginId = new Map<string, string>();
    for (const usage of registry.getExtensionUsages(extensionName).filter(isSelectableInSettings)) {
      if (usage.featureName === undefined || featureByPluginId.has(usage.entityName)) continue;
      featureByPluginId.set(usage.entityName, toKebab(usage.featureName));
    }
    byKey.set(selectorKey, featureByPluginId);
  }
  return byKey;
}

// A plugin key keeps its feature in the field id: the provider form holds the keys of
// several features side by side.
export function qualifiedFieldId(k: MaskedKey): string {
  return `${k.ownerFeature}-${k.shortKey}`;
}

export function buildScreen(
  spec: ConfigScreenSpec,
  hub: HubContext,
  options: ScreenOptions = {},
): ConfigEditScreenDefinition {
  const { shortId, scope, access } = spec;
  const fieldId = options.fieldIdOf ?? defaultFieldId(hub);
  const described = describeFields(spec, fieldId, hub);
  const { header, screenDescription } = settingsHeader(spec, hub, options);
  const sections = buildSections(spec, fieldId, header);
  return {
    id: shortId,
    type: "configEdit",
    scope,
    ...described,
    ...screenWideMaskOptions(spec, fieldId),
    ...(screenDescription !== undefined && { description: screenDescription }),
    layout: { sections, width: "full", variant: "settings-list" },
    access,
  };
}

// The plain shortKey while the key stays in its own feature's group. A cross-feature `group`
// needs the owner prefix, so two features sharing a group can't clobber the same shortKey.
// A selector's option labels hang on its field id in one global key space
// (`config:entity:__config-edit__:field:<id>:option:<value>`), so two owners
// whose selector is both named `provider` need distinct ids.
function defaultFieldId(hub: HubContext): FieldIdOf {
  return (k) =>
    k.feature === k.ownerFeature && !hub.selectorOptions.has(k.qn)
      ? k.shortKey
      : qualifiedFieldId(k);
}

function describeFields(spec: ConfigScreenSpec, fieldId: FieldIdOf, hub: HubContext) {
  const { scope, feature, keys } = spec;
  const configKeys: Record<string, string> = {};
  const fields: Record<string, FieldDefinition> = {};
  const fieldLabels: Record<string, string> = {};
  const fieldDescriptions: Record<string, string> = {};
  const requiredFields: string[] = [];
  const seenFieldIds = new Map<string, string>();
  for (const k of keys) {
    const id = fieldId(k);
    const prevQn = seenFieldIds.get(id);
    if (prevQn !== undefined) {
      throw new Error(
        `[Settings-Hub] group "${feature}" scope "${scope}": config keys "${prevQn}" and "${k.qn}" both resolve to field id "${id}" — rename one key or its group.`,
      );
    }
    seenFieldIds.set(id, k.qn);
    configKeys[id] = k.qn;
    fields[id] = deriveField(k, hub.selectorOptions.get(k.qn), keys, fieldId);
    // mask is the visibility gate, so collectMaskedKeys guarantees it here.
    if (k.def.mask) fieldLabels[id] = k.def.mask.title;
    if (k.def.mask?.description !== undefined) fieldDescriptions[id] = k.def.mask.description;
    if (k.def.required === true) requiredFields.push(id);
  }
  return {
    configKeys,
    fields,
    fieldLabels,
    ...(Object.keys(fieldDescriptions).length > 0 && { fieldDescriptions }),
    ...(requiredFields.length > 0 && { requiredFields }),
  };
}

// Keys without a mask section share the base section; each named mask section follows it.
function buildSections(
  { keys }: ConfigScreenSpec,
  fieldId: FieldIdOf,
  header: Pick<EditFieldsSection, "title" | "description">,
): EditFieldsSection[] {
  const specOf = (k: MaskedKey): EditFieldSpec =>
    k.def.mask?.readOnly === true ? { field: fieldId(k), readOnly: true } : fieldId(k);
  const plainKeys = keys.filter((k) => k.def.mask?.section === undefined);
  const sectionTitles = [
    ...new Set(
      keys.flatMap((k) => (k.def.mask?.section === undefined ? [] : [k.def.mask.section])),
    ),
  ];
  const titledSections: EditFieldsSection[] = sectionTitles.map((title) => ({
    title,
    fields: keys.filter((k) => k.def.mask?.section === title).map(specOf),
  }));
  if (plainKeys.length > 0)
    return [{ ...header, fields: plainKeys.map(specOf) }, ...titledSections];
  // Every key sectioned: the base section is gone, its description moves to the first generated one.
  const { description } = header;
  return titledSections.map((section, index) =>
    index === 0 && description !== undefined ? { ...section, description } : section,
  );
}

function settingsHeader(
  { feature, scope }: ConfigScreenSpec,
  hub: HubContext,
  options: ScreenOptions,
) {
  // translate() echoes an undeclared key, so an ungated description would render raw.
  const descriptionKey = `${feature}.settings.description`;
  const featureDescription = hub.declaredTranslationKeys.has(descriptionKey)
    ? descriptionKey
    : undefined;
  const audienceDescription =
    options.description === null
      ? undefined
      : (options.description ?? `config.settings.audience.${scope}`);
  // The section's header column holds one sentence: the feature's own, else the
  // audience one. When both exist the audience sentence stays on the screen.
  const sectionDescription = featureDescription ?? audienceDescription;
  const screenDescription = featureDescription !== undefined ? audienceDescription : undefined;
  // A feature whose page title equals its `<feature>.settings` label would have
  // the section heading dropped as a duplicate; `.settings.section` lets it
  // declare a distinct heading.
  const sectionKey = `${feature}.settings.section`;
  const header = {
    title:
      options.sectionTitle ??
      (hub.declaredTranslationKeys.has(sectionKey) ? sectionKey : `${feature}.settings`),
    ...(sectionDescription !== undefined && { description: sectionDescription }),
  };
  return { header, screenDescription };
}

// Mask options that belong to the whole screen: one key carrying them is enough.
function screenWideMaskOptions(
  spec: ConfigScreenSpec,
  fieldId: FieldIdOf,
): Pick<ConfigEditScreenDefinition, "compact" | "preview" | "actions"> {
  const { keys } = spec;
  const actions = keys.flatMap((k) => k.def.mask?.actions ?? []);
  const preview = keys.find((k) => k.def.mask?.preview !== undefined)?.def.mask?.preview;
  return {
    ...(keys.some((k) => k.def.mask?.compact === true) && { compact: true as const }),
    ...(preview !== undefined && { preview: resolvePreviewFields(preview, spec, fieldId) }),
    ...(actions.length > 0 && {
      actions: actions.map((action) => ({
        ...action,
        afterField: fieldIdByKeyName(spec, fieldId, action.afterField, `action "${action.id}"`),
      })),
    }),
  };
}

// Mask options name fields by the declared key name (like optionsQuery field refs); the screen's field id differs for a qualified (foreign group / selector) key.
function fieldIdByKeyName(
  { keys, feature, shortId }: ConfigScreenSpec,
  fieldId: FieldIdOf,
  name: string,
  usedBy: string,
): string {
  const key = keys.find((k) => k.shortKey === toKebab(name));
  if (key === undefined) {
    throw new Error(
      `[Settings-Hub] screen "${feature}:${shortId}": ${usedBy} names field "${name}", which is not a key of this screen (known: ${keys.map((k) => k.shortKey).join(", ")}).`,
    );
  }
  return fieldId(key);
}

function resolvePreviewFields(
  preview: ConfigEditPreview,
  spec: ConfigScreenSpec,
  fieldId: FieldIdOf,
): ConfigEditPreview {
  const resolveLines = (lines: readonly ConfigEditPreviewLine[]): ConfigEditPreviewLine[] =>
    lines.map((line) => ({
      ...line,
      fields: line.fields.map((name) => fieldIdByKeyName(spec, fieldId, name, "preview")),
    }));
  return {
    ...preview,
    head: resolveLines(preview.head),
    ...(preview.foot !== undefined && { foot: resolveLines(preview.foot) }),
  };
}
