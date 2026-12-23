// Shared helpers for the config feature's write + query handlers.
// Extracted from set.write.ts so reset.write.ts + values.query.ts don't
// have to cross-import from another handler file.

import type { SubjectId } from "@cosmicdrift/kumiko-framework/crypto";
import type { DbConnection, TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  type ConfigKeyDefinition,
  type ConfigScope,
  ConfigScopes,
  extensionSelectorTargets,
  isEncryptedAtRest,
  type Registry,
  type SessionUser,
  SYSTEM_ROLE,
  SYSTEM_TENANT_ID,
  selectablePluginIds,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  InternalError,
  type KumikoError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { assertUnreachable } from "@cosmicdrift/kumiko-framework/utils";
import { fieldFormatViolation } from "@cosmicdrift/kumiko-types/field-format";
import { isSystemAdmin } from "./read-redaction.ts";
import { decryptStoredValue } from "./stored-value.ts";
import { configValuesTable } from "./table.ts";
import { ConfigErrors } from "./web/constants.ts";

export type ConfigRowLookup = {
  readonly id: string;
  readonly version: number;
  readonly value: string | null;
};

// Locate an existing config_values row by the (key, tenant, user) triple —
// the effective natural key. System-scope rows carry SYSTEM_TENANT_ID on
// the tenant_id column (the post-ES projection is NOT NULL), so callers
// hand in that sentinel directly instead of null. userId stays nullable
// because tenant-scope rows have no user.
export async function findConfigRow(
  db: DbConnection | TenantDb,
  key: string,
  tenantId: TenantId,
  userId: string | null,
): Promise<ConfigRowLookup | null> {
  const row = await fetchOne<ConfigRowLookup>(db, configValuesTable, {
    key,
    tenantId,
    userId,
  });
  if (!row) return null;
  return {
    id: row.id,
    version: row.version,
    value: row.value ?? null,
  };
}

// Idempotency check for declarative writers: does the stored row already hold
// `serializedValue` (JSON of the plaintext)? Encrypted rows are decrypted
// first, since their ciphertext differs on every encrypt.
export async function configRowHoldsValue(
  row: ConfigRowLookup | null,
  keyDef: ConfigKeyDefinition | undefined,
  cipher: EnvelopeCipher | undefined,
  qualifiedKey: string,
  serializedValue: string,
): Promise<boolean> {
  if (row?.value === null || row?.value === undefined) return false;
  if (keyDef === undefined || (!keyDef.encrypted && !keyDef.piiEncrypted)) {
    return row.value === serializedValue;
  }
  try {
    return (await decryptStoredValue(row.value, keyDef, cipher, qualifiedKey)) === serializedValue;
  } catch {
    // Unreadable (rotated key, missing cipher/KMS): the caller rewrites the row, which is the repair.
    return false;
  }
}

// Three-stage pre-write gate that set + reset both need: resolve the key
// definition (404 when unknown), check the user's roles can write it (403),
// and map the target scope to the (tenantId | null, userId | null) pair the
// resolver expects. Handler-specific follow-ups (scope-compat check, value
// type check) stay inline in the handler that needs them.
export type PrepareConfigWriteArgs = {
  readonly registry: Registry;
  readonly user: SessionUser;
  readonly key: string;
  // When omitted (or explicit `undefined`), falls back to `keyDef.scope`.
  readonly scope?: ConfigScope | undefined;
};

export type PrepareConfigWriteResult =
  | { readonly ok: false; readonly failure: WriteFailure }
  | {
      readonly ok: true;
      readonly keyDef: ConfigKeyDefinition;
      readonly scope: ConfigScope;
      // Non-null even for system-scope (SYSTEM_TENANT_ID sentinel) — the
      // projection column is NOT NULL and callers should never have to
      // bridge null → sentinel themselves.
      readonly tenantId: TenantId;
      readonly userId: string | null;
    };

export function prepareConfigWrite(args: PrepareConfigWriteArgs): PrepareConfigWriteResult {
  const { registry, user, key, scope: requestedScope } = args;

  const keyDef = registry.getConfigKey(key);
  if (!keyDef) {
    return {
      ok: false,
      failure: writeFailure(
        new NotFoundError("configKey", key, { i18nKey: "config.errors.unknownKey" }),
      ),
    };
  }

  const writeError = checkWriteAccess(keyDef, user.roles);
  if (writeError) return { ok: false, failure: writeFailure(writeError) };

  const scope = requestedScope ?? keyDef.scope;
  const scopeWriteError = checkScopeWriteAccess(scope, user.roles);
  if (scopeWriteError) return { ok: false, failure: writeFailure(scopeWriteError) };

  const { tenantId, userId } = resolveScopeIds(scope, user.tenantId, user.id);
  return { ok: true, keyDef, scope, tenantId, userId };
}

export function hasConfigAccess(
  accessList: readonly string[],
  userRoles: readonly string[],
): boolean {
  if (accessList.includes("all")) return true;
  return userRoles.some((role) => accessList.includes(role));
}

export function checkWriteAccess(
  keyDef: ConfigKeyDefinition,
  userRoles: readonly string[],
): KumikoError | null {
  // Direct grant first: matches SYSTEM_ROLE for the machine actor (jobs /
  // seeds / framework-internal work) AND a human role (e.g. SystemAdmin)
  // that the write-set lists. A privileged key (`["system", "SystemAdmin"]`)
  // is therefore writable by BOTH — the escape hatch and the operator —
  // which is what the derived configEdit screen (build-config-feature-schema
  // scopedKeysAt) already assumes when it surfaces the key to a human.
  if (hasConfigAccess(keyDef.access.write, userRoles)) return null;
  // No direct grant. A key whose only writer is SYSTEM_ROLE is machine-only
  // (the `access.system` preset): no human may write it, distinct error so
  // the UI can explain "operator/job-only".
  const humanWriters = keyDef.access.write.filter((role) => role !== SYSTEM_ROLE);
  if (humanWriters.length === 0) {
    return new AccessDeniedError({
      message: "config key is system-only",
      i18nKey: "config.errors.systemOnly",
      details: { reason: ConfigErrors.systemOnly },
    });
  }
  return new AccessDeniedError({
    message: "config write access denied",
    details: { requiredRoles: keyDef.access.write },
  });
}

/**
 * Level-aware write gate: writing the system-row (platform default) requires
 * SystemAdmin even when the key's flat write-set includes TenantAdmin.
 */
export function checkScopeWriteAccess(
  scope: ConfigScope,
  userRoles: readonly string[],
): KumikoError | null {
  if (scope !== ConfigScopes.system) return null;
  if (userRoles.includes(SYSTEM_ROLE)) return null;
  if (isSystemAdmin(userRoles)) return null;
  return new AccessDeniedError({
    message: "system-scope config write requires SystemAdmin",
    i18nKey: "config.errors.systemScopeWriteDenied",
    details: { reason: ConfigErrors.systemScopeWriteDenied, scope },
  });
}

export function validateScope(
  requestedScope: ConfigScope,
  definedScope: ConfigScope,
  key: string,
): KumikoError | null {
  if (SCOPE_LEVEL[requestedScope] > SCOPE_LEVEL[definedScope]) {
    return new UnprocessableError("invalid_scope", {
      i18nKey: "config.errors.invalidScope",
      details: { key, definedScope, requestedScope },
    });
  }
  return null;
}

const SCOPE_LEVEL: Record<ConfigScope, number> = {
  [ConfigScopes.system]: 0,
  [ConfigScopes.tenant]: 1,
  [ConfigScopes.user]: 2,
};

// Reads a tenant/user key at a narrower scope, e.g. system for a system-level screen.
// Only a SystemAdmin may widen the read to the platform level; everyone else keeps the normal cascade.
export function keyDefAtScope(
  keyDef: ConfigKeyDefinition,
  readScope: ConfigScope | undefined,
  roles: readonly string[],
): ConfigKeyDefinition {
  if (
    readScope === undefined ||
    !isSystemAdmin(roles) ||
    SCOPE_LEVEL[readScope] >= SCOPE_LEVEL[keyDef.scope]
  ) {
    return keyDef;
  }
  return { ...keyDef, scope: readScope };
}

export function resolveScopeIds(
  scope: ConfigScope,
  tenantId: TenantId,
  userId: string,
): { tenantId: TenantId; userId: string | null } {
  switch (scope) {
    case ConfigScopes.system:
      return { tenantId: SYSTEM_TENANT_ID, userId: null };
    case ConfigScopes.tenant:
      return { tenantId, userId: null };
    case ConfigScopes.user:
      return { tenantId, userId };
    default:
      assertUnreachable(scope, "config scope");
  }
}

// The subject a piiEncrypted config value is encrypted under, for the scope
// actually written to. Pure — no I/O — so a bug
// here (e.g. picking the writer's identity instead of the row's target,
// see entity fields' explicit userOwned.ownerField for why that
// distinction matters) is caught by a fast unit test, not only the DB-
// backed integration test. Caller has already rejected scope="system"
// (no subject exists for it).
export function resolvePiiSubject(
  scope: Exclude<ConfigScope, "system">,
  tenantId: TenantId,
  userId: string | null,
): SubjectId {
  if (scope === ConfigScopes.user) {
    if (userId === null) {
      throw new Error('resolvePiiSubject: scope="user" but userId is null');
    }
    return { kind: "user", userId };
  }
  return { kind: "tenant", tenantId };
}

// An encrypted value must not travel back in an error (logs, idempotency cache),
// so rejection details spread this instead of naming `value` directly.
function echoableValue(
  keyDef: ConfigKeyDefinition,
  value: string | number | boolean,
): { value?: string | number | boolean } {
  return isEncryptedAtRest(keyDef) ? {} : { value };
}

// An extension-selector key may only name a mounted plugin (or "" to clear) —
// otherwise the settings screen would show no panel for a typo'd value.
export function validateExtensionPlugin(
  registry: Pick<Registry, "getAllExtensionSelectors" | "getExtensionUsages">,
  key: string,
  value: string | number | boolean,
  keyDef: ConfigKeyDefinition,
): KumikoError | null {
  const extensionName = extensionSelectorTargets(registry).get(key);
  if (extensionName === undefined || value === "") return null;
  const allowed = selectablePluginIds(registry, extensionName);
  if (typeof value === "string" && allowed.includes(value)) return null;
  return new UnprocessableError(ConfigErrors.unknownExtensionPlugin, {
    i18nKey: "config.errors.unknownExtensionPlugin",
    details: { key, ...echoableValue(keyDef, value), allowed },
  });
}

export function validateType(
  value: string | number | boolean,
  keyDef: ConfigKeyDefinition,
): KumikoError | null {
  switch (keyDef.type) {
    case "number":
      if (typeof value !== "number") return typeMismatch("number", typeof value);
      break;
    case "boolean":
      if (typeof value !== "boolean") return typeMismatch("boolean", typeof value);
      break;
    case "text":
      if (typeof value !== "string") return typeMismatch("string", typeof value);
      break;
    case "select":
      if (typeof value !== "string") return typeMismatch("string", typeof value);
      if (keyDef.options && !keyDef.options.includes(value)) {
        return new ValidationError({
          fields: [
            {
              path: "value",
              code: "invalid_option",
              i18nKey: "errors.validation.invalid_option",
              params: { ...echoableValue(keyDef, value), options: keyDef.options },
            },
          ],
        });
      }
      break;
    default:
      assertUnreachable(keyDef.type, "config key type");
  }
  return null;
}

function typeMismatch(expected: string, actual: string): KumikoError {
  return new ValidationError({
    fields: [
      {
        path: "value",
        code: "invalid_type",
        i18nKey: "errors.validation.invalid_type",
        params: { expected, received: actual },
      },
    ],
  });
}

// Bounds enforcement for numeric config keys. Returns null when OK or when
// bounds don't apply (non-number key, no bounds declared, or upstream
// type-validation would already reject non-numeric values).
export function validateBounds(
  value: string | number | boolean,
  keyDef: ConfigKeyDefinition,
): KumikoError | null {
  if (keyDef.type !== "number" || !keyDef.bounds) return null;
  // skip: validateType runs first and catches non-numeric values
  if (typeof value !== "number") return null;

  const { min, max } = keyDef.bounds;

  if (min !== undefined && value < min) {
    return new ValidationError({
      fields: [
        {
          path: "value",
          code: "out_of_bounds",
          i18nKey: "errors.validation.out_of_bounds",
          params: { ...echoableValue(keyDef, value), min, max: max ?? null },
        },
      ],
    });
  }
  if (max !== undefined && value > max) {
    return new ValidationError({
      fields: [
        {
          path: "value",
          code: "out_of_bounds",
          i18nKey: "errors.validation.out_of_bounds",
          params: { ...echoableValue(keyDef, value), min: min ?? null, max },
        },
      ],
    });
  }

  return null;
}

// Format enforcement for text config keys (keyDef.format), the same check the generated form runs
// while typing. The violated variant rides in params.format so the field shows its own text.
export function validateFormat(
  value: string | number | boolean,
  keyDef: ConfigKeyDefinition,
): KumikoError | null {
  if (keyDef.type !== "text" || keyDef.format === undefined) return null;
  // skip: validateType runs first and guarantees a string for type==="text"
  if (typeof value !== "string") return null;
  const violation = fieldFormatViolation(keyDef.format, value);
  if (violation === undefined) return null;
  return new ValidationError({
    fields: [
      {
        path: "value",
        code: "invalid_format",
        i18nKey: "errors.validation.invalid_format",
        params: { format: violation },
      },
    ],
  });
}

// Regex enforcement for text config keys (keyDef.pattern). Hard-reject on
// mismatch (same posture as validateBounds — never silent-coerce). The value
// is tenant-supplied, so this is the write-side gate behind the configEdit
// screen (which dispatches config:write:set per key). A malformed author-
// supplied regex is surfaced as an InternalError instead of throwing
// unhandled in the write path.
export function validatePattern(
  value: string | number | boolean,
  keyDef: ConfigKeyDefinition,
): KumikoError | null {
  if (keyDef.type !== "text" || !keyDef.pattern) return null;
  // skip: validateType runs first and guarantees a string for type==="text"
  if (typeof value !== "string") return null;

  let re: RegExp;
  try {
    re = new RegExp(keyDef.pattern.regex, keyDef.pattern.flags);
  } catch {
    return new InternalError({
      message: `config key pattern is not a valid RegExp: ${keyDef.pattern.regex}`,
    });
  }
  if (re.test(value)) return null;

  const echoedParams = { ...echoableValue(keyDef, value), pattern: keyDef.pattern.regex };
  return new ValidationError({
    fields: [
      {
        path: "value",
        code: "invalid_format",
        i18nKey: "errors.validation.invalid_format",
        params: echoedParams,
      },
    ],
  });
}
