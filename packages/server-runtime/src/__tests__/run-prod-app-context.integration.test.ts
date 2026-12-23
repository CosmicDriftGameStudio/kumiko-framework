// What the boot puts into the handler context: extraContext factories get the env the boot runs
// on and its KEK, an app-supplied `masterKey` is enough as the only KEK source, and the config
// resolver knows env variables and appOverrides.

import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  type ConfigResolver,
  configValuesTable,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import {
  createSecretsFeature,
  requireSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import {
  createTenantFeature,
  tenantEntity,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createEntity,
  createRegistry,
  createTenantConfig,
  createTextField,
  defineEntityCreateHandler,
  defineEntityListHandler,
  defineFeature,
  FILE_STORAGE_PROVIDER_ENV,
} from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { createFilesFeature, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  buildBootExtraContext,
  type RunProdAppDeps,
  type RunProdAppOptions,
} from "../run-prod-app.ts";
import { bootSuite, call } from "./boot-stage.ts";

const vaultNoteEntity = createEntity({
  name: "note",
  fields: {
    body: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
  },
  table: "master_key_vault_notes",
});

const suite = bootSuite({
  entities: [tenantEntity, vaultNoteEntity],
  tables: {
    configValuesTable,
    fileRefsTable,
    tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
  },
});

const newKek = () => randomBytes(32).toString("base64");

describe("runProdApp extraContext deps", () => {
  async function depsOf(options: Partial<RunProdAppOptions> & { env: Record<string, string> }) {
    let seen: RunProdAppDeps | undefined;
    await suite.bootProd({
      allowPlaintextPii: "test: extraContext wiring, not PII crypto",
      extraContext: (deps) => {
        seen = deps;
        return { configResolver: createConfigResolver() };
      },
      ...options,
    });
    return seen;
  }

  test("env carries the FILE_STORAGE_PROVIDER default from the fileStorage option", async () => {
    const deps = await depsOf({
      env: {},
      features: [createConfigFeature(), createFileFoundationFeature(), createFilesFeature()],
      fileStorage: { provider: "inmemory" },
    });
    expect(deps?.env[FILE_STORAGE_PROVIDER_ENV]).toBe("inmemory");
  });

  test("carry the master key provider and config cipher when a KEK is configured", async () => {
    const deps = await depsOf({
      env: { KUMIKO_SECRETS_MASTER_KEY_V1: newKek() },
      features: [createConfigFeature()],
    });

    expect(deps?.masterKeyProvider?.currentVersion()).toBe(1);
    const stored = await deps?.configEncryption?.encrypt("smtp-password");
    expect(stored).not.toContain("smtp-password");
    expect(await deps?.configEncryption?.decrypt(stored ?? "")).toBe("smtp-password");
  });
});

// With no KUMIKO_SECRETS_MASTER_KEY_V* in the env, the env-schema parse, the boot probe for
// `encrypted: true` fields and ctx.services.secrets all still work.
describe("runProdApp with masterKey and no env KEK", () => {
  const vaultFeature = defineFeature("vault", (r) => {
    r.entity(vaultNoteEntity);
    const asUser = { access: { roles: ["User"] } };
    r.writeHandler(defineEntityCreateHandler("note", vaultNoteEntity, asUser));
    r.queryHandler(defineEntityListHandler("note", vaultNoteEntity, asUser));
    // ctx.services.secrets round trip inside one handler, the way a feature consumes it.
    r.writeHandler({
      name: "stash",
      schema: z.object({ value: z.string() }),
      access: { roles: ["TenantAdmin"] },
      handler: async (event, ctx) => {
        const secrets = requireSecretsContext(
          { secrets: ctx.services.secrets, user: ctx.user },
          "vault",
        );
        await secrets.set(event.user.tenantId, "vault:credential", event.payload.value);
        const revealed = (await secrets.get(event.user.tenantId, "vault:credential"))?.reveal();
        return { isSuccess: true as const, data: { revealed } };
      },
    });
  });
  const features = [
    createConfigFeature(),
    createSecretsFeature(),
    createTenantFeature(),
    vaultFeature,
  ];
  const boot = (masterKey?: RunProdAppOptions["masterKey"]) =>
    suite.bootProd({
      env: {},
      features,
      envSchema: composeEnvSchema({ features }),
      // The default reporter exits the process; the error is rethrown after it.
      bootErrorReporter: () => {},
      allowPlaintextPii: "test: master key wiring, not PII crypto",
      ...(masterKey && { masterKey }),
      jobs: { queueNamePrefix: testRunQueueNamePrefix("test-masterkey") },
    });

  test("encrypted fields and ctx.secrets round-trip, fields are ciphertext at rest", async () => {
    const app = await boot(
      createEnvMasterKeyProvider({
        env: {
          KUMIKO_SECRETS_MASTER_KEY_V1: newKek(),
          KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
        },
      }),
    );
    const admin = { roles: ["TenantAdmin", "User"] };

    const note = { body: "plain-note-body" };
    expect((await call(app, "write", "vault:write:note:create", note, admin)).status).toBe(200);
    const listed = await call(app, "query", "vault:query:note:list", {}, admin);
    expect(listed).toMatchObject({ status: 200, body: { data: { rows: [note] } } });
    const stored = await selectMany<{ body: string }>(
      suite.db,
      buildEntityTable(vaultNoteEntity),
      {},
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.body).not.toContain(note.body);

    const value = "s3cret-value";
    expect(await call(app, "write", "vault:write:stash", { value }, admin)).toMatchObject({
      status: 200,
      body: { data: { revealed: value } },
    });
  });

  test("without masterKey and without env KEK the boot fails", async () => {
    await expect(boot()).rejects.toThrow(/KUMIKO_SECRETS_MASTER_KEY_V1/);
  });
});

describe("runProdApp appOverrides", () => {
  const PAGE_SIZE = "appov:config:page-size";
  const appovFeature = defineFeature("appov", (r) => {
    r.requires({ features: ["config"] });
    return r.config({
      keys: {
        pageSize: createTenantConfig("number", {
          env: "APPOV_PAGE_SIZE",
          default: 10,
          read: access.admin,
          write: access.admin,
        }),
      },
    });
  });
  const features = [createConfigFeature(), appovFeature];
  const registry = createRegistry(features);

  const isConfigResolver = (value: unknown): value is ConfigResolver =>
    typeof value === "object" && value !== null && "getWithSource" in value;

  function bootConfigResolver(
    envSource: Record<string, string>,
    appOverrides: Record<string, number>,
  ): ConfigResolver {
    const { configResolver } = buildBootExtraContext({
      db: suite.db,
      features,
      envSource,
      registry,
      hasAuth: true,
      appOverrides,
    });
    if (!isConfigResolver(configResolver)) throw new Error("boot context has no configResolver");
    return configResolver;
  }

  test.each<[string, Record<string, number>, number]>([
    ["the env variable of a key is used when no appOverride is set", {}, 25],
    ["an appOverride wins over the env variable of the same key", { [PAGE_SIZE]: 50 }, 50],
  ])("%s", async (_name, appOverrides, value) => {
    const keyDef = registry.getConfigKey(PAGE_SIZE);
    if (!keyDef) throw new Error("page-size key missing");
    const { tenantId, id } = TestUsers.systemAdmin;

    const resolver = bootConfigResolver({ APPOV_PAGE_SIZE: "25" }, appOverrides);
    expect(await resolver.getWithSource(PAGE_SIZE, keyDef, tenantId, id, suite.db)).toEqual({
      value,
      source: "app-override",
    });
  });

  test("an unknown appOverride key aborts the boot", () => {
    expect(() => bootConfigResolver({}, { "appov:config:does-not-exist": 1 })).toThrow(
      /unknown config key/i,
    );
  });
});
