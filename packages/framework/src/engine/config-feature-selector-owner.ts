// The tenant screens of a selector owner: the provider form with its gated plugins, wrapped in
// a dashboard when the selector brings extra panels.

import type { ExtensionSelectorPanel } from "@cosmicdrift/kumiko-types/config";
import { rolesToAccess, unionAccessRules } from "./config-access-rules.ts";
import { sortByMaskOrder } from "./config-feature-keys.ts";
import { ProviderFormBuilder, providerOptionTranslations } from "./config-feature-provider-form.ts";
import {
  buildScreen,
  type ConfigScreenSpec,
  type HubContext,
  qualifiedFieldId,
} from "./config-feature-screen.ts";
import { buildSecretsEditScreen } from "./config-feature-secrets.ts";
import type { GatedPlugin } from "./config-feature-selector-gating.ts";
import { EXTENSION_SELECTOR_HINT_KEY } from "./extension-selector-plugins.ts";
import type { TranslationEntry } from "./types/config.ts";
import type { AccessRule } from "./types/handlers.ts";
import type {
  ConfigEditScreenDefinition,
  DashboardPanelDefinition,
  DashboardScreenDefinition,
} from "./types/screen.ts";

const PROVIDER_PANEL_TITLE_ENTRY: TranslationEntry = {
  en: "Provider",
  de: "Anbieter",
  es: "Proveedor",
};
const PROVIDER_SECTION_TITLE_KEY = "config.settings.provider";

export type SelectorOwner = {
  readonly ownerGroup: string;
  readonly ownerKeys: ConfigScreenSpec["keys"];
  readonly ownerAccess: AccessRule;
  readonly plugins: readonly GatedPlugin[];
  readonly ownerPanels: readonly ExtensionSelectorPanel[];
};

export function buildSelectorOwnerScreens(
  owner: SelectorOwner,
  hub: HubContext,
  secretsAccess: AccessRule | undefined,
) {
  const { ownerGroup, ownerPanels } = owner;
  const hasPanels = ownerPanels.length > 0;
  const selectionScreenId = hasPanels ? `${ownerGroup}-tenant-selection` : `${ownerGroup}-tenant`;
  const draft = startProviderForm(owner, selectionScreenId, hub);

  for (const plugin of owner.plugins) addPlugin(draft, plugin, { hub, secretsAccess });

  const { form, translations } = draft;
  const access = unionAccessRules(draft.accessRules);
  const providerForm = form.build(access);
  if (!hasPanels) return { screens: [providerForm], access, translations };
  const selectionScreen: ConfigEditScreenDefinition = { ...providerForm, dormant: true };
  const dashboard: DashboardScreenDefinition = {
    id: `${ownerGroup}-tenant`,
    type: "dashboard",
    showUpdatedAt: false,
    panels: assertUniquePanelIds(ownerGroup, [
      { kind: "screen", id: "selection", screen: selectionScreenId, chromeless: true },
      ...ownerPanels,
    ]),
    access,
  };
  return { screens: [dashboard, selectionScreen], access, translations };
}

function startProviderForm(owner: SelectorOwner, selectionScreenId: string, hub: HubContext) {
  const hasPanels = owner.ownerPanels.length > 0;
  const base = buildScreen(
    {
      shortId: selectionScreenId,
      scope: "tenant",
      feature: owner.ownerGroup,
      keys: owner.ownerKeys,
      access: owner.ownerAccess,
    },
    hub,
    {
      description: EXTENSION_SELECTOR_HINT_KEY,
      ...(hasPanels && { sectionTitle: PROVIDER_SECTION_TITLE_KEY }),
    },
  );
  const form = new ProviderFormBuilder(selectionScreenId, base);
  const translations: Record<string, TranslationEntry> = {};
  if (hasPanels) translations[`screen:${selectionScreenId}.title`] = PROVIDER_PANEL_TITLE_ENTRY;
  Object.assign(translations, providerOptionTranslations(form.base, hub));
  const accessRules: (AccessRule | undefined)[] = [owner.ownerAccess];
  return { form, accessRules, translations };
}

function addPlugin(
  draft: ReturnType<typeof startProviderForm>,
  plugin: GatedPlugin,
  { hub, secretsAccess }: { hub: HubContext; secretsAccess: AccessRule | undefined },
): void {
  const { form, accessRules, translations } = draft;
  const providerFieldId = form.fieldIdOfConfigKey(plugin.selectorQn);
  const visible = { field: providerFieldId, eq: plugin.pluginId };
  let pluginSection: ReturnType<ProviderFormBuilder["addConfigFields"]>;
  if (plugin.scopedKeys.length > 0) {
    const pluginAccess = rolesToAccess(plugin.scopedKeys.flatMap((v) => v.roles));
    const pluginScreen = buildScreen(
      {
        shortId: `${plugin.feature}-tenant`,
        scope: "tenant",
        feature: plugin.feature,
        keys: sortByMaskOrder(plugin.scopedKeys.map((v) => v.key)),
        access: pluginAccess,
      },
      hub,
      { description: null, fieldIdOf: qualifiedFieldId },
    );
    pluginSection = form.addConfigFields(pluginScreen, visible);
    accessRules.push(pluginAccess);
  }
  if (plugin.secrets.length > 0) {
    const generated = buildSecretsEditScreen(
      {
        screenId: `${plugin.feature}-tenant-secrets`,
        secrets: plugin.secrets,
        access: secretsAccess,
      },
      hub.declaredTranslationKeys,
    );
    form.addSecretFields({
      screen: generated.screen,
      feature: plugin.feature,
      visible,
      pluginSection,
    });
    Object.assign(translations, generated.translations);
    accessRules.push(secretsAccess);
  }
}

function assertUniquePanelIds(
  ownerGroup: string,
  panels: DashboardPanelDefinition[],
): DashboardPanelDefinition[] {
  const seen = new Set<string>();
  for (const panel of panels) {
    if (seen.has(panel.id)) {
      throw new Error(
        `Settings dashboard "${ownerGroup}-tenant" has duplicate panel id "${panel.id}" — an ` +
          `extensionSelector panel id collides with another panel of the same dashboard.`,
      );
    }
    seen.add(panel.id);
  }
  return panels;
}
