// Drives the provider factory through the dispatcher, so the real config resolver, secrets
// context and tenant-scoped reads take part. The signed URL shows what a provider was built with.

import { describe, expect, test } from "bun:test";
import {
  access,
  createTenantConfig,
  defineFeature,
  FILE_PROVIDER_CONFIG_KEY,
  FILE_STORAGE_PROVIDER_BOOT_SENTINEL,
  FILE_STORAGE_PROVIDER_ENV,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createTestMasterKeyProvider,
  probeWriteHandler,
  userOfNewTenant,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { configStackForSuite } from "../../config/__tests__/config-stage.ts";
import { buildEnvConfigOverrides } from "../../config/app-overrides.ts";
import { createFileProviderS3Feature, S3_SECRET_ACCESS_KEY } from "../../file-provider-s3/index.ts";
import { createSecretsContext, createSecretsFeature } from "../../secrets/index.ts";
import { createFileFoundationFeature, createFileProviderForTenant } from "../feature.ts";

const BUILD_PROVIDER = "file-test:write:build-provider";
const ROLES = ["TenantAdmin", "SystemAdmin"];
const PROBE_SECRET = "file-test:config:probe-secret";
const newOperator = () => userOfNewTenant(ROLES);
type Operator = ReturnType<typeof newOperator>;
type BuiltProvider = { selected: unknown; probeSecret: unknown; methods: string[]; url: string };

const probeFeature = defineFeature("file-test", (r) => {
  r.requires({ features: ["config", "secrets"] });
  const operators = access.roles(...ROLES);
  const options = { encrypted: true, default: "", read: operators, write: operators };
  r.config({ keys: { probeSecret: createTenantConfig("text", options) } });
  r.writeHandler(
    probeWriteHandler(
      "build-provider",
      z.object({}),
      async ({ config, registry, services }, _payload, { id, tenantId }) => {
        if (!config) throw new Error("ctx.config is missing");
        const context = { config, registry, secrets: services.secrets, auditUserId: id };
        const provider = await createFileProviderForTenant(context, tenantId, BUILD_PROVIDER);
        const { write, read, delete: remove } = provider;
        return {
          selected: await config(FILE_PROVIDER_CONFIG_KEY),
          probeSecret: await config(PROBE_SECRET),
          methods: [typeof write, typeof read, typeof remove],
          url: await provider.getSignedUrl?.("doc.pdf", 60),
        };
      },
      ROLES,
    ),
  );
});

function filesWithProviderFromEnv(selected: string) {
  const masterKeyProvider = createTestMasterKeyProvider();
  return configStackForSuite(
    [
      createSecretsFeature(),
      createFileFoundationFeature(),
      createFileProviderS3Feature(),
      createFileProviderS3Feature({ fromEnv: true }),
      probeFeature,
    ],
    {
      env: { [FILE_STORAGE_PROVIDER_ENV]: selected },
      masterKeyProvider,
      context: ({ db, registry }) => ({
        secrets: createSecretsContext({ db, masterKeyProvider, registry }),
      }),
    },
  );
}

const { stack, set, setOutcome } = filesWithProviderFromEnv("s3-env");

const buildProvider = (operator: Operator, pod = stack) =>
  withEnv(
    {
      S3_BUCKET: "env-bucket",
      S3_REGION: "fsn1",
      S3_ACCESS_KEY: "test-only-env-id",
      S3_SECRET_KEY: "test-only-env-secret",
    },
    () => pod.http.writeOk<BuiltProvider>(BUILD_PROVIDER, {}, operator),
  );

const S3_CONFIG = { bucket: "row-bucket", region: "fsn1", "access-key-id": "test-only-row-id" };

async function configureS3(
  operator: Operator,
  { secret = true, ...config }: Record<string, string | boolean> = S3_CONFIG,
): Promise<void> {
  await set(operator, FILE_PROVIDER_CONFIG_KEY, "s3");
  for (const [key, value] of Object.entries(config)) {
    await set(operator, `file-provider-s3:config:${key}`, value);
  }
  if (!secret) return;
  const payload = { key: S3_SECRET_ACCESS_KEY.name, value: "test-only-row-secret" };
  await stack.http.writeOk("secrets:write:set", payload, operator);
}

describe("provider of a tenant", () => {
  test("config and secret of the tenant build its provider, not that of another tenant", async () => {
    const [tenantA, tenantB] = [newOperator(), newOperator()];
    await configureS3(tenantA, {
      ...S3_CONFIG,
      bucket: "tenant-a",
      endpoint: "https://fsn1.your-objectstorage.com",
      "force-path-style": true,
    });
    await configureS3(tenantB, { ...S3_CONFIG, bucket: "tenant-b", region: "us-east-1" });

    const [a, b] = [await buildProvider(tenantA), await buildProvider(tenantB)];

    expect(a.selected).toBe("s3");
    expect(a.methods).toEqual(["function", "function", "function"]);
    expect(a.url).toStartWith("https://fsn1.your-objectstorage.com/tenant-a/doc.pdf?");
    expect(a.url).toContain("test-only-row-id");
    expect(b.url).toContain("tenant-b");
    expect(b.url).toContain("us-east-1");
  });

  test.each([
    [FILE_PROVIDER_CONFIG_KEY, "s3"],
    ["file-provider-s3:config:endpoint", "https://fsn1.your-objectstorage.com"],
    ["file-provider-s3:config:force-path-style", true],
  ])("only a SystemAdmin may set %s", async (key, value) => {
    expect(await setOutcome(userOfNewTenant(["TenantAdmin"]), key, value)).toStartWith("403 ");
    await set(userOfNewTenant(["SystemAdmin"]), key, value);
  });

  test.each([
    ["bucket", { region: "fsn1", "access-key-id": "test-only-row-id" }, /'bucket' is empty/],
    [S3_SECRET_ACCESS_KEY.name, { ...S3_CONFIG, secret: false }, /s3-secret-access-key/],
  ])("a missing %s is named in a 422", async (key, config, message) => {
    const operator = newOperator();
    await configureS3(operator, config);
    const error = await stack.http.writeErr(BUILD_PROVIDER, {}, operator);
    expect(error).toMatchObject({
      httpStatus: 422,
      code: "unconfigured",
      i18nKey: "errors.unconfigured",
      details: { feature: "file-provider-s3", key },
    });
    expect(JSON.stringify(error)).toMatch(message);
  });

  test("encrypted config keys round-trip through the same resolver", async () => {
    const operator = newOperator();
    await set(operator, PROBE_SECRET, "cipher-round-trip");
    expect((await buildProvider(operator)).probeSecret).toBe("cipher-round-trip");
  });
});

describe("provider selected by FILE_STORAGE_PROVIDER", () => {
  const wiredByTheApp = filesWithProviderFromEnv(FILE_STORAGE_PROVIDER_BOOT_SENTINEL);

  test("s3-env builds from the environment, without config or secret of the tenant", async () => {
    const built = await buildProvider(newOperator());
    expect(built.selected).toBe("s3-env");
    expect(built.methods).toEqual(["function", "function", "function"]);
    expect(built.url).toContain("env-bucket");
    expect(built.url).toContain("test-only-env-id");
  });

  test("a tenant can select s3-env itself", async () => {
    const operator = newOperator();
    await wiredByTheApp.set(operator, FILE_PROVIDER_CONFIG_KEY, "s3-env");
    expect((await buildProvider(operator, wiredByTheApp.stack)).url).toContain("env-bucket");
  });

  // runDevApp writes the sentinel when options.files already wires a provider. It names no
  // plugin, so neither the environment nor a tenant may turn it into a selection.
  test("the boot-gate sentinel selects no provider", async () => {
    const env = { [FILE_STORAGE_PROVIDER_ENV]: FILE_STORAGE_PROVIDER_BOOT_SENTINEL };
    expect(buildEnvConfigOverrides(stack.registry, env).get(FILE_PROVIDER_CONFIG_KEY)).toBe(
      FILE_STORAGE_PROVIDER_BOOT_SENTINEL,
    );
    const { http } = wiredByTheApp.stack;
    const row = { key: FILE_PROVIDER_CONFIG_KEY, value: FILE_STORAGE_PROVIDER_BOOT_SENTINEL };
    const refused = await http.writeErr("config:write:set", row, newOperator());
    expect(refused.i18nKey).toBe("config.errors.unknownExtensionPlugin");
    expect(JSON.stringify(await http.writeErr(BUILD_PROVIDER, {}, newOperator()))).toMatch(
      /no provider selected — set the 'file-foundation:config:provider' config-key/,
    );
  });
});
