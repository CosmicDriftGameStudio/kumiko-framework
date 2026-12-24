import { describe, expect, test } from "bun:test";
import { classifyField, composeEnvSchema, inspectEnv } from "@cosmicdrift/kumiko-framework/env";
import * as z from "zod";
import { withBootOptionEnvBlocks } from "../option-env-schema.ts";
import type { BootOptionFields } from "../resolve-boot-options.ts";

const KMS_TRIO = ["PLATFORM_KEK", "SUBJECT_KEYS_DATABASE_URL", "KUMIKO_BLIND_INDEX_KEY"];
const TENANT_ID = "00000000-0000-4000-8000-000000000001";
const tenant = { key: "ops", name: "Ops" };
const appSchema = composeEnvSchema({ features: [] });

function wire(options: Omit<BootOptionFields, "features">, app = appSchema) {
  const composed = withBootOptionEnvBlocks(app, { features: [], ...options });
  const kindOf = (key: string): string => {
    const field = composed.schema.shape[key];
    return field instanceof z.ZodType ? classifyField(field) : "absent";
  };
  return { ...composed, kindOf };
}

describe("withBootOptionEnvBlocks", () => {
  test("without env-reading options the app schema is returned unchanged", () => {
    expect(withBootOptionEnvBlocks(appSchema, { features: [], demoMode: { readOnly: true } })).toBe(
      appSchema,
    );
  });

  test.each<[string, Omit<BootOptionFields, "features">, Record<string, string>]>([
    [
      'fileStorage "s3-env"',
      { fileStorage: { provider: "s3-env" } },
      { S3_BUCKET: "required", S3_SECRET_KEY: "required", S3_ENDPOINT: "optional" },
    ],
    ['fileStorage "auto"', { fileStorage: { provider: "auto" } }, { S3_BUCKET: "optional" }],
    [
      'an additional "s3-env" provider',
      { fileStorage: { provider: "inmemory", providers: ["s3-env"] } },
      { S3_BUCKET: "required" },
    ],
    ['kmsMode "required"', { kmsMode: "required" }, { PLATFORM_KEK: "required" }],
    [
      'kmsMode "optional"',
      { kmsMode: "optional" },
      {
        PLATFORM_KEK: "optional",
        SUBJECT_KEYS_DATABASE_URL: "optional",
        KUMIKO_BLIND_INDEX_KEY: "optional",
      },
    ],
    [
      "a kmsMode plaintextReason",
      { kmsMode: { plaintextReason: "test" } },
      { PLATFORM_KEK: "absent" },
    ],
    [
      "a sysadmin tenant without an id",
      { seeds: { sysadminFromEnv: { tenant } } },
      { DEMO_TENANT_ID: "required" },
    ],
    [
      "a sysadmin tenant with an id",
      { seeds: { sysadminFromEnv: { tenant: { id: TENANT_ID, ...tenant } } } },
      { DEMO_TENANT_ID: "absent" },
    ],
    [
      "a demo tenant without an id plus a sysadmin",
      { seeds: { demoTenant: tenant, sysadminFromEnv: true } },
      {
        DEMO_TENANT_ID: "required",
        DEMO_SYSADMIN_PASSWORD: "required",
        DEMO_ADMIN_EMAIL: "absent",
      },
    ],
    [
      "a demo tenant with an id",
      { seeds: { demoTenant: { id: TENANT_ID, ...tenant } } },
      { DEMO_TENANT_ID: "absent" },
    ],
    [
      "a bootstrap admin whose tenant has an id",
      { seeds: { bootstrapAdminFromEnv: { tenant: { id: TENANT_ID, ...tenant } } } },
      { KUMIKO_BOOTSTRAP_ADMIN_EMAIL: "optional", DEMO_ADMIN_PASSWORD: "absent" },
    ],
    [
      "a bootstrap admin whose tenant has no id",
      { seeds: { bootstrapAdminFromEnv: { tenant } } },
      { DEMO_TENANT_ID: "required" },
    ],
  ])("%s asks only for the keys it needs", (_case, options, kinds) => {
    const { kindOf } = wire(options);
    expect(Object.fromEntries(Object.keys(kinds).map((key) => [key, kindOf(key)]))).toEqual(kinds);
  });

  test("every added key names the option it comes from", () => {
    const { sources } = wire({
      fileStorage: { provider: "s3-env" },
      kmsMode: "required",
      billing: { stripe: { priceToTier: {} }, defaultTier: "free" },
      seeds: { bootstrapAdminFromEnv: { tenant: { id: TENANT_ID, ...tenant } } },
    });
    expect(sources["S3_BUCKET"]).toBe("runProdApp.fileStorage");
    expect(sources["PLATFORM_KEK"]).toBe("runProdApp.kmsMode");
    expect(sources["STRIPE_API_KEY"]).toBe("runProdApp.billing");
    expect(sources["KUMIKO_BOOTSTRAP_ADMIN_EMAIL"]).toBe("runProdApp.seeds");
  });

  type EnvFieldStatus = ReturnType<typeof inspectEnv>[number]["status"];

  test.each<[Record<string, string>, EnvFieldStatus[]]>([
    [{}, ["missing", "missing", "missing"]],
    [
      {
        PLATFORM_KEK_CIPHERTEXT: "wrapped",
        KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: "wrapped",
        SUBJECT_KEYS_DATABASE_URL: "postgres://keys",
      },
      ["unset", "set", "unset"],
    ],
  ])('kmsMode "required" with the env %j reports the KMS trio as %j', (env, statuses) => {
    const { schema, sources } = wire({ kmsMode: "required" });
    const rows = inspectEnv(schema, env, { sources });
    // A ciphertext twin stands in for its slot, so that slot is not reported as missing.
    expect(
      KMS_TRIO.map((name) => rows.filter((row) => row.name === name).map((row) => row.status)),
    ).toEqual(statuses.map((status) => [status]));
  });

  test("an app-declared key keeps its owner but turns required when the option needs it", () => {
    const app = composeEnvSchema({
      features: [],
      extend: z.object({
        SMTP_HOST: z.string().min(1).optional(),
        SMTP_FROM: z.email().optional(),
      }),
    });
    const { kindOf, schema, sources } = wire({ mail: { transport: "smtp-env" } }, app);
    expect(kindOf("SMTP_HOST")).toBe("required");
    expect(sources["SMTP_HOST"]).toBe("app");
    expect(schema.shape["SMTP_FROM"]).toBe(app.schema.shape["SMTP_FROM"]);
    expect(sources["SMTP_PORT"]).toBe("runProdApp.mail");
  });
});
