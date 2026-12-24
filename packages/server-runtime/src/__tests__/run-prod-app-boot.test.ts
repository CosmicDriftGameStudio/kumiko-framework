// runProdApp up to the point where it would open a connection: boot options, env source,
// Key Manager slots, dry-run modes and the boot error reporter.
import { describe, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { FILE_PROVIDER_CONFIG_KEY } from "@cosmicdrift/kumiko-framework/engine";
import {
  type ComposedEnvSchema,
  composeEnvSchema,
  KumikoBootError,
} from "@cosmicdrift/kumiko-framework/env";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import type { RunProdAppOptions } from "../run-prod-app.ts";
import {
  BOOT_ENV,
  bootProd,
  CIPHERTEXT_KEY_ENV,
  DRY_RUN_ENV,
  encryptedFeature,
  imageFeature,
  keyManagerForEachTest,
  MASTER_KEY,
  makeProbeFeature,
  probeFeature,
  startProd,
  withClearedBootEnv,
} from "./boot-probe-fixture.ts";
import { captureConsoleForEachTest } from "./captured-io.ts";

withClearedBootEnv();
const output = captureConsoleForEachTest();

const logLineWith = (fragment: string): string =>
  output.lines.log.find((line) => line.includes(fragment)) ?? "";
const bootSummary = (): string => logLineWith("boot validation OK");

describe("runProdApp boot options", () => {
  const deliveryFeatures = () => [
    probeFeature,
    createConfigFeature(),
    createTenantFeature(),
    createDeliveryFeature(),
  ];
  const envInventory = (): string =>
    output.lines.log.find((line) => line.startsWith("Env check")) ?? "";
  const inventoryRow = (name: string): string =>
    envInventory()
      .split("\n")
      .find((row) => row.trim().startsWith(`${name} `)) ?? "";

  test("mail mounts channel-email into the validated feature set", async () => {
    const kmsMode = { plaintextReason: "test: boot-options focus, not crypto" };
    const featureCount = (): number => Number(/\((\d+) features/.exec(bootSummary())?.[1]);
    await bootProd({ features: deliveryFeatures(), kmsMode });
    const without = featureCount();
    output.clear();

    await bootProd({ features: deliveryFeatures(), mail: { transport: "inmemory" }, kmsMode });

    expect(featureCount()).toBe(without + 1);
  });

  test('mail "smtp-env" adds its env block without the app composing it', async () => {
    await bootProd({ features: deliveryFeatures(), mail: { transport: "smtp-env" } });

    expect(inventoryRow("SMTP_HOST")).toMatch(/runProdApp\.mail\s+required\s+.*missing/i);
    expect(inventoryRow("SMTP_PASS")).toMatch(/runProdApp\.mail\s+optional/);
    expect(envInventory()).toContain("1 required variable(s) missing");
    expect(bootSummary()).toBe("");
  });

  test('search "meili-env" adds its env block', async () => {
    await bootProd({ features: deliveryFeatures(), search: { provider: "meili-env" } });

    expect(inventoryRow("MEILI_URL")).toMatch(/runProdApp\.search\s+required\s+.*missing/i);
    expect(inventoryRow("MEILI_MASTER_KEY")).toMatch(/runProdApp\.search\s+required/);
  });

  test("an invalid smtp-env value fails the boot dry run", async () => {
    const reported: string[] = [];
    await bootProd(
      {
        features: deliveryFeatures(),
        mail: { transport: "smtp-env" },
        bootErrorReporter: (err) => {
          reported.push(err.format());
        },
      },
      { ...DRY_RUN_ENV, SMTP_HOST: "smtp.example", SMTP_PORT: "not-a-port" },
    );
    expect(reported.join("\n")).toMatch(/SMTP_PORT \(runProdApp\.mail, invalid\)/);
  });

  test('kmsMode "required" without the KMS env aborts, and the boot dry run names the trio', async () => {
    await bootProd({ kmsMode: "required" });
    const table = output.lines.log.join("\n");
    expect(table).toMatch(/PLATFORM_KEK\s+runProdApp\.kmsMode\s+required\s+missing/);
    expect(table).toMatch(/SUBJECT_KEYS_DATABASE_URL\s+runProdApp\.kmsMode\s+required\s+missing/);
    expect(table).toMatch(/KUMIKO_BLIND_INDEX_KEY\s+runProdApp\.kmsMode\s+required\s+missing/);

    await expect(
      bootProd({ kmsMode: "required", bootErrorReporter: () => {} }, BOOT_ENV),
    ).rejects.toThrow(/PLATFORM_KEK/);
  });

  // Untyped callers can still pass the removed option.
  const removedOption: object = { effectiveFeatures: () => new Set<string>() };

  test.each<[string, Partial<RunProdAppOptions>, Record<string, string>, RegExp]>([
    [
      "billing without tier-engine",
      { billing: { stripe: { priceToTier: {} }, defaultTier: "free" } },
      {},
      /createTierEngineFeature/,
    ],
    ["the removed effectiveFeatures option", { ...removedOption }, {}, /featureToggles: true/],
    [
      'fileStorage "auto" in production without S3',
      { fileStorage: { provider: "auto" } },
      { NODE_ENV: "production" },
      /file-foundation/,
    ],
    [
      "seed shortcuts without auth",
      { seeds: { sysadminFromEnv: true } },
      {
        DEMO_SYSADMIN_EMAIL: "sysadmin@example.test",
        DEMO_SYSADMIN_PASSWORD: "sysadmin-password-123456",
      },
      /need `auth`/,
    ],
  ])("%s aborts the boot and names the way out", async (_name, options, env, error) => {
    await expect(bootProd(options, { ...DRY_RUN_ENV, ...env })).rejects.toThrow(error);
  });

  const bootWithImages = (appOverrides?: RunProdAppOptions["appOverrides"]): Promise<void> =>
    bootProd({
      features: [createConfigFeature(), imageFeature],
      allowPlaintextPii: "test: file provider boot gate, not PII crypto",
      ...(appOverrides && { appOverrides }),
    });

  test("a file provider set via appOverrides satisfies the boot gate", async () => {
    await expect(bootWithImages({ [FILE_PROVIDER_CONFIG_KEY]: "s3-env" })).resolves.toBeUndefined();
  });

  test("an image field without file provider in env or appOverrides aborts the boot", async () => {
    await expect(bootWithImages()).rejects.toThrow(
      /file-storage\/provider-env-missing|FILE_STORAGE_PROVIDER/,
    );
  });

  test("validateBootOptions reaches validateBoot: its warning fires only when passed", async () => {
    const roleWarnings = (): string[] =>
      output.lines.warn.filter((line) => line.includes('Access role "anonymous"'));
    await bootProd({ validateBootOptions: { warnOnUniqueAccessRoles: true } });
    expect(roleWarnings().length).toBeGreaterThan(0);

    output.clear();
    await bootProd();
    expect(roleWarnings()).toEqual([]);
  });
});

describe("runProdApp reads the injected envSource, not process.env", () => {
  test("boots although process.env lacks the required vars", async () => {
    const handle = await startProd();
    expect(typeof handle.stop).toBe("function");
    expect(bootSummary()).not.toBe("");
    await handle.stop();
  });

  test("the boot dry run makes no TCP connection to REDIS_URL", async () => {
    // `new Redis(...)` connects eagerly, so a listener notices what a constructor spy could miss.
    let connections = 0;
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          connections += 1;
          socket.end();
        },
        data() {},
      },
    });

    await bootProd({}, { ...DRY_RUN_ENV, REDIS_URL: `redis://127.0.0.1:${listener.port}` });

    // Grace period for a socket attempt that is still on its way.
    await sleep(150);
    listener.stop(true);
    expect(connections).toBe(0);
  });

  test("resolves PORT from envSource", async () => {
    await bootProd({}, { ...DRY_RUN_ENV, PORT: "8123" });
    expect(logLineWith("port 8123")).not.toBe("");
    expect(logLineWith("port 3000")).toBe("");
  });

  test.each<[string, Record<string, string>, number]>([
    ["warns about the shared rate-limit bucket by default", {}, 1],
    ["stays silent with KUMIKO_TRUSTED_PROXY_HOPS", { KUMIKO_TRUSTED_PROXY_HOPS: "1" }, 0],
  ])("%s", async (_name, env, warnings) => {
    await bootProd({}, { ...DRY_RUN_ENV, ...env });
    expect(output.lines.warn.filter((line) => line.includes("rate-limit bucket"))).toHaveLength(
      warnings,
    );
  });
});

// A schema field marked `kms` is decrypted once at boot and the RESOLVED env feeds the
// master-key probe.
describe("runProdApp kms slots", () => {
  const keyManager = keyManagerForEachTest();
  const kmsSlotSchema = (slot: z.ZodString): ComposedEnvSchema => ({
    schema: z.object({ KUMIKO_SECRETS_MASTER_KEY_V1: slot.meta({ kumiko: { kms: true } }) }),
    sources: {},
  });
  const bootEncrypted = (
    env: Record<string, string>,
    options: Partial<RunProdAppOptions> = {},
  ): Promise<void> =>
    bootProd(
      { features: [encryptedFeature], envSchema: kmsSlotSchema(z.string()), ...options },
      { ...DRY_RUN_ENV, ...env },
    );

  test("boots with a master key that exists only as Key Manager ciphertext", async () => {
    await bootEncrypted(CIPHERTEXT_KEY_ENV);
    expect(keyManager.decrypted).toEqual(["Y2lwaGVy"]);
  });

  test("a plaintext master key boots without any Key Manager request", async () => {
    await bootEncrypted({
      KUMIKO_SECRETS_MASTER_KEY_V1: MASTER_KEY,
      KUMIKO_SECRETS_MASTER_KEY_V1_CIPHERTEXT: "Y2lwaGVy",
    });
    expect(keyManager.decrypted).toHaveLength(0);
  });

  test("without plaintext or ciphertext the boot probe still rejects", async () => {
    await expect(bootEncrypted({ KUMIKO_SECRETS_MASTER_KEY_V1: "" })).rejects.toThrow(
      /no usable master key/,
    );
  });

  test("a decrypted slot value that violates the slot's own validator rejects the boot", async () => {
    keyManager.plaintext = "too-short";
    const reported: unknown[] = [];
    await expect(
      bootEncrypted(CIPHERTEXT_KEY_ENV, {
        envSchema: kmsSlotSchema(z.string().regex(/^[A-Za-z0-9+/=]{44}$/)),
        bootErrorReporter: (err) => reported.push(err),
      }),
    ).rejects.toThrow(/KUMIKO_SECRETS_MASTER_KEY_V1/);
    expect(reported).toHaveLength(1);
  });
});

describe("runProdApp dry-run modes and bootErrorReporter", () => {
  const dryRunProbe = makeProbeFeature({
    name: "dry-run-probe",
    table: "dry_run_probe",
    extraSetup: (r) => {
      r.envSchema(z.object({ DRY_RUN_PROBE: z.string().optional().describe("probe var") }));
    },
  });
  const probeOptions = {
    features: [dryRunProbe],
    envSchema: composeEnvSchema({ features: [dryRunProbe] }),
  };
  const mustHaveSchema = composeEnvSchema({
    features: [],
    extend: z.object({ MUST_HAVE: z.string().describe("required for test") }),
  });

  test("KUMIKO_DRY_RUN_ENV=human prints the env table and answers requests with 503", async () => {
    const handle = await startProd(probeOptions, { KUMIKO_DRY_RUN_ENV: "human" });

    expect(logLineWith("DRY_RUN_PROBE")).not.toBe("");
    const res = await handle.fetch(new Request("http://test/"));
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("dry-run");
    await handle.stop();
  });

  test("KUMIKO_DRY_RUN_ENV=json prints the variables with their feature", async () => {
    await bootProd(probeOptions, { KUMIKO_DRY_RUN_ENV: "json" });

    const jsonLine = output.lines.log.find((line) => line.trimStart().startsWith("{")) ?? "";
    expect(JSON.parse(jsonLine).optional).toContainEqual(
      expect.objectContaining({ name: "DRY_RUN_PROBE", feature: "dry-run-probe" }),
    );
  });

  test("an unrecognized KUMIKO_DRY_RUN_ENV warns, then boots into the env check", async () => {
    await expect(
      bootProd(
        {
          envSchema: mustHaveSchema,
          bootErrorReporter: (err) => {
            throw err;
          },
        },
        { KUMIKO_DRY_RUN_ENV: "not-a-real-mode" },
      ),
    ).rejects.toBeInstanceOf(KumikoBootError);
    const warning = output.lines.warn.find((line) =>
      line.includes('KUMIKO_DRY_RUN_ENV="not-a-real-mode"'),
    );
    expect(warning).toContain("unrecognized");
  });

  test("bootErrorReporter receives the KumikoBootError instead of process.exit", async () => {
    let reported: KumikoBootError | undefined;
    await expect(
      bootProd(
        {
          envSchema: mustHaveSchema,
          bootErrorReporter: (err) => {
            reported = err;
            throw err;
          },
        },
        { DATABASE_URL: "postgres://x", REDIS_URL: "redis://x" },
      ),
    ).rejects.toBeInstanceOf(KumikoBootError);
    expect(reported).toBeInstanceOf(KumikoBootError);
    expect(reported?.errors.map((error) => error.name)).toContain("MUST_HAVE");
  });
});
