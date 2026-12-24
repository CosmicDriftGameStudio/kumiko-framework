import {
  defineFeature,
  type SecretKeyHandle,
  type SecretNamespaceHandle,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { MasterKeyProvider, SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import {
  createTestMasterKeyProvider,
  runInRowLevelSecurityScope,
  setupTestStackForSuite,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createSecretsFeature, type SecretsFeatureOptions } from "../feature.ts";
import { createSecretsContext } from "../secrets-context.ts";
import { SecretsHandlers, SecretsQueries } from "../web/constants.ts";

export type DeclaredSecretKeys = {
  readonly plain: SecretKeyHandle;
  readonly systemOnly: SecretKeyHandle;
  readonly systemOnlyUrl: SecretKeyHandle;
  readonly extra: SecretKeyHandle;
  readonly namespace: SecretNamespaceHandle;
  readonly systemOnlyNamespace: SecretNamespaceHandle;
};
type ListedSecret = {
  readonly key: string;
  readonly redactedPreview: string | null;
  readonly kekVersion: number;
};
type Scope = { readonly scope?: "system" };

// Test feature declaring the keys the secrets handlers accept: `plain` has no
// writeRoles (handler access alone), `systemOnly` narrows writes to SystemAdmin.
export function createDeclaredKeysFeature(): {
  readonly feature: ReturnType<typeof defineFeature>;
  readonly keys: DeclaredSecretKeys;
} {
  let keys: DeclaredSecretKeys | undefined;
  const feature = defineFeature("secrets-test", (r) => {
    keys = {
      plain: r.secret({ name: "plain.key", label: { en: "Plain key" }, scope: "tenant" }),
      systemOnly: r.secret({
        name: "system.only.key",
        label: { en: "System-only key" },
        scope: "tenant",
        writeRoles: ["SystemAdmin"],
      }),
      systemOnlyUrl: r.secret({
        name: "webhook.url",
        label: { en: "Webhook URL" },
        scope: "tenant",
        writeRoles: ["SystemAdmin"],
        valueSchema: z.string().url(),
      }),
      extra: r.secret({ name: "extra.key", label: { en: "Extra key" }, scope: "tenant" }),
      namespace: r.secretNamespace({
        name: "hooks",
        label: { en: "Hook tokens" },
        scope: "tenant",
        nameSchema: z
          .string()
          .min(1)
          .regex(/^[a-z][a-z0-9-]*$/),
      }),
      systemOnlyNamespace: r.secretNamespace({
        name: "operator-hooks",
        label: { en: "Operator hook tokens" },
        scope: "tenant",
        writeRoles: ["SystemAdmin"],
      }),
    };
  });
  if (!keys) throw new Error("secrets-test feature setup did not run");
  return { feature, keys };
}

export function secretsForSuite(
  options: SecretsFeatureOptions = {},
  stackOptions: Omit<TestStackOptions, "features" | "extraContext" | "masterKeyProvider"> = {},
  masterKeyProvider: MasterKeyProvider = createTestMasterKeyProvider(),
) {
  const { feature, keys } = createDeclaredKeysFeature();
  let context: SecretsContext | undefined;
  const stack = setupTestStackForSuite(() => ({
    ...stackOptions,
    features: [createSecretsFeature(options), feature],
    masterKeyProvider,
    extraContext: ({ db, registry }) => {
      context = createSecretsContext({ db, masterKeyProvider, registry });
      return { secrets: context };
    },
  }));
  const { set, delete: remove } = SecretsHandlers;

  return {
    stack,
    keys,
    /** The API behind `ctx.services.secrets` for one tenant; it accepts undeclared keys too. */
    onServer(tenantId: TenantId) {
      const api = context;
      if (!api) throw new Error("the stack is not set up yet");
      const inTenant = <T>(run: () => Promise<T>) =>
        runInRowLevelSecurityScope(tenantRowLevelSecurityScope(tenantId), run);
      return {
        set: (key: string, value: string) => inTenant(() => api.set(tenantId, key, value)),
        remove: (key: string) => inTenant(() => api.delete(tenantId, key)),
        has: (key: string) => inTenant(() => api.has(tenantId, key)),
        plaintext: async (key: string, reader?: Parameters<SecretsContext["get"]>[2]) =>
          (await inTenant(() => api.get(tenantId, key, reader)))?.reveal(),
      };
    },
    set: (user: SessionUser, key: string, value: string, scope: Scope = {}) =>
      stack.http.writeOk(set, { key, value, ...scope }, user),
    setRefusal: (user: SessionUser, key: string, value = "x", scope: Scope = {}) =>
      stack.http.writeErr(set, { key, value, ...scope }, user),
    remove: (user: SessionUser, key: string, scope: Scope = {}) =>
      stack.http.writeOk(remove, { key, ...scope }, user),
    removeRefusal: (user: SessionUser, key: string, scope: Scope = {}) =>
      stack.http.writeErr(remove, { key, ...scope }, user),
    list: (user: SessionUser, scope: Scope = {}) =>
      stack.http.queryOk<ListedSecret[]>(SecretsQueries.list, scope, user),
  };
}
