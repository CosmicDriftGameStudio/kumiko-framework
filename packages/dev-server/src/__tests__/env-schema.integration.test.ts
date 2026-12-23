// The env stage of runProdApp, before any connection: invalid env ends the boot with all errors at
// once, KUMIKO_DRY_RUN_ENV answers without booting.

import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema, KumikoBootError } from "@cosmicdrift/kumiko-framework/env";
import {
  type RunProdAppOptions,
  runProdApp,
} from "@cosmicdrift/kumiko-server-runtime/run-prod-app";
import * as z from "zod";
import { frameworkCoreEnvSchema } from "../env-schema.ts";
import * as devServerPublicApi from "../index.ts";
import { consoleOutput } from "./dev-server-stage.ts";

const secretsFeature = defineFeature("secrets", (r) => {
  r.envSchema(
    z.object({
      KUMIKO_SECRETS_MASTER_KEY_V1: z
        .string()
        .describe("AES-256 KEK")
        .meta({ kumiko: { pulumi: { generator: "openssl rand -base64 32", secret: true } } }),
    }),
  );
});

const authFeature = defineFeature("auth-email-password", (r) => {
  r.envSchema(z.object({ JWT_SECRET: z.string().min(32).describe("JWT signing key") }));
});

const features = [secretsFeature, authFeature];
const extend = z.object({ STUDIO_ADMIN_EMAIL: z.email() });
const envSchema = composeEnvSchema({ features, extend });

test("both package entries export the same frameworkCoreEnvSchema", async () => {
  const subpath = await import("@cosmicdrift/kumiko-dev-server/env-schema");
  expect(devServerPublicApi.frameworkCoreEnvSchema).toBe(frameworkCoreEnvSchema);
  expect(subpath.frameworkCoreEnvSchema).toBe(frameworkCoreEnvSchema);
});

type Boot = Partial<RunProdAppOptions> & Pick<RunProdAppOptions, "envSource">;

const boot = (options: Boot) =>
  runProdApp({ features: [], envSchema, pulumiPrefix: "studio", ...options });

/** What the error reporter of a boot gets; the boot itself must fail with the same error. */
async function bootError(options: Boot): Promise<KumikoBootError> {
  const reported: KumikoBootError[] = [];
  const failure = await boot({
    ...options,
    bootErrorReporter: (error) => {
      reported.push(error);
      throw error;
    },
  }).then(
    () => undefined,
    (error: unknown) => error,
  );
  if (!(failure instanceof KumikoBootError)) throw new Error("the boot did not fail on its env");
  expect(reported).toEqual([failure]);
  return failure;
}

describe("runProdApp with invalid env", () => {
  test("reports all errors at once, with the command that sets a missing value", async () => {
    const { errors } = await bootError({
      envSource: { JWT_SECRET: "short", STUDIO_ADMIN_EMAIL: "not-an-email" },
    });
    expect(errors.toSorted((a, b) => a.name.localeCompare(b.name))).toMatchObject([
      { name: "JWT_SECRET" },
      {
        name: "KUMIKO_SECRETS_MASTER_KEY_V1",
        kind: "missing",
        suggestion:
          'Set via: pulumi config set --secret studioKumikoSecretsMasterKeyV1 "$(openssl rand -base64 32)"',
      },
      { name: "STUDIO_ADMIN_EMAIL" },
    ]);
  });

  test("names the framework core as source of its own variables", async () => {
    const error = await bootError({
      envSchema: composeEnvSchema({ core: frameworkCoreEnvSchema, features, extend }),
      envSource: { PORT: "invalid-port" },
    });
    const errorOf = (name: string) => error.errors.find((entry) => entry.name === name);
    expect(errorOf("PORT")).toMatchObject({ source: "framework-core", kind: "invalid" });
    expect(errorOf("DATABASE_URL")).toMatchObject({ source: "framework-core", kind: "missing" });
    const message = error.format();
    expect(message).toContain("✗ DATABASE_URL (framework-core, required, missing)");
    expect(message).toContain("✗ REDIS_URL (framework-core, required, missing)");
  });

  test("the boot dry run fails too instead of reporting success", async () => {
    const { errors } = await bootError({
      features,
      envSource: {
        KUMIKO_DRY_RUN_ENV: "boot",
        JWT_SECRET: "short",
        STUDIO_ADMIN_EMAIL: "not-an-email",
      },
    });
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe("KUMIKO_DRY_RUN_ENV", () => {
  const inventory = [
    "Required env-vars:",
    "KUMIKO_SECRETS_MASTER_KEY_V1",
    "(secrets)",
    "JWT_SECRET",
    "(auth-email-password)",
    "STUDIO_ADMIN_EMAIL",
    "(app)",
  ];
  const pulumiCommands = [
    'pulumi config set --secret studioKumikoSecretsMasterKeyV1 "$(openssl rand -base64 32)"',
    'pulumi config set studioStudioAdminEmail "<set-me>"',
  ];
  // Nothing listens on port 1: a connection attempt would fail the boot.
  const validBoot = {
    features,
    migrations: false,
    envSource: {
      KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.alloc(32).toString("base64"),
      JWT_SECRET: "a".repeat(32),
      STUDIO_ADMIN_EMAIL: "ops@example.com",
      DATABASE_URL: "postgres://dummy:dummy@127.0.0.1:1/dummy",
      REDIS_URL: "redis://127.0.0.1:1",
    },
  } satisfies Boot;

  test.each<[string, string[], Boot]>([
    ["human", inventory, { envSource: {} }],
    ["1", inventory, { envSource: {} }],
    ["pulumi", pulumiCommands, { envSource: {} }],
    ["boot", ["boot validation OK"], validBoot],
  ])("%s prints its report and returns a handle", async (mode, report, options) => {
    const output = await consoleOutput("log", async () => {
      const envSource = { ...options.envSource, KUMIKO_DRY_RUN_ENV: mode };
      expect(await boot({ ...options, envSource })).toBeDefined();
    });
    for (const part of report) expect(output).toContain(part);
  });
});
