// runWorkerApp up to the point where it would open a connection. The worker resolves the
// declarative boot options through the same functions as runProdApp, so a bad option aborts it too.
import { describe, expect, test } from "bun:test";
import { createTierEngineFeature } from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import type { KmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { FILE_PROVIDER_CONFIG_KEY } from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import {
  createNoopProvider,
  createPrometheusMeter,
} from "@cosmicdrift/kumiko-framework/observability";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import * as z from "zod";
import type { RunWorkerAppOptions } from "../run-worker-app.ts";
import {
  BOOT_ENV,
  bootWorker,
  CIPHERTEXT_KEY_ENV,
  DRY_RUN_ENV,
  encryptedFeature,
  imageFeature,
  keyManagerForEachTest,
  MASTER_KEY,
  probeFeature,
  startWorker,
  withClearedBootEnv,
} from "./boot-probe-fixture.ts";
import { captureConsoleForEachTest } from "./captured-io.ts";

withClearedBootEnv();
const output = captureConsoleForEachTest();

const prometheus = (): RunWorkerAppOptions["observability"] => ({
  ...createNoopProvider(),
  meter: createPrometheusMeter(),
});

describe("runWorkerApp boot dry run", () => {
  test("KUMIKO_DRY_RUN_ENV=boot returns an inert handle without opening DB/Redis", async () => {
    const handle = await startWorker();
    expect(typeof handle.stop).toBe("function");
    expect(output.lines.log.join("\n")).toContain("boot validation OK");
    await handle.stop();
  });

  test("installs the Temporal polyfill even though no job runs", async () => {
    // That it runs before composeFeatures is covered by run-worker-app.integration.test.ts.
    await bootWorker();
    expect(typeof (globalThis as { Temporal?: unknown }).Temporal).toBe("object");
  });

  test("KUMIKO_DRY_RUN_ENV=json lists the variables of the app's env schema", async () => {
    await bootWorker(
      {
        envSchema: composeEnvSchema({
          features: [probeFeature],
          extend: z.object({ WORKER_DRY_RUN_PROBE: z.string() }),
        }),
      },
      { ...BOOT_ENV, KUMIKO_DRY_RUN_ENV: "json" },
    );
    expect(output.lines.log.join("\n")).toContain("WORKER_DRY_RUN_PROBE");
  });

  test("validateBootOptions reaches validateBoot: its warning fires only when passed", async () => {
    const roleWarnings = (): string[] =>
      output.lines.warn.filter((line) => line.includes('Access role "anonymous"'));
    await bootWorker({ validateBootOptions: { warnOnUniqueAccessRoles: true } });
    expect(roleWarnings().length).toBeGreaterThan(0);

    output.clear();
    await bootWorker();
    expect(roleWarnings()).toEqual([]);
  });

  test("metrics with a PrometheusMeter pass, and the dry run binds no scrape port", async () => {
    const handle = await startWorker({ observability: prometheus(), metrics: { port: 9464 } });
    expect(handle.metricsServer).toBeUndefined();
    await handle.stop();
  });

  test("a file provider set via appOverrides satisfies the boot gate", async () => {
    await expect(
      bootWorker({
        features: [imageFeature],
        appOverrides: { [FILE_PROVIDER_CONFIG_KEY]: "s3-env" },
      }),
    ).resolves.toBeUndefined();
  });

  const allowPlaintextPii = "test: boot options focus, not PII crypto";
  const stackExpectingToggles = {
    ...createTierEngineFeature({
      defaultTier: "free",
      tierMap: { free: { features: [], caps: {} } },
    }),
    bootRequires: { stack: "composeSaasStack", options: ["featureToggles" as const] },
  };

  test.each<[string, Partial<RunWorkerAppOptions>, RegExp]>([
    [
      "metrics without a PrometheusMeter (instead of a 503 at the first scrape)",
      { metrics: { port: 9464 } },
      /no PrometheusMeter/,
    ],
    [
      "an invalid metrics port",
      { observability: prometheus(), metrics: { port: 70000 } },
      /metrics\.port/,
    ],
    [
      "an image field without file provider in env or appOverrides",
      { features: [imageFeature] },
      /file-storage\/provider-env-missing|FILE_STORAGE_PROVIDER/,
    ],
    [
      "fileStorage without file-foundation",
      { fileStorage: { provider: "inmemory" }, allowPlaintextPii },
      /file-foundation/,
    ],
    [
      "a stack that expects featureToggles without the option",
      { features: [probeFeature, stackExpectingToggles], allowPlaintextPii },
      /composeSaasStack needs the boot option `featureToggles`/,
    ],
    ['kmsMode "required" without the KMS env', { kmsMode: "required" }, /kmsMode "required"/],
  ])("%s aborts the boot", async (_name, options, error) => {
    await expect(bootWorker(options)).rejects.toThrow(error);
  });
});

describe("runWorkerApp normal boot", () => {
  test("mail smtp-env validates SMTP_HOST through the env schema", async () => {
    let reported: string | undefined;
    await expect(
      bootWorker(
        {
          mail: { transport: "smtp-env" },
          envSchema: composeEnvSchema({ features: [probeFeature] }),
          bootErrorReporter: (err) => {
            reported = err.format();
          },
        },
        BOOT_ENV,
      ),
    ).rejects.toThrow(/SMTP_HOST/);
    expect(reported).toContain("SMTP_HOST");
  });

  test("an unhealthy KMS aborts before any DB/Redis connection is opened", async () => {
    let healthChecked = false;
    const unhealthyKms: KmsAdapter = {
      capabilities: { mode: "local-key" },
      createKey: async () => {},
      getKey: async () => {
        throw new Error("unreachable");
      },
      eraseKey: async () => {},
      health: async () => {
        healthChecked = true;
        return { ok: false, latencyMs: 3 };
      },
    };
    await expect(bootWorker({ kms: unhealthyKms }, BOOT_ENV)).rejects.toThrow(
      /KMS health check failed/,
    );
    expect(healthChecked).toBe(true);
  });
});

describe("runWorkerApp master key for encrypted fields", () => {
  keyManagerForEachTest();

  test("kmsSlots: a master key that exists only as ciphertext reaches the boot probe", async () => {
    const env = { ...DRY_RUN_ENV, ...CIPHERTEXT_KEY_ENV };
    await expect(bootWorker({ features: [encryptedFeature] }, env)).rejects.toThrow(
      /no usable master key/,
    );
    await expect(
      bootWorker({ features: [encryptedFeature], kmsSlots: ["KUMIKO_SECRETS_MASTER_KEY_V1"] }, env),
    ).resolves.toBeUndefined();
  });

  test("an app-supplied masterKey provider needs no key in the env", async () => {
    const masterKey = createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: MASTER_KEY,
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    });
    await bootWorker({ features: [encryptedFeature], masterKey });
    expect(output.lines.log.join("\n")).toContain("boot validation OK");
  });
});
