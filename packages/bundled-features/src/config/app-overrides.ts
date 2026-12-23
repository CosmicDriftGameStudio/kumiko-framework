import type { ConfigKeyDefinition } from "@cosmicdrift/kumiko-framework/engine";

// Deploy-time defaults between the tenant/system rows and the feature-declared `default`,
// keyed by qualified name (e.g. "files:config:max-upload-size-mb"). Values are raw
// primitives; validateAppOverrides checks them at boot.
export type AppConfigOverrides = ReadonlyMap<string, string | number | boolean>;

type ConfigKeyRegistry = {
  getAllConfigKeys: () => ReadonlyMap<string, ConfigKeyDefinition>;
  getConfigKey: (key: string) => ConfigKeyDefinition | undefined;
};

// Same rules as the tenant-admin Set: type, bounds, options.
function assertValueFitsKey(
  key: string,
  keyDef: ConfigKeyDefinition,
  value: string | number | boolean,
): void {
  const expected = keyDef.type === "number" || keyDef.type === "boolean" ? keyDef.type : "string";
  if (typeof value !== expected) {
    throw new Error(`App-Boot-Override for "${key}": expected ${expected}, got ${typeof value}`);
  }
  if (keyDef.type === "number" && typeof value === "number" && keyDef.bounds) {
    const { min, max } = keyDef.bounds;
    if (min !== undefined && value < min) {
      throw new Error(
        `App-Boot-Override for "${key}": value ${value} is below bounds.min (${min})`,
      );
    }
    if (max !== undefined && value > max) {
      throw new Error(
        `App-Boot-Override for "${key}": value ${value} is above bounds.max (${max})`,
      );
    }
  }
  if (keyDef.type === "select" && typeof value === "string" && keyDef.options) {
    if (!keyDef.options.includes(value)) {
      throw new Error(
        `App-Boot-Override for "${key}": value "${value}" is not in options [${keyDef.options.join(", ")}]`,
      );
    }
  }
}

// Throws eagerly so a typo in boot code fails immediately instead of silently returning
// stale defaults in production.
export function validateAppOverrides(
  registry: Pick<ConfigKeyRegistry, "getConfigKey">,
  overrides: Readonly<Record<string, string | number | boolean>>,
): AppConfigOverrides {
  return new Map(
    Object.entries(overrides).map(([key, value]) => {
      const keyDef = registry.getConfigKey(key);
      if (!keyDef) {
        throw new Error(
          `App-Boot-Override for unknown config key "${key}" — no feature declares it. Typo or missing feature-require?`,
        );
      }
      // Overrides rank above computed, so one would silently beat the plan-based logic.
      if (keyDef.computed) {
        throw new Error(
          `App-Boot-Override for "${key}": this key has a computed resolver (plan-based / derived). App-overrides would silently bypass that logic — remove the override, or remove the computed resolver if a flat deploy-default is intended.`,
        );
      }
      assertValueFitsKey(key, keyDef, value);
      return [key, value];
    }),
  );
}

function coerceEnvValue(
  qualifiedKey: string,
  envName: string,
  type: ConfigKeyDefinition["type"],
  raw: string,
): string | number | boolean {
  if (type === "number") {
    const n = Number(raw.trim());
    if (!Number.isFinite(n)) {
      throw new Error(
        `ENV config bridge: "${envName}" → "${qualifiedKey}" expects a number, got "${raw}".`,
      );
    }
    return n;
  }
  if (type === "boolean") {
    const v = raw.trim().toLowerCase();
    if (v === "true" || v === "1") return true;
    if (v === "false" || v === "0") return false;
    throw new Error(
      `ENV config bridge: "${envName}" → "${qualifiedKey}" expects a boolean (true/false/1/0), got "${raw}".`,
    );
  }
  // Trimmed so e.g. `THEME=" dark"` resolves to a real select option.
  return raw.trim();
}

// Every key that declares `env` takes its boot-time override from that variable. An unset or
// blank variable is skipped so it cannot clobber a declared default.
export function buildEnvConfigOverrides(
  registry: ConfigKeyRegistry,
  env: Readonly<Record<string, string | undefined>>,
): AppConfigOverrides {
  const fromEnv = [...registry.getAllConfigKeys()].flatMap(
    ([qualifiedKey, { env: envName, type }]) => {
      if (!envName) return [];
      const raw = env[envName];
      if (raw === undefined || raw.trim() === "") return [];
      return [[qualifiedKey, coerceEnvValue(qualifiedKey, envName, type, raw)] as const];
    },
  );
  return validateAppOverrides(registry, Object.fromEntries(fromEnv));
}
