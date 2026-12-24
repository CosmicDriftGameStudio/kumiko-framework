// KUMIKO_DRY_RUN_ENV=boot runs the whole wiring check and stops before any
// DB/Redis connection, so the stack requirements are checked without infra.

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { type RunProdAppOptions, runProdApp } from "@cosmicdrift/kumiko-server-runtime";
import {
  composeAuthStack,
  composeFileStack,
  composeGdprStack,
  composeIdentityStack,
  composeMailStack,
  composeOpsStack,
  composePagesStack,
  composeRendererStack,
  composeSaasStack,
  composeSecurityStack,
  composeUserDataRightsStack,
} from "../compose-stacks";

const BOOT_ENV: Readonly<Record<string, string>> = {
  DATABASE_URL: "postgres://stack:stack@127.0.0.1:1/stack",
  REDIS_URL: "redis://127.0.0.1:1",
  JWT_SECRET: "s".repeat(32),
  KUMIKO_DRY_RUN_ENV: "boot",
  NODE_ENV: "production",
};

const TIERS = {
  defaultTier: "free",
  tierMap: { free: { features: [], caps: {} } },
} as const;

type BootOptionOverrides = Omit<RunProdAppOptions, "features" | "envSchema">;

async function bootValidate(
  features: readonly FeatureDefinition[],
  overrides: BootOptionOverrides = {},
): Promise<void> {
  const handle = await runProdApp({
    features: [...features],
    envSchema: composeEnvSchema({ features: [] }),
    autoListen: false,
    migrations: false,
    envSource: { ...BOOT_ENV },
    ...overrides,
  });
  await handle.stop();
}

describe("stack boot requirements", () => {
  let logSpy: ReturnType<typeof spyOn>;
  let warnSpy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    logSpy = spyOn(console, "log").mockImplementation(() => {});
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
  });

  const DEV_BOOT: BootOptionOverrides = { envSource: { ...BOOT_ENV, NODE_ENV: "development" } };
  const kms = new InMemoryKmsAdapter();

  test.each<[string, string, () => readonly FeatureDefinition[], BootOptionOverrides]>([
    ["composeMailStack", "mail", () => composeMailStack({ transports: ["smtp"] }), {}],
    ["composeFileStack", "fileStorage", () => composeFileStack(), {}],
    ["composeGdprStack", "kmsMode", () => composeGdprStack(), DEV_BOOT],
    ["composeGdprStack", "mail", () => composeGdprStack({ selfService: {} }), { kms }],
    ["composeUserDataRightsStack", "mail", () => composeUserDataRightsStack(), {}],
    ["composeSecurityStack", "kmsMode", () => composeSecurityStack(), DEV_BOOT],
    ["composeSecurityStack", "rateLimit", () => composeSecurityStack(), { kms, rateLimit: false }],
  ])("%s without `%s` names the stack and the option", async (stack, option, features, boot) => {
    await expect(bootValidate(features(), boot)).rejects.toThrow(
      `${stack} needs the boot option \`${option}\``,
    );
  });

  test("the production default kmsMode satisfies the composeGdprStack requirement", async () => {
    await expect(bootValidate(composeGdprStack())).resolves.toBeUndefined();
  });

  const reportedBootValidationOk = (): boolean =>
    logSpy.mock.calls.some((call: unknown[]) => String(call[0]).includes("boot validation OK"));

  // user and tenant carry PII, so the PII boot gate needs a KMS decision.
  const PII_KMS: BootOptionOverrides = {
    kms,
    blindIndexKey: Buffer.alloc(32, 7).toString("base64"),
  };

  // A lone stack still needs its peers to pass the boot validator.
  const corePeers = (): readonly FeatureDefinition[] => [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
  ];

  test.each<[string, () => readonly FeatureDefinition[]]>([
    ["composeRendererStack", () => composeRendererStack()],
    ["composePagesStack", () => [createTemplateResolverFeature(), ...composePagesStack()]],
    ["composeOpsStack", () => composeOpsStack()],
    ["composeIdentityStack", () => composeIdentityStack()],
    ["composeAuthStack", () => composeAuthStack()],
  ])("%s needs no boot option", async (_stack, features) => {
    await expect(bootValidate([...corePeers(), ...features()], PII_KMS)).resolves.toBeUndefined();
    expect(reportedBootValidationOk()).toBe(true);
  });

  test("composeSaasStack stripe without `billing` only warns at boot", async () => {
    await expect(
      bootValidate(
        [
          ...corePeers(),
          ...composeGdprStack({ tenantLifecycle: true }),
          ...composeSaasStack({ billing: "stripe", tiers: TIERS }),
        ],
        PII_KMS,
      ),
    ).resolves.toBeUndefined();
    const warned = warnSpy.mock.calls.some((call: unknown[]) =>
      String(call[0]).includes("composeSaasStack needs the boot option `billing`"),
    );
    expect(warned).toBe(true);
  });

  test("the low-level paths satisfy the requirements", async () => {
    await expect(
      bootValidate(
        [
          ...corePeers(),
          createDeliveryFeature(),
          ...composeMailStack({ transports: ["inmemory"] }),
          createChannelEmailFeature({
            transport: createInMemoryTransport(),
            resolveEmail: async () => "unused@test.local",
          }),
          ...composeFileStack({ providers: ["inmemory"] }),
          ...composeGdprStack(),
        ],
        PII_KMS,
      ),
    ).resolves.toBeUndefined();
    expect(reportedBootValidationOk()).toBe(true);
  });
});
