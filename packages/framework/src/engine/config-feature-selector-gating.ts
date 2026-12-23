// Decides which plugin features fold their tenant settings into the form of the extension
// selector that picks them, instead of getting navs of their own.

import type { ExtensionSelectorPanel } from "@cosmicdrift/kumiko-types/config";
import type { ScopedKey } from "./config-feature-keys.ts";
import type { DeclaredSecret } from "./config-feature-secrets.ts";
import { toKebab } from "./qualified-name.ts";
import type { Registry } from "./types/feature.ts";

// Its tenant keys/secrets join the selector owner's provider form, not own navs.
export type GatedPlugin = {
  readonly feature: string;
  readonly extension: string;
  readonly selectorQn: string;
  readonly pluginId: string;
  readonly scopedKeys: readonly ScopedKey[];
  readonly secrets: readonly DeclaredSecret[];
};

type GatingInput = {
  readonly registry: Registry;
  readonly visible: readonly ScopedKey[];
  readonly declaredSecrets: readonly DeclaredSecret[];
  readonly secretsEnabled: boolean;
};

export function planSelectorGating(input: GatingInput) {
  const { registry, visible } = input;
  const { ownerGroupByExtension, selectorFeatures } = collectVisibleSelectorOwners(
    registry,
    visible,
  );
  const ownerPanelsByGroup = collectOwnerPanelsByGroup(registry, ownerGroupByExtension);
  const gated = collectGatedPlugins(input, ownerGroupByExtension, selectorFeatures);
  // A selector with panels but no gated plugin still becomes a dashboard.
  const pluginsByOwnerGroup = new Map<string, GatedPlugin[]>(
    [...ownerPanelsByGroup.keys()].map((ownerGroup) => [ownerGroup, []]),
  );
  for (const { ownerGroup, plugin } of gated) {
    pluginsByOwnerGroup.getOrInsertComputed(ownerGroup, () => []).push(plugin);
  }
  return {
    pluginsByOwnerGroup,
    ownerPanelsByGroup,
    pluginFeatures: new Set(gated.map(({ plugin }) => plugin.feature)),
    secretQns: new Set(gated.flatMap(({ plugin }) => plugin.secrets.map((s) => s.qn))),
  };
}

// A plugin feature with several selector-gated registrations can't sit under one
// selector's panel, so it stays ungated (own nav, secrets in the global screen).
function collectGatedPlugins(
  input: GatingInput,
  ownerGroupByExtension: ReadonlyMap<string, string>,
  selectorFeatures: ReadonlySet<string>,
): { ownerGroup: string; plugin: GatedPlugin }[] {
  const { registry, visible, declaredSecrets, secretsEnabled } = input;
  const usageCountByFeature = countSelectorUsagesByFeature(registry);
  const out: { ownerGroup: string; plugin: GatedPlugin }[] = [];
  for (const [extension, ownerGroup] of sortedByExtension(ownerGroupByExtension)) {
    const usages = [...registry.getExtensionUsages(extension)].sort((a, b) =>
      (a.featureName ?? "").localeCompare(b.featureName ?? ""),
    );
    const selectorQn = registry.getAllExtensionSelectors().get(extension);
    if (selectorQn === undefined) continue;
    for (const usage of usages) {
      if (usage.featureName === undefined) continue;
      const feature = toKebab(usage.featureName);
      if (usageCountByFeature.get(feature) !== 1 || selectorFeatures.has(feature)) continue;
      const scopedKeys = visible.filter((v) => v.key.ownerFeature === feature);
      // The provider form has no per-field access gate, so a secret with its own write
      // roles stays on the secrets screen, which enforces them.
      const secrets = secretsEnabled
        ? declaredSecrets.filter((s) => s.feature === feature && s.def.writeRoles === undefined)
        : [];
      if (scopedKeys.length === 0 && secrets.length === 0) continue;
      const pluginId = usage.entityName;
      out.push({
        ownerGroup,
        plugin: { feature, extension, selectorQn, pluginId, scopedKeys, secrets },
      });
    }
  }
  return out;
}

function sortedByExtension(ownerGroupByExtension: ReadonlyMap<string, string>): [string, string][] {
  return [...ownerGroupByExtension].sort(([a], [b]) => a.localeCompare(b));
}

function collectVisibleSelectorOwners(
  registry: Registry,
  visible: readonly ScopedKey[],
): { ownerGroupByExtension: Map<string, string>; selectorFeatures: Set<string> } {
  const ownerGroupByExtension = new Map<string, string>();
  const selectorFeatures = new Set<string>();
  for (const [extensionName, selectorKey] of registry.getAllExtensionSelectors()) {
    const selector = visible.find((v) => v.key.qn === selectorKey);
    if (selector === undefined) continue;
    ownerGroupByExtension.set(extensionName, selector.key.feature);
    selectorFeatures.add(selector.key.feature);
    selectorFeatures.add(selector.key.ownerFeature);
  }
  return { ownerGroupByExtension, selectorFeatures };
}

function collectOwnerPanelsByGroup(
  registry: Registry,
  ownerGroupByExtension: ReadonlyMap<string, string>,
): Map<string, ExtensionSelectorPanel[]> {
  const panelsByGroup = new Map<string, ExtensionSelectorPanel[]>();
  for (const [extension, ownerGroup] of sortedByExtension(ownerGroupByExtension)) {
    const panels = registry.getExtensionSelectorPanels(extension);
    if (panels.length === 0) continue;
    panelsByGroup.set(ownerGroup, [...(panelsByGroup.get(ownerGroup) ?? []), ...panels]);
  }
  return panelsByGroup;
}

function countSelectorUsagesByFeature(registry: Registry): Map<string, number> {
  const features = [...registry.getAllExtensionSelectors().keys()]
    .flatMap((extensionName) => registry.getExtensionUsages(extensionName))
    .flatMap(({ featureName }) => (featureName === undefined ? [] : [toKebab(featureName)]));
  const byFeature = Map.groupBy(features, (feature) => feature);
  return new Map([...byFeature].map(([feature, usages]) => [feature, usages.length]));
}
