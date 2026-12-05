import { expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createEntity,
  defineFeature,
  FILE_PROVIDER_CONFIG_KEY,
} from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import type { RunProdAppOptions } from "../run-prod-app.ts";
import { composeProdFeatures, resolveProdBootConfig } from "../run-prod-app-config.ts";

const imageFeature = defineFeature("gallery-app", (r) => {
  r.entity(
    createEntity({
      name: "photo",
      table: "Photos",
      fields: { image: { type: "image", personal: false, reason: "is_business_data" } },
    }),
  );
});

const silentLogger: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLogger,
};

async function composeWith(appOverrides: RunProdAppOptions["appOverrides"]): Promise<void> {
  const options: RunProdAppOptions = {
    rowLevelSecurity: "off",
    features: [createConfigFeature(), imageFeature],
    allowPlaintextPii: "test: file provider boot gate, not PII crypto",
    envSchema: composeEnvSchema({ features: [] }),
    ...(appOverrides && { appOverrides }),
  };
  const log = silentLogger;
  const config = await resolveProdBootConfig(
    options,
    {
      DATABASE_URL: "postgres://localhost:5432/unused",
      REDIS_URL: "redis://localhost:6379",
      JWT_SECRET: "test-runprod-secret-32-chars-min!!",
    },
    log,
    () => {},
  );
  try {
    composeProdFeatures(options, config, log);
  } finally {
    await config.bootKms.close();
  }
}

test("composeProdFeatures: a file provider set via appOverrides satisfies the boot gate", async () => {
  await expect(composeWith({ [FILE_PROVIDER_CONFIG_KEY]: "s3-env" })).resolves.toBeUndefined();
});

test("composeProdFeatures: without env or override the boot gate rejects", async () => {
  await expect(composeWith(undefined)).rejects.toThrow(
    /file-storage\/provider-env-missing|FILE_STORAGE_PROVIDER/,
  );
});
