// Integration-style spec for runProdApp's envSchema boot-stage.
// Focus: the env-validation path BEFORE any DB/Redis connection.
// We never reach `requireEnv("DATABASE_URL")` here — invalid env
// throws (via bootErrorReporter override) and KUMIKO_DRY_RUN_ENV
// returns the dry-run handle without booting.

import { describe, expect, it } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema, KumikoBootError } from "@cosmicdrift/kumiko-framework/env";
import { runProdApp } from "@cosmicdrift/kumiko-server-runtime/run-prod-app";
import * as z from "zod";
import { frameworkCoreEnvSchema } from "../env-schema.ts";
import * as devServerPublicApi from "../index.ts";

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
  r.envSchema(
    z.object({
      JWT_SECRET: z.string().min(32).describe("JWT signing key"),
    }),
  );
});

const composed = composeEnvSchema({
  features: [secretsFeature, authFeature],
  extend: z.object({
    STUDIO_ADMIN_EMAIL: z.email(),
  }),
});

describe("public-export smoke", () => {
  it("re-exports frameworkCoreEnvSchema via dev-server's package entry", () => {
    expect(devServerPublicApi.frameworkCoreEnvSchema).toBe(frameworkCoreEnvSchema);
  });

  it("re-exports frameworkCoreEnvSchema via the env-schema subpath", async () => {
    const viaSubpath = await import("@cosmicdrift/kumiko-dev-server/env-schema");
    expect(viaSubpath.frameworkCoreEnvSchema).toBe(frameworkCoreEnvSchema);
  });
});

async function captureLogs(run: () => Promise<void>): Promise<string> {
  const logs: string[] = [];
  const realLog = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  };
  try {
    await run();
  } finally {
    console.log = realLog;
  }
  return logs.join("\n");
}

// Runs a boot that must report its env errors; returns what the reporter received and the handle.
async function failedBoot(
  boot: (bootErrorReporter: (err: KumikoBootError) => never) => Promise<unknown>,
) {
  let captured: KumikoBootError | undefined;
  let handle: unknown;
  try {
    handle = await boot((err) => {
      captured = err;
      throw err;
    });
  } catch (err) {
    expect(err).toBeInstanceOf(KumikoBootError);
  }
  expect(captured).toBeDefined();
  return { error: captured!, handle };
}

describe("runProdApp envSchema integration", () => {
  it("aggregates all env-errors at boot, not first-fail", async () => {
    const { error } = await failedBoot((bootErrorReporter) =>
      runProdApp({
        features: [],
        envSchema: composed,
        pulumiPrefix: "studio",
        envSource: {
          // KUMIKO_SECRETS_MASTER_KEY_V1 missing
          JWT_SECRET: "short", // invalid (min 32)
          STUDIO_ADMIN_EMAIL: "not-an-email", // invalid format
        },
        bootErrorReporter,
      }),
    );

    expect(error.errors.length).toBe(3);
    const names = error.errors.map((e) => e.name).sort();
    expect(names).toEqual(["JWT_SECRET", "KUMIKO_SECRETS_MASTER_KEY_V1", "STUDIO_ADMIN_EMAIL"]);
    const kek = error.errors.find((e) => e.name === "KUMIKO_SECRETS_MASTER_KEY_V1");
    expect(kek?.kind).toBe("missing");
    expect(kek?.suggestion).toBe(
      'Set via: pulumi config set --secret studioKumikoSecretsMasterKeyV1 "$(openssl rand -base64 32)"',
    );
  });

  it("KUMIKO_DRY_RUN_ENV=human prints inventory and returns a dry-run handle", async () => {
    const out = await captureLogs(async () => {
      const handle = await runProdApp({
        features: [],
        envSchema: composed,
        envSource: { KUMIKO_DRY_RUN_ENV: "human" },
      });
      expect(handle).toBeDefined();
    });

    expect(out).toContain("Required env-vars:");
    expect(out).toContain("KUMIKO_SECRETS_MASTER_KEY_V1");
    expect(out).toContain("(secrets)");
    expect(out).toContain("JWT_SECRET");
    expect(out).toContain("(auth-email-password)");
    expect(out).toContain("STUDIO_ADMIN_EMAIL");
    expect(out).toContain("(app)");
  });

  it("KUMIKO_DRY_RUN_ENV=pulumi emits `pulumi config set` lines with prefix", async () => {
    const out = await captureLogs(async () => {
      await runProdApp({
        features: [],
        envSchema: composed,
        pulumiPrefix: "studio",
        envSource: { KUMIKO_DRY_RUN_ENV: "pulumi" },
      });
    });

    expect(out).toContain(
      'pulumi config set --secret studioKumikoSecretsMasterKeyV1 "$(openssl rand -base64 32)"',
    );
    expect(out).toContain('pulumi config set studioStudioAdminEmail "<set-me>"');
  });

  it("composes frameworkCoreEnvSchema with feature schemas; reports core-source on missing PORT/DATABASE_URL", async () => {
    const composedWithCore = composeEnvSchema({
      core: frameworkCoreEnvSchema,
      features: [secretsFeature, authFeature],
      extend: z.object({ STUDIO_ADMIN_EMAIL: z.email() }),
    });
    const { error } = await failedBoot((bootErrorReporter) =>
      runProdApp({
        features: [],
        envSchema: composedWithCore,
        pulumiPrefix: "studio",
        // Everything else (core, feature and app vars) is missing.
        envSource: { PORT: "invalid-port" },
        bootErrorReporter,
      }),
    );

    const port = error.errors.find((e) => e.name === "PORT");
    expect(port?.source).toBe("framework-core");
    expect(port?.kind).toBe("invalid");
    const db = error.errors.find((e) => e.name === "DATABASE_URL");
    expect(db?.source).toBe("framework-core");
    expect(db?.kind).toBe("missing");
    const formatted = error.format();
    expect(formatted).toContain("✗ DATABASE_URL (framework-core, required, missing)");
    expect(formatted).toContain("✗ REDIS_URL (framework-core, required, missing)");
  });

  it("KUMIKO_DRY_RUN_ENV=1 aliases to human-mode", async () => {
    const out = await captureLogs(async () => {
      await runProdApp({
        features: [],
        envSchema: composed,
        envSource: { KUMIKO_DRY_RUN_ENV: "1" },
      });
    });
    expect(out).toContain("Required env-vars:");
  });

  it("KUMIKO_DRY_RUN_ENV=boot runs validators + exits before DB-connect", async () => {
    const out = await captureLogs(async () => {
      const handle = await runProdApp({
        features: [secretsFeature, authFeature],
        envSchema: composed,
        envSource: {
          KUMIKO_DRY_RUN_ENV: "boot",
          KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.alloc(32).toString("base64"),
          JWT_SECRET: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          STUDIO_ADMIN_EMAIL: "ops@example.com",
          DATABASE_URL: "postgres://dummy:dummy@127.0.0.1:1/dummy",
          REDIS_URL: "redis://127.0.0.1:1",
        },
        migrations: false,
      });
      expect(handle).toBeDefined();
    });
    expect(out).toContain("boot validation OK");
  });

  // The boot dry-run returns a handle early on valid env (see above); it must not report success on
  // invalid env, which would mean boot-mode bails out before validation.
  it("KUMIKO_DRY_RUN_ENV=boot does not skip env-validation (no success handle on invalid env)", async () => {
    const { error, handle } = await failedBoot((bootErrorReporter) =>
      runProdApp({
        features: [secretsFeature, authFeature],
        envSchema: composed,
        envSource: {
          KUMIKO_DRY_RUN_ENV: "boot",
          JWT_SECRET: "short",
          STUDIO_ADMIN_EMAIL: "not-an-email",
        },
        bootErrorReporter,
      }),
    );

    expect(handle).toBeUndefined();
    expect(error.errors.length).toBeGreaterThanOrEqual(3);
  });
});
