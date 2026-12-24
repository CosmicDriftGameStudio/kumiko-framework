// Stage for the tests that boot runProdApp or runWorkerApp without Postgres/Redis:
// KUMIKO_DRY_RUN_ENV=boot validates wiring and registry, then exits before any connection,
// and BOOT_ENV points at an unreachable port so a premature connection cannot succeed.
import { afterEach, beforeEach } from "bun:test";
import {
  createBooleanField,
  createEntity,
  createTextField,
  defineFeature,
  type FeatureDefinition,
  type FeatureRegistrar,
} from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { withEnvForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { type ProdAppHandle, type RunProdAppOptions, runProdApp } from "../run-prod-app.ts";
import { type RunWorkerAppOptions, runWorkerApp, type WorkerAppHandle } from "../run-worker-app.ts";

// Tests that touch a real database pass their own table name, so two files never share a table.
export function makeProbeFeature(opts: {
  readonly name: string;
  readonly table: string;
  readonly extraSetup?: (r: FeatureRegistrar<string>) => void;
}): FeatureDefinition {
  const probeEntity = createEntity({
    name: "widget",
    fields: {
      name: createTextField({ personal: false, reason: "test_fixture", required: true }),
      active: createBooleanField({ default: true }),
    },
    table: opts.table,
  });
  return defineFeature(opts.name, (r) => {
    r.entity(probeEntity);
    opts.extraSetup?.(r);
    r.queryHandler({
      name: "ping",
      schema: z.object({}),
      access: { roles: ["anonymous"] },
      rateLimit: { per: "ip+handler", limit: 60, windowSeconds: 60 },
      handler: async () => ({ pong: true }),
    });
  });
}

export const probeFeature = makeProbeFeature({ name: "boot-probe", table: "boot_probe" });

// Its encrypted field makes the boot demand a usable master key.
export const encryptedFeature = defineFeature("encrypted-probe", (r) => {
  r.entity(
    createEntity({
      name: "note",
      table: "encrypted_probe_note",
      fields: {
        body: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
      },
    }),
  );
});

// Its image field makes the boot demand a file provider.
export const imageFeature = defineFeature("gallery-app", (r) => {
  r.entity(
    createEntity({
      name: "photo",
      table: "Photos",
      fields: { image: { type: "image", personal: false, reason: "is_business_data" } },
    }),
  );
});

export const BOOT_ENV = {
  DATABASE_URL: "postgres://smoke:smoke@127.0.0.1:1/smoke",
  REDIS_URL: "redis://127.0.0.1:1",
  JWT_SECRET: "smokesmokesmokesmokesmokesmokesmokesmoke",
} as const;

export const DRY_RUN_ENV = { ...BOOT_ENV, KUMIKO_DRY_RUN_ENV: "boot" } as const;

// The real process.env must neither satisfy a required variable nor mask an "envSource wins" case.
export function withClearedBootEnv(): void {
  withEnvForEachTest({
    DATABASE_URL: undefined,
    REDIS_URL: undefined,
    JWT_SECRET: undefined,
    PORT: undefined,
  });
}

export function startProd(
  options: Partial<RunProdAppOptions> = {},
  envSource: Record<string, string> = DRY_RUN_ENV,
): Promise<ProdAppHandle> {
  return runProdApp({
    features: [probeFeature],
    envSchema: composeEnvSchema({ features: [] }),
    autoListen: false,
    migrations: false,
    envSource: { ...envSource },
    ...options,
  });
}

export function startWorker(
  options: Partial<RunWorkerAppOptions> = {},
  envSource: Record<string, string> = DRY_RUN_ENV,
): Promise<WorkerAppHandle> {
  return runWorkerApp({
    features: [probeFeature],
    migrations: false,
    envSource: { ...envSource },
    ...options,
  });
}

export async function bootProd(...args: Parameters<typeof startProd>): Promise<void> {
  const handle = await startProd(...args);
  await handle.stop();
}

export async function bootWorker(...args: Parameters<typeof startWorker>): Promise<void> {
  const handle = await startWorker(...args);
  await handle.stop();
}

export const MASTER_KEY = Buffer.alloc(32, 7).toString("base64");

// A master key that exists only as Key Manager ciphertext.
export const CIPHERTEXT_KEY_ENV = {
  KUMIKO_SECRETS_MASTER_KEY_V1_CIPHERTEXT: "Y2lwaGVy",
  PLATFORM_KEK_KMS_KEY_ID: "key-1",
  PLATFORM_KEK_KMS_TOKEN: "token",
} as const;

export interface KeyManagerStandIn {
  readonly decrypted: string[];
  plaintext: string;
}

// Answers every fetch as the Key Manager and records the ciphertexts it was asked to decrypt.
export function keyManagerForEachTest(): KeyManagerStandIn {
  const keyManager: KeyManagerStandIn = { decrypted: [], plaintext: MASTER_KEY };
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    keyManager.decrypted.length = 0;
    keyManager.plaintext = MASTER_KEY;
    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      keyManager.decrypted.push(JSON.parse(String(init?.body)).ciphertext);
      return new Response(JSON.stringify({ plaintext: keyManager.plaintext }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });
  return keyManager;
}
