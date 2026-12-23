// Everything generated for one audience scope: the audience parent nav, one configEdit screen
// and child nav per feature, and (tenant scope with secrets enabled) the secrets screen.

import { rolesToAccess, unionAccessRules } from "./config-access-rules.ts";
import {
  audienceNavShortId,
  featuresPresent,
  minMaskOrder,
  SCOPE_ORDER,
  type ScopedKey,
  scopedKeysAt,
  sortByMaskOrder,
} from "./config-feature-keys.ts";
import { buildScreen, type ConfigScreenSpec, type HubContext } from "./config-feature-screen.ts";
import { buildSecretsScreen, type DeclaredSecret } from "./config-feature-secrets.ts";
import { planSelectorGating } from "./config-feature-selector-gating.ts";
import { buildSelectorOwnerScreens } from "./config-feature-selector-owner.ts";
import type { ConfigScope } from "./constants.ts";
import type { MaskedKey } from "./derive-config-field.ts";
import type { TranslationEntry } from "./types/config.ts";
import type { Registry } from "./types/feature.ts";
import type { AccessRule } from "./types/handlers.ts";
import type { NavDefinition, NavIconKey } from "./types/nav.ts";
import type { ScreenDefinition } from "./types/screen.ts";

const SCOPE_ICON: Record<ConfigScope, NavIconKey> = {
  system: "shield",
  tenant: "building",
  user: "user",
};

export type SettingsSources = {
  readonly registry: Registry;
  readonly masked: readonly MaskedKey[];
  readonly declaredSecrets: readonly DeclaredSecret[];
  readonly secretsEnabled: boolean;
  readonly secretsAccess: AccessRule | undefined;
  readonly hub: HubContext;
};

type ScopeResult = {
  readonly screens: ScreenDefinition[];
  readonly navs: NavDefinition[];
  readonly translations: Record<string, TranslationEntry>;
};

// Null when nothing is visible at this scope.
export function buildScopeResult(scope: ConfigScope, sources: SettingsSources): ScopeResult | null {
  const { registry, declaredSecrets, secretsEnabled, secretsAccess, hub } = sources;
  const visible = scopedKeysAt(sources.masked, scope);
  // Secrets attach to the tenant-audience nav regardless of whether any
  // config key is visible there — they alone must be enough to open it.
  const includeSecrets = secretsEnabled && scope === "tenant";
  if (visible.length === 0 && !includeSecrets) return null;

  const configAccess = rolesToAccess(visible.flatMap((v) => v.roles));
  // Only tenant screens fold plugins into their selector.
  const gating = planSelectorGating({
    registry,
    visible: scope === "tenant" ? visible : [],
    declaredSecrets,
    secretsEnabled,
  });
  // Grouping node without a screen.
  const audienceNav: NavDefinition = {
    id: audienceNavShortId(scope),
    label: `config.settings.${scope}`,
    icon: SCOPE_ICON[scope],
    order: SCOPE_ORDER[scope],
    access: includeSecrets ? unionAccessRules([configAccess, secretsAccess]) : configAccess,
  };
  const out: ScopeResult = { screens: [], navs: [audienceNav], translations: {} };

  // One screen + child-nav per feature; a tenant-scope selector owner folds its gated
  // plugins into its own screen (a dashboard when it carries extra panels).
  const ungated = visible.filter((v) => !gating.pluginFeatures.has(v.key.ownerFeature));
  for (const spec of featureSpecs(scope, ungated)) {
    const { feature, keys: ownerKeys, access: ownerAccess } = spec;
    const plugins = gating.pluginsByOwnerGroup.get(feature);
    const ownerPanels = gating.ownerPanelsByGroup.get(feature) ?? [];
    const built =
      plugins === undefined
        ? { screens: [buildScreen(spec, hub)], access: ownerAccess, translations: {} }
        : buildSelectorOwnerScreens(
            { ownerGroup: feature, ownerKeys, ownerAccess, plugins, ownerPanels },
            hub,
            secretsAccess,
          );
    out.screens.push(...built.screens);
    out.navs.push(buildFeatureNav({ ...spec, access: built.access }, hub.declaredTranslationKeys));
    Object.assign(out.translations, built.translations);
  }

  const globalSecrets = declaredSecrets.filter((s) => !gating.secretQns.has(s.qn));
  if (includeSecrets && globalSecrets.length > 0) {
    const generated = buildSecretsScreen(globalSecrets, secretsAccess, hub.declaredTranslationKeys);
    out.screens.push(generated.screen);
    out.navs.push(generated.nav);
    Object.assign(out.translations, generated.translations);
  }
  return out;
}

function featureSpecs(scope: ConfigScope, visible: readonly ScopedKey[]): ConfigScreenSpec[] {
  return featuresPresent(visible.map((v) => v.key)).map((feature) => {
    const group = visible.filter((v) => v.key.feature === feature);
    return {
      shortId: `${feature}-${scope}`,
      scope,
      feature,
      keys: sortByMaskOrder(group.map((v) => v.key)),
      access: rolesToAccess(group.flatMap((v) => v.roles)),
    };
  });
}

// A tenant/user-home key with an elevated write role (SystemAdmin on a
// tenant key) surfaces the SAME feature under two audience navs
// (cascade-default screen + home screen), which would both carry the label
// `${feature}.settings`. A declared `${feature}.settings.${scope}` disambiguates.
function buildFeatureNav(
  spec: ConfigScreenSpec,
  declaredTranslationKeys: ReadonlySet<string>,
): NavDefinition {
  const { shortId, scope, feature, keys, access } = spec;
  const scopedLabel = `${feature}.settings.${scope}`;
  return {
    id: shortId,
    label: declaredTranslationKeys.has(scopedLabel) ? scopedLabel : `${feature}.settings`,
    parent: audienceNavShortId(scope),
    screen: shortId,
    icon: keys[0]?.def.mask?.icon ?? "settings",
    order: minMaskOrder(keys),
    access,
  };
}
