// The worker's boot-mode validation reads the file provider from appOverrides like runProdApp does.

import { describe, expect, spyOn, test } from "bun:test";
import {
  createEntity,
  defineFeature,
  FILE_PROVIDER_CONFIG_KEY,
} from "@cosmicdrift/kumiko-framework/engine";
import { type RunWorkerAppOptions, runWorkerApp } from "../run-worker-app.ts";
import { withClearedBootEnv } from "./boot-probe-fixture.ts";

const imageFeature = defineFeature("gallery-app", (r) => {
  r.entity(
    createEntity({
      name: "photo",
      table: "Photos",
      fields: { image: { type: "image", personal: false, reason: "is_business_data" } },
    }),
  );
});

function bootMode(appOverrides: RunWorkerAppOptions["appOverrides"]): Promise<unknown> {
  return runWorkerApp({
    features: [imageFeature],
    migrations: false,
    ...(appOverrides && { appOverrides }),
    envSource: {
      DATABASE_URL: "postgres://127.0.0.1:1/smoke",
      REDIS_URL: "redis://127.0.0.1:1",
      JWT_SECRET: "test-worker-secret-32-chars-minimum!!",
      KUMIKO_DRY_RUN_ENV: "boot",
    },
  });
}

describe("runWorkerApp file provider via appOverrides", () => {
  withClearedBootEnv();

  test("an override of the file provider config key satisfies the boot gate", async () => {
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      await expect(bootMode({ [FILE_PROVIDER_CONFIG_KEY]: "s3-env" })).resolves.toBeDefined();
    } finally {
      log.mockRestore();
    }
  });

  test("without env or override the boot gate rejects", async () => {
    await expect(bootMode(undefined)).rejects.toThrow(
      /file-storage\/provider-env-missing|FILE_STORAGE_PROVIDER/,
    );
  });
});
