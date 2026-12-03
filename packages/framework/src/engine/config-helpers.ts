import type {
  ConfigBacking,
  ConfigBounds,
  ConfigComputedFn,
  ConfigKeyDefinition,
  ConfigKeyType,
  ConfigMask,
  ConfigSeedDef,
  ConfigValidateFn,
  ConfigValue,
  CreateSeedOptions,
  CreateTenantSeedOptions,
} from "@cosmicdrift/kumiko-types/config";
import type { CheckedTextFormat } from "@cosmicdrift/kumiko-types/field-format";
import type { MoneyCurrencySource, OptionsQueryPayload } from "@cosmicdrift/kumiko-types/fields";
import type { ConfigScope } from "./constants.ts";
import { SYSTEM_ROLE } from "./system-user.ts";

// A key backed by "secrets" is at-rest encrypted by the secrets store itself
// (MasterKeyProvider), even without an explicit `encrypted: true` — callers
// that gate on encryption (boot-validator mutual-exclusion checks, config
// query redaction) must treat the two as equivalent or a secrets-backed key
// silently skips the encrypted-only guard.
export function isEncryptedAtRest(
  def: Pick<ConfigKeyDefinition, "encrypted" | "backing">,
): boolean {
  return def.encrypted === true || def.backing === "secrets";
}

// --- Access Presets ---

// The tenant's own admins and members; bundled features use it as their default access.
const TENANT_MEMBER_ROLES: readonly string[] = ["TenantAdmin", "TenantMember"];

export const access = {
  all: ["all"] as readonly string[], // @cast-boundary schema-walk
  // Bundled features use "TenantAdmin", while app repositories historically use
  // "Admin"; including both prevents the feature reference's writeRole from
  // drifting.
  admin: ["TenantAdmin", "Admin", "SystemAdmin"] as readonly string[], // @cast-boundary schema-walk
  systemAdmin: ["SystemAdmin"] as readonly string[], // @cast-boundary schema-walk
  system: ["system"] as readonly string[], // @cast-boundary schema-walk
  privileged: ["system", "SystemAdmin"] as readonly string[], // @cast-boundary schema-walk
  // Only the built-in user roles, not every signed-in caller: a member holding just an app role
  // is not covered. For "any signed-in user" declare `anySignedIn: true` (next to the anonymous
  // role) or `openToAll` instead.
  builtinUserRoles: ["User", "Admin", "SystemAdmin"] as readonly string[], // @cast-boundary schema-walk
  tenantMembers: TENANT_MEMBER_ROLES,
  anonymous: ["anonymous"] as readonly string[], // @cast-boundary schema-walk
  roles: (...roles: string[]): readonly string[] => roles,
  // Tenant self-service roles PLUS the system actor — for tenant-scope keys a
  // tenant edits itself (configEdit) but that provisioning/migration/jobs must
  // also set via ctx.systemWriteAs (roles = [SYSTEM_ROLE]). Stays human-writable
  // because checkWriteAccess only collapses to system-only when system is the
  // SOLE writer (humanWriters empty). Composes any preset, so apps with custom
  // roles get the same provisioning path.
  withSystem: (roles: readonly string[]): readonly string[] => [SYSTEM_ROLE, ...roles],
} as const;

// --- Config Key Options ---

// Generic so `default` narrows per type-tag — without it,
// `createUserConfig("boolean", { default: 19 })` would compile.
//
// `bounds` is conditional: only `type="number"` admits it. For any other
// type-tag the field is `never`, so `createTenantConfig("text", { bounds })`
// fails at the call site. Matches the same pattern as `default`.
//
// `computed` is a fallback-resolver the registry calls when no row + no
// app-override exists — used for plan-based limits (see
// configuration-layers.md, "Question 3: Is money involved?").
//
// Provisioning metadata (optional, available on every scope so a key never
// switches factory to gain it):
//   `env`              binds an ENV var as the boot-time default (the
//                      ENV→app-override bridge reads keyDef.env).
//   `inheritedToTenant` default true; false redacts the inherited system
//                      value from tenant-side reads (e.g. SMTP creds).
//   `backing`          storage backing; "secrets" routes the key through the
//                      secrets store. backing×scope rules are enforced at
//                      boot, not by this type (secrets don't cascade).
//   `mask`             marks the key as a user-facing setting → the
//                      Settings-Hub derives its screen+nav. Absent = internal.
type ConfigKeyOptions<T extends ConfigKeyType> = {
  write?: readonly string[];
  read?: readonly string[];
  default?: ConfigValue<T>;
  encrypted?: boolean;
  piiEncrypted?: T extends "text" ? boolean : never;
  options?: readonly string[]; // for select type
  optionsQuery?: T extends "select" ? string : never;
  optionsQueryPayload?: T extends "select" ? OptionsQueryPayload : never;
  bounds?: T extends "number" ? ConfigBounds : never;
  currency?: T extends "number" ? MoneyCurrencySource : never;
  // Regex enforced at write (set.write) — only meaningful for text keys
  // (never for the other type-tags). Use anchored + length-bounded patterns:
  // the value is tenant-supplied, so an unbounded backtracking regex is a
  // ReDoS vector. See ConfigKeyDefinition.pattern.
  pattern?: T extends "text" ? { regex: string; flags?: string } : never;
  format?: T extends "text" ? CheckedTextFormat : never;
  computed?: ConfigComputedFn<T>;
  validate?: ConfigValidateFn<T>;
  required?: boolean;
  env?: string;
  inheritedToTenant?: boolean;
  backing?: ConfigBacking;
  mask?: ConfigMask;
  group?: string;
};

// --- Scope Defaults ---

const SCOPE_DEFAULTS: Record<ConfigScope, { write: readonly string[]; read: readonly string[] }> = {
  tenant: { write: access.admin, read: access.all },
  system: { write: access.system, read: access.admin },
  user: { write: access.all, read: access.all },
} satisfies Record<ConfigScope, { write: readonly string[]; read: readonly string[] }>;

// --- Factory ---

function optionsQueryProps(
  opts: Pick<ConfigKeyOptions<"select">, "optionsQuery" | "optionsQueryPayload">,
): Pick<ConfigKeyDefinition, "optionsQuery" | "optionsQueryPayload"> {
  return {
    ...(opts.optionsQuery !== undefined && { optionsQuery: opts.optionsQuery }),
    ...(opts.optionsQueryPayload !== undefined && {
      optionsQueryPayload: opts.optionsQueryPayload,
    }),
  };
}

function createConfigKey<T extends ConfigKeyType>(
  scope: ConfigScope,
  type: T,
  opts: ConfigKeyOptions<T> = {},
): ConfigKeyDefinition<T> {
  const defaults = SCOPE_DEFAULTS[scope];
  return {
    type,
    scope,
    access: {
      write: opts.write ?? defaults.write,
      read: opts.read ?? defaults.read,
    },
    default: opts.default,
    ...(opts.encrypted ? { encrypted: true } : {}),
    ...(opts.piiEncrypted ? { piiEncrypted: true } : {}),
    ...(opts.options ? { options: opts.options } : {}),
    ...optionsQueryProps(opts),
    bounds: opts.bounds as ConfigBounds | undefined, // @cast-boundary schema-walk
    ...valueConstraintProps(opts),
    computed: opts.computed,
    validate: opts.validate,
    ...(opts.required === true ? { required: true } : {}),
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.inheritedToTenant === false ? { inheritedToTenant: false } : {}),
    ...(opts.backing === "secrets" ? { backing: "secrets" } : {}),
    ...(opts.mask ? { mask: opts.mask } : {}),
    ...(opts.group ? { group: opts.group } : {}),
  };
}

function valueConstraintProps(
  opts: Pick<ConfigKeyOptions<ConfigKeyType>, "currency" | "pattern" | "format">,
): Pick<ConfigKeyDefinition, "currency" | "pattern" | "format"> {
  return {
    ...(opts.currency ? { currency: opts.currency } : {}),
    ...(opts.pattern ? { pattern: opts.pattern } : {}),
    ...(opts.format ? { format: opts.format } : {}),
  };
}

// --- Public API ---
// Generic on the type-tag so `r.config({keys})` can propagate it into the
// returned `ConfigKeyHandle<T>` — that's what narrows `ctx.config(handle)`.

export function createTenantConfig<T extends ConfigKeyType>(
  type: T,
  opts?: ConfigKeyOptions<T>,
): ConfigKeyDefinition<T> {
  return createConfigKey("tenant", type, opts);
}

export function createSystemConfig<T extends ConfigKeyType>(
  type: T,
  opts?: ConfigKeyOptions<T>,
): ConfigKeyDefinition<T> {
  return createConfigKey("system", type, opts);
}

export function createUserConfig<T extends ConfigKeyType>(
  type: T,
  opts?: ConfigKeyOptions<T>,
): ConfigKeyDefinition<T> {
  return createConfigKey("user", type, opts);
}

// --- Seed Factories ---
//
// `key` is set to "" here — define-feature.ts fills in the qualified name
// from the seeds-record-key during r.config() processing.

// Scope-agnostic seed. The scope is derived from the matching keyDef in
// define-feature.ts (via `seed.scope ?? keyDef.scope`). NOT usable for
// user-scope keys — those need an explicit tenantId+userId, so write the
// literal `{ value, scope: "user", tenantId, userId }`.
export function createSeed(opts: CreateSeedOptions): ConfigSeedDef {
  return { value: opts.value, key: "" };
}

// System-scope seed. Always writes under SYSTEM_TENANT_ID.
export function createSystemSeed(opts: CreateSeedOptions): ConfigSeedDef {
  return { value: opts.value, scope: "system", key: "" };
}

// Tenant-scope seed. `tenantId` omitted → fallback row under
// SYSTEM_TENANT_ID (visible to all tenants via the resolver cascade).
// Explicit `tenantId` → seed targets that one tenant only.
export function createTenantSeed(
  opts: CreateSeedOptions,
  options?: CreateTenantSeedOptions,
): ConfigSeedDef {
  return {
    value: opts.value,
    scope: "tenant",
    key: "",
    tenantId: options?.tenantId,
  };
}

// User-scope seed. Both tenantId AND userId are required — the resolver
// matches against the user's actual tenantId, so a seed under
// SYSTEM_TENANT_ID would never resolve.
