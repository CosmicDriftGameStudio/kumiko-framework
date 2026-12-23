// Which config keys the Settings Hub shows at which scope, for whom and in what order.

import { compareByCodepoint } from "../utils/compare.ts";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { CONFIG_KEY_RULES } from "./boot-validator/config-key-rules.ts";
import type { ConfigScope } from "./constants.ts";
import type { MaskedKey } from "./derive-config-field.ts";
import { isKebabSegment } from "./qualified-name.ts";
import type { ConfigKeyDefinition } from "./types/config.ts";
import type { Registry } from "./types/feature.ts";
import type { AccessRule } from "./types/handlers.ts";

export const audienceNavShortId = (scope: ConfigScope): string => `audience-${scope}`;

export type ScopedKey = { readonly key: MaskedKey; readonly roles: readonly string[] };

// Sidebar order of the audiences (platform before tenant before user); a higher number is
// also the deeper scope.
export const SCOPE_ORDER: Record<ConfigScope, number> = { system: 10, tenant: 20, user: 30 };

// At a scope broader than a key's home scope, only a role privileged for THAT
// level may set the cascade default—SystemAdmin at system, TenantAdmin/Admin at
// tenant. The home scope retains the full write set (unchanged behavior). Thus a
// tenant-home key such as SMTP also gets a SystemAdmin-only platform screen; a
// key whose write set names none of these roles gets no broader screen (the write
// set is the opt-in).
const ELEVATED_ROLES: Record<ConfigScope, readonly string[]> = {
  system: ["SystemAdmin"],
  tenant: ["TenantAdmin", "Admin"],
  user: [],
};

// The internal machine actor (access.system). A key writable ONLY by this role
// is provisioned-not-user-facing and must not enter the human hub; otherwise the
// UI would render a field that the visible user cannot save. `as const` narrows
// the literal for the comparison.
const MACHINE_WRITE_ROLE = "system" as const;

export function collectMaskedKeys(registry: Registry): MaskedKey[] {
  return [...registry.getAllConfigKeys()].flatMap(([qn, def]) => {
    const sep = qn.indexOf(":config:");
    if (sep === -1) return [];
    const ownerFeature = qn.slice(0, sep);
    const shortKey = qn.slice(sep + ":config:".length);
    assertPresentableKey(ownerFeature, shortKey, def);
    // computed keys derive their value — there is no row to set, so a
    // configEdit screen could not write them. Skip even when masked.
    if (def.mask === undefined || def.computed !== undefined) return [];
    return [{ qn, feature: def.group ?? ownerFeature, ownerFeature, shortKey, def }];
  });
}

function assertPresentableKey(
  ownerFeature: string,
  shortKey: string,
  def: ConfigKeyDefinition,
): void {
  if (def.group !== undefined && !isKebabSegment(def.group)) {
    throw new Error(
      `[Feature ${ownerFeature}] config key "${shortKey}" has invalid group "${def.group}" — must be kebab-case.`,
    );
  }
  if (def.mask?.readOnly === true && def.required === true) {
    throw bootRuleError(CONFIG_KEY_RULES.maskReadOnlyRequired, {
      message: `[Feature ${ownerFeature}] config key "${shortKey}" is mask.readOnly and required — nobody could fill it.`,
    });
  }
}

// Keys visible at `scope`, paired with their effective write roles AT that
// scope (Home = full write; broader = elevated ∩ write).
export function scopedKeysAt(masked: readonly MaskedKey[], scope: ConfigScope): ScopedKey[] {
  return masked.flatMap((key) => {
    // The machine role must not reach the screen access gate, even from a mixed write set.
    const humanRoles = effectiveWriteRoles(key.def, scope).filter((r) => r !== MACHINE_WRITE_ROLE);
    return humanRoles.length > 0 ? [{ key, roles: humanRoles }] : [];
  });
}

function effectiveWriteRoles(def: ConfigKeyDefinition, scope: ConfigScope): string[] {
  if (SCOPE_ORDER[scope] > SCOPE_ORDER[def.scope]) return [];
  if (scope === def.scope) return [...def.access.write];
  const elevated = ELEVATED_ROLES[scope];
  return def.access.write.filter((r) => elevated.includes(r));
}

// The secrets set handler also admits the machine role for server-side writes; like the
// config keys' write roles, that role must not reach a screen or nav access gate.
export function withoutMachineRole(rule: AccessRule | undefined): AccessRule | undefined {
  if (rule === undefined || !("roles" in rule)) return rule;
  return { ...rule, roles: rule.roles.filter((role) => role !== MACHINE_WRITE_ROLE) };
}

export function featuresPresent(keys: readonly MaskedKey[]): string[] {
  return [...new Set(keys.map((k) => k.feature))].sort(compareByCodepoint);
}

export function sortByMaskOrder(keys: readonly MaskedKey[]): MaskedKey[] {
  return [...keys].sort(
    (a, b) => maskOrder(a) - maskOrder(b) || a.shortKey.localeCompare(b.shortKey),
  );
}

export function minMaskOrder(keys: readonly MaskedKey[]): number {
  return Math.min(...keys.map(maskOrder));
}

function maskOrder(k: MaskedKey): number {
  return k.def.mask?.order ?? 0;
}
