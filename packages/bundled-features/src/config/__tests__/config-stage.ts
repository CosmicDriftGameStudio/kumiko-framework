import { selectMany, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigCascade,
  ConfigScope,
  FeatureDefinition,
  SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import {
  createTestEnvelopeCipher,
  outcomeOf,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { buildEnvConfigOverrides } from "../app-overrides.ts";
import {
  createConfigAccessor,
  createConfigAccessorFactory,
  createConfigFeature,
} from "../feature.ts";
import { createConfigResolver } from "../resolver.ts";
import { configValuesTable } from "../table.ts";
import { ConfigHandlers, ConfigQueries } from "../web/constants.ts";

type ConfigValue = string | number | boolean;
type ShownValue = { value?: unknown; scope: string; source: string };
type ContextFactory = Extract<TestStackOptions["extraContext"], (...deps: never[]) => unknown>;
type ConfigStackOptions = Omit<TestStackOptions, "features" | "extraContext"> & {
  /** Environment the `env` bindings of the keys are read from. */
  env?: Record<string, string>;
  context?: ContextFactory;
  cipher?: EnvelopeCipher;
};

export const MASK = "••••••";
export const newAdmin = () => userOfNewTenant(["Admin"]);
export const newSystemAdmin = () => userOfNewTenant(["SystemAdmin"]);

export function configStackOptions(
  features: readonly FeatureDefinition[],
  { env = {}, context, cipher = createTestEnvelopeCipher(), ...options }: ConfigStackOptions = {},
): TestStackOptions {
  return {
    ...options,
    features: [createConfigFeature(), ...features],
    extraContext: (deps) => {
      const appOverrides = buildEnvConfigOverrides(deps.registry, env);
      const configResolver = createConfigResolver({ cipher, appOverrides });
      const configAccessorFactory = createConfigAccessorFactory(deps.registry, configResolver);
      return {
        configResolver,
        configEncryption: cipher,
        configAccessorFactory,
        ...context?.(deps),
      };
    },
  };
}

/** Every rung as `source` or `source=value`, the winning one starred. */
export const rungsOf = (cascade: ConfigCascade | undefined): string | undefined =>
  cascade?.levels
    .map(({ source, value, hasValue, isActive }) => {
      const shown = value === undefined ? source : `${source}=${value}`;
      const flagged = hasValue === (value !== undefined) ? shown : `${shown}?hasValue=${hasValue}`;
      return isActive ? `*${flagged}` : flagged;
    })
    .join(", ");

/** `outcomeOf` plus the code of every refused field, e.g. "400 validation_error invalid_type". */
async function refusalOf(response: Response): Promise<string> {
  const body: { error?: { details?: { fields?: { code: string }[] } } } = await response
    .clone()
    .json();
  const fieldCodes = body.error?.details?.fields?.map(({ code }) => code) ?? [];
  return [await outcomeOf(response), ...fieldCodes].join(" ");
}

export function configStackForSuite(
  features: readonly FeatureDefinition[],
  { cipher = createTestEnvelopeCipher(), ...options }: ConfigStackOptions = {},
) {
  const resolver = createConfigResolver({ cipher });
  const stack = setupTestStackForSuite(() => configStackOptions(features, { ...options, cipher }));
  const { set, reset } = ConfigHandlers;

  function keyDefOf(key: string) {
    const keyDef = stack.registry.getConfigKey(key);
    if (!keyDef) throw new Error(`config key ${key} is not registered`);
    return keyDef;
  }

  return {
    stack,
    resolver,
    keyDefOf,
    set: (user: SessionUser, key: string, value: ConfigValue, scope?: ConfigScope) =>
      stack.http.writeOk(set, { key, value, scope }, user),
    setOutcome: async (user: SessionUser, key: string, value: ConfigValue, scope?: ConfigScope) =>
      refusalOf(await stack.http.write(set, { key, value, scope }, user)),
    reset: (user: SessionUser, key: string, scope?: ConfigScope) =>
      stack.http.writeOk(reset, { key, scope }, user),
    values: (user: SessionUser, payload: { keys?: string[]; scope?: ConfigScope } = {}) =>
      stack.http.queryOk<Record<string, ShownValue>>(ConfigQueries.values, payload, user),
    cascades: (user: SessionUser, payload: { keys?: string[]; scope?: ConfigScope } = {}) =>
      stack.http.queryOk<Record<string, ConfigCascade>>(ConfigQueries.cascade, payload, user),
    /** The plaintext a feature of this user's tenant gets from `ctx.config(key)`, without the `env` overrides of the stack. */
    read: ({ tenantId, id }: SessionUser, key: string, from = resolver) =>
      createConfigAccessor(stack.registry, from, tenantId, id, stack.db)(key),
    readWithSource: ({ tenantId, id }: SessionUser, key: string, from = resolver) =>
      from.getWithSource(key, keyDefOf(key), tenantId, id, stack.db),
    storedRows: (where: WhereObject) =>
      selectMany<{ id: string; value: string }>(stack.db, configValuesTable, where),
  };
}
