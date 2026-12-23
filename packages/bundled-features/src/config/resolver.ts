import type { DbConnection, TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigCascade,
  ConfigCascadeLevel,
  ConfigKeyDefinition,
  ConfigResolver,
  ConfigSecretsReader,
  ConfigValueSource,
  ConfigValueWithSource,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { assertUnreachable } from "@cosmicdrift/kumiko-framework/utils";
import type { AppConfigOverrides } from "./app-overrides.ts";
import { selectConfigRowsForKeys, selectConfigRowsForScope } from "./db/queries/resolver.ts";
import { decryptStoredValue, deserializeValue } from "./stored-value.ts";

type ConfigRow = {
  id: string;
  key: string;
  value: string | null;
  tenantId: string;
  userId: string | null;
};

export type { ConfigResolver };

export type ConfigResolverOptions = {
  // Envelope cipher for `encrypted: true` keys. run{Prod,Dev}App wire it
  // automatically from the secrets master key — apps only pass their own
  // to override (tests, custom providers).
  cipher?: EnvelopeCipher;
  appOverrides?: AppConfigOverrides;
};

type KeyRead = {
  readonly qualifiedKey: string;
  readonly keyDef: ConfigKeyDefinition;
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly db: DbConnection | TenantDb;
  readonly secretsReader: ConfigSecretsReader | undefined;
};

type StoredHit = { readonly value: string | number | boolean | undefined } | undefined;

type CascadeLookup = {
  tenantId: string;
  userId: string | null;
  source: ConfigValueSource;
  label: string;
};

// Stored text of a key that is no longer registered (renamed or moved): the tenant row,
// else the system row. Registered keys go through the resolver; this only serves a
// `computed` rung that keeps the value of a former key readable.
export async function readStoredTextOfFormerKey(
  db: DbConnection | TenantDb,
  key: string,
  tenantId: TenantId,
  userId: string,
): Promise<string | undefined> {
  const rows = await selectConfigRowsForKeys(db, [key], SYSTEM_TENANT_ID, tenantId, userId);
  const storedRowOf = (owner: string) =>
    rows.find((r) => r.tenantId === owner && r.userId === null && r.value !== null);
  const row = storedRowOf(tenantId) ?? storedRowOf(SYSTEM_TENANT_ID);
  const value = row ? deserializeValue(row.value, "text") : undefined;
  return typeof value === "string" ? value : undefined;
}

// Most specific rung first.
function cascadeLookupsForScope(
  scope: ConfigKeyDefinition["scope"],
  tenantId: string,
  userId: string,
): CascadeLookup[] {
  const system: CascadeLookup = {
    tenantId: SYSTEM_TENANT_ID,
    userId: null,
    source: "system-row",
    label: "System",
  };
  const tenant: CascadeLookup = { tenantId, userId: null, source: "tenant-row", label: "Tenant" };
  switch (scope) {
    case "user":
      return [{ tenantId, userId, source: "user-row", label: "User" }, tenant, system];
    case "tenant":
      return [tenant, system];
    case "system":
      return [system];
    default:
      assertUnreachable(scope, "config scope");
  }
}

// backing="secrets" keys live in the secrets store (flat per (tenant,key) at SYSTEM_TENANT_ID),
// not in config_values. The secret is the same JSON form a row would hold, already plaintext.
async function readBackingSecret({
  keyDef,
  qualifiedKey,
  secretsReader,
}: KeyRead): Promise<StoredHit> {
  if (!secretsReader) {
    throw new InternalError({
      message:
        `[config] backing="secrets" key "${qualifiedKey}" was read without a secrets ` +
        `reader — wire extraContext.secrets (and a MasterKeyProvider) so the secrets ` +
        `store is reachable at request time.`,
    });
  }
  const secret = (await secretsReader.get(SYSTEM_TENANT_ID, qualifiedKey))?.reveal();
  return secret === undefined ? undefined : { value: deserializeValue(secret, keyDef.type) };
}

async function readRowValue(
  { keyDef, qualifiedKey }: KeyRead,
  rows: readonly ConfigRow[],
  lookup: CascadeLookup,
  cipher: EnvelopeCipher | undefined,
): Promise<StoredHit> {
  const row = rows.find(
    (r) => r.tenantId === lookup.tenantId && (r.userId ?? null) === lookup.userId,
  );
  if (row?.value === null || row?.value === undefined) return undefined;
  const raw = await decryptStoredValue(row.value, keyDef, cipher, qualifiedKey);
  return { value: deserializeValue(raw, keyDef.type) };
}

// The winning stored value only: stops at the first hit, so lower rungs are never decrypted.
async function readWinningStoredValue(
  key: KeyRead,
  cipher: EnvelopeCipher | undefined,
): Promise<ConfigValueWithSource | undefined> {
  const { keyDef, qualifiedKey, tenantId, userId, db } = key;
  if (keyDef.backing === "secrets") {
    const secret = await readBackingSecret(key);
    return secret && { value: secret.value, source: "system-row" };
  }
  const lookups = cascadeLookupsForScope(keyDef.scope, tenantId, userId);
  const rows = await selectConfigRowsForKeys(
    db,
    [qualifiedKey],
    SYSTEM_TENANT_ID,
    tenantId,
    userId,
  );
  for (const lookup of lookups) {
    const hit = await readRowValue(key, rows, lookup, cipher);
    if (hit) return { value: hit.value, source: lookup.source };
  }
  return undefined;
}

// Precedence below the stored values: app override, computed, declared default.
async function resolveUnstoredValue(
  { keyDef, qualifiedKey, tenantId, userId, db }: KeyRead,
  appOverrides: AppConfigOverrides | undefined,
): Promise<ConfigValueWithSource> {
  if (appOverrides?.has(qualifiedKey)) {
    return { value: appOverrides.get(qualifiedKey), source: "app-override" };
  }
  if (keyDef.computed) {
    return { value: await keyDef.computed({ tenantId, userId, db }), source: "computed" };
  }
  if (keyDef.default !== undefined) return { value: keyDef.default, source: "default" };
  return { value: undefined, source: "missing" };
}

// The first rung with a value wins; with none, the trailing "missing" rung is the active one.
function cascadeOf(rungs: readonly Omit<ConfigCascadeLevel, "isActive">[]): ConfigCascade {
  const firstWithValue = rungs.findIndex((rung) => rung.hasValue);
  const activeIndex = firstWithValue === -1 ? rungs.length - 1 : firstWithValue;
  const levels = rungs.map((rung, index) => ({ ...rung, isActive: index === activeIndex }));
  const active = levels[activeIndex];
  return { value: active?.value, source: active?.source ?? "missing", levels };
}

// Every rung with its own value, unlike the two readers above: all rows are decrypted and
// computed always runs.
async function buildCascade(
  key: KeyRead,
  rows: readonly ConfigRow[],
  { cipher, appOverrides }: ConfigResolverOptions,
): Promise<ConfigCascade> {
  const { keyDef, qualifiedKey, tenantId, userId, db } = key;
  const rungs: Omit<ConfigCascadeLevel, "isActive">[] = [];
  for (const lookup of cascadeLookupsForScope(keyDef.scope, tenantId, userId)) {
    const hit =
      keyDef.backing === "secrets" && lookup.source === "system-row"
        ? await readBackingSecret(key)
        : await readRowValue(key, rows, lookup, cipher);
    const { label, source } = lookup;
    rungs.push({ label, source, value: hit?.value, hasValue: hit !== undefined });
  }

  const override = appOverrides?.get(qualifiedKey);
  const computed = keyDef.computed ? await keyDef.computed({ tenantId, userId, db }) : undefined;
  const hasDefault = keyDef.default !== undefined;
  return cascadeOf([
    ...rungs,
    {
      label: "App-Override",
      source: "app-override",
      value: override,
      hasValue: override !== undefined,
    },
    {
      label: "Computed",
      source: "computed",
      value: computed,
      hasValue: keyDef.computed !== undefined,
    },
    {
      label: "Default",
      source: hasDefault ? "default" : "missing",
      value: keyDef.default,
      hasValue: hasDefault,
    },
  ]);
}

export function createConfigResolver(options: ConfigResolverOptions = {}): ConfigResolver {
  const { cipher, appOverrides } = options;
  return {
    async get(qualifiedKey, keyDef, tenantId, userId, db, secretsReader) {
      const result = await this.getWithSource(
        qualifiedKey,
        keyDef,
        tenantId,
        userId,
        db,
        secretsReader,
      );
      return result.value;
    },

    async getWithSource(qualifiedKey, keyDef, tenantId, userId, db, secretsReader) {
      const key = { qualifiedKey, keyDef, tenantId, userId, db, secretsReader };
      return (await readWinningStoredValue(key, cipher)) ?? resolveUnstoredValue(key, appOverrides);
    },

    // Reads config_values only: a backing="secrets" key is ABSENT from the result, never stale.
    // Callers that need one must use get/getCascade.
    async getAll(tenantId, userId, db) {
      const rows = await selectConfigRowsForScope(db, SYSTEM_TENANT_ID, tenantId, userId);
      // user > tenant > system; system rows carry SYSTEM_TENANT_ID rather than NULL.
      const specificityOf = (row: ConfigRow) =>
        (row.userId !== null ? 2 : 0) + (row.tenantId !== SYSTEM_TENANT_ID ? 1 : 0);
      const winners = new Map<string, ConfigRow>();
      for (const row of rows) {
        const best = winners.get(row.key);
        if (best === undefined || specificityOf(row) > specificityOf(best)) {
          winners.set(row.key, row);
        }
      }
      return winners;
    },

    async getCascade(qualifiedKey, keyDef, tenantId, userId, db, secretsReader) {
      const rows = await selectConfigRowsForKeys(
        db,
        [qualifiedKey],
        SYSTEM_TENANT_ID,
        tenantId,
        userId,
      );
      const key = { qualifiedKey, keyDef, tenantId, userId, db, secretsReader };
      return buildCascade(key, rows, options);
    },

    async getCascadeBatch(keys, keyDefs, tenantId, userId, db, secretsReader) {
      const result = new Map<string, ConfigCascade>();
      if (keys.length === 0) return result;
      // One query covers every key and rung.
      const rows = await selectConfigRowsForKeys(db, keys, SYSTEM_TENANT_ID, tenantId, userId);
      const rowsByKey = Map.groupBy(rows, (row) => row.key);
      for (const qualifiedKey of keys) {
        const keyDef = keyDefs.get(qualifiedKey);
        if (!keyDef) continue;
        const key = { qualifiedKey, keyDef, tenantId, userId, db, secretsReader };
        result.set(
          qualifiedKey,
          await buildCascade(key, rowsByKey.get(qualifiedKey) ?? [], options),
        );
      }
      return result;
    },
  };
}
