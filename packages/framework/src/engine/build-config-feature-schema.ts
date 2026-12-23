// Self-Populating Settings Hub.
//
// Derives the Settings UI automatically from the config keys declared in the
// registry: one parent nav per audience (scope), and one configEdit screen plus
// child nav per (feature × scope). App authors do not need manual
// r.screen/r.nav declarations.
//
// Only a key WITH `mask` is visible (see ConfigKeyDefinition): mask is the
// per-key intent for a “user-facing setting” and also supplies its label
// (mask.title, an i18n key). Keys without mask are internal plumbing
// (ENV-provisioned/computed) and are omitted.
//
// buildAppSchema merges the generated screens/navs into the FeatureSchema of
// the config feature (featureName "config"). The renderer qualifies the short
// ids/refs with "config", so this code consistently uses SHORT ids/parent/screen
// refs (buildNavRegistrySliceForApp qualifies them itself).

import type { WorkspaceSchema } from "../ui-types/index.ts";
import { compareByCodepoint } from "../utils/compare.ts";
import { unionAccessRules } from "./config-access-rules.ts";
import { buildScopeResult, type SettingsSources } from "./config-feature-audience.ts";
import {
  audienceNavShortId,
  collectMaskedKeys,
  withoutMachineRole,
} from "./config-feature-keys.ts";
import { buildHubContext } from "./config-feature-screen.ts";
import { collectDeclaredSecrets } from "./config-feature-secrets.ts";
import type { ConfigScope } from "./constants.ts";
import type { TranslationKeys } from "./types/config.ts";
import type { Registry } from "./types/feature.ts";
import type { NavDefinition } from "./types/nav.ts";
import type { ScreenDefinition } from "./types/screen.ts";

// Namespace under which buildAppSchema attaches the generated screens/navs
// (find-or-create FeatureSchema). It MUST match CONFIG_FEATURE from the config
// bundled feature. The framework cannot import that constant because of the
// bundled-features → framework dependency direction, so it is pinned here and
// verified by a bundled-feature pin test.
export const SETTINGS_HUB_FEATURE = "config";
// A dedicated workspace for workspace-mode apps (see buildAppSchema): Settings
// appear as their own switcher entry instead of cluttering the curated app
// workspaces. Apps without workspaces expose these navs through the no-filter path.
export const SETTINGS_HUB_WORKSPACE = "settings";

export type ConfigFeatureSchema = {
  readonly screens: readonly ScreenDefinition[];
  readonly navs: readonly NavDefinition[];
  // Completed Settings workspace with qualified navMembers. Present only when at
  // least one key opts in via mask; buildAppSchema attaches it only when the app
  // already uses workspaces. Otherwise a workspace-less app would enter filter
  // mode and lose all its other navs.
  readonly workspace?: WorkspaceSchema;
  // Generated i18n keys for the secrets screen (label/hint text pulled from
  // the `r.secret()` declaration itself, not authored via r.translations).
  readonly translations?: TranslationKeys;
};

const SCOPES_BROAD_TO_DEEP: readonly ConfigScope[] = ["system", "tenant", "user"];

// Generated post-boot, never via r.nav() — the boot validator exempts exactly these QNs (an app references one to place the settings group inline).
export const SETTINGS_HUB_AUDIENCE_NAV_QNS: readonly string[] = SCOPES_BROAD_TO_DEEP.map(
  (scope) => `${SETTINGS_HUB_FEATURE}:nav:${audienceNavShortId(scope)}`,
);

export function buildConfigFeatureSchema(registry: Registry): ConfigFeatureSchema {
  const masked = collectMaskedKeys(registry);
  const declaredSecrets = collectDeclaredSecrets(registry);
  // The `secrets` feature must actually be mounted (its set-handler
  // registered) for a declared `r.secret()` to have anywhere to write to.
  const secretsWriteHandler = registry.getWriteHandler("secrets:write:set");
  const secretsEnabled = secretsWriteHandler !== undefined && declaredSecrets.length > 0;
  if (masked.length === 0 && !secretsEnabled) return { screens: [], navs: [] };

  const sources: SettingsSources = {
    registry,
    masked,
    declaredSecrets,
    secretsEnabled,
    secretsAccess: withoutMachineRole(secretsWriteHandler?.access),
    hub: buildHubContext(registry, SETTINGS_HUB_FEATURE),
  };
  const results = SCOPES_BROAD_TO_DEEP.map((scope) => buildScopeResult(scope, sources)).filter(
    (result) => result !== null,
  );
  const screens = results.flatMap((result) => result.screens);
  const navs = results.flatMap((result) => result.navs);
  const translations: TranslationKeys = Object.assign(
    {},
    ...results.map((result) => result.translations),
  );

  // Every masked key machine-only and no secrets → no human hub, and no
  // (empty) settings switcher.
  if (navs.length === 0) return { screens, navs };
  return {
    screens,
    navs,
    workspace: buildSettingsWorkspace(navs),
    ...(Object.keys(translations).length > 0 && { translations }),
  };
}

// navMembers contain QUALIFIED nav QNs (see build-app-schema.test:
// admin.navMembers === ["orders:nav:list", ...]). The generated navs live under
// SETTINGS_HUB_FEATURE, namely `config:nav:<shortId>`. Sorting provides stable
// landing-screen selection (firstNavScreenId iterates navMembers in order).
function buildSettingsWorkspace(navs: readonly NavDefinition[]): WorkspaceSchema {
  const navMembers = navs
    .map((n) => `${SETTINGS_HUB_FEATURE}:nav:${n.id}`)
    .sort(compareByCodepoint);
  return {
    definition: {
      id: SETTINGS_HUB_WORKSPACE,
      label: "config.settings.title",
      icon: "settings",
      order: 1000,
      // Union of the access rules for the already generated (machine-filtered) Hub
      // navs; otherwise an unprivileged user would see an empty "Settings"
      // switcher. Use the navs rather than `masked` so the machine-only
      // "system" role, which appears in no nav, cannot leak into the switcher gate.
      access: unionAccessRules(navs.map((n) => n.access)),
    },
    navMembers,
  };
}
