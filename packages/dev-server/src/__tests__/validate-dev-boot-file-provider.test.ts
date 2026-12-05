import { expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createEntity,
  defineFeature,
  FILE_PROVIDER_CONFIG_KEY,
} from "@cosmicdrift/kumiko-framework/engine";
import type { RunDevAppOptions } from "../run-dev-app.ts";
import { resolveDevBootConfig, validateDevBoot } from "../run-dev-app-config.ts";

const imageFeature = defineFeature("gallery-app", (r) => {
  r.entity(
    createEntity({
      name: "photo",
      table: "Photos",
      fields: { image: { type: "image", personal: false, reason: "is_business_data" } },
    }),
  );
});

async function validateWith(appOverrides: RunDevAppOptions["appOverrides"]): Promise<void> {
  const options: RunDevAppOptions = {
    features: [createConfigFeature(), imageFeature],
    envSource: {},
    validateBootOptions: { env: {} },
    ...(appOverrides && { appOverrides }),
  };
  const bootFailure = { release: undefined };
  const config = await resolveDevBootConfig(options, bootFailure);
  try {
    validateDevBoot(options, config);
  } finally {
    await config.wiring.kms.close();
  }
}

test("validateDevBoot: a file provider set via appOverrides satisfies the boot gate", async () => {
  await expect(validateWith({ [FILE_PROVIDER_CONFIG_KEY]: "s3-env" })).resolves.toBeUndefined();
});

test("validateDevBoot: without env or override the boot gate rejects", async () => {
  await expect(validateWith(undefined)).rejects.toThrow(/FILE_STORAGE_PROVIDER/);
});
