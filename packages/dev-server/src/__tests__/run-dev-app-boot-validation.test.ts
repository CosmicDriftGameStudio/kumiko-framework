// runDevApp runs the boot validator of runProdApp. Otherwise mistakes such as a navigate target
// that does not exist pass in the dev server and only crash the production pod.

import { describe, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createEntity,
  createTextField,
  defineFeature,
  FILE_PROVIDER_CONFIG_KEY,
} from "@cosmicdrift/kumiko-framework/engine";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { type RunDevAppOptions, runDevApp } from "../run-dev-app.ts";
import { resolveDevBootConfig, validateDevBoot } from "../run-dev-app-config.ts";

test("an unresolvable navigate target rejects the boot before a port is bound", async () => {
  const shop = defineFeature("shop", (r) => {
    r.entity(
      createEntity({
        name: "product",
        fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    r.screen({
      id: "product-list",
      type: "entityList",
      entity: "product",
      columns: ["name"],
      rowActions: [{ kind: "navigate", id: "edit", label: "actions.edit", screen: "ghost-screen" }],
    });
  });
  await expect(runDevApp({ features: [shop] })).rejects.toThrow(
    /navigate-target "ghost-screen" does not resolve/,
  );
});

test("validateBootOptions.env is the environment the boot validator sees", async () => {
  const docs = defineFeature("docs", (r) => {
    r.entity(
      createEntity({ name: "doc", table: "dev_boot_docs", fields: { contract: { type: "file" } } }),
    );
  });
  // process.env has a file provider, so only the option's own (empty) env can make it throw.
  await withEnv({ FILE_STORAGE_PROVIDER: "local" }, () =>
    expect(
      runDevApp({ features: [docs], port: 0, validateBootOptions: { env: {} } }),
    ).rejects.toThrow(/FILE_STORAGE_PROVIDER.*required/),
  );
});

describe("validateDevBoot with an image field and no file provider in the environment", () => {
  const gallery = defineFeature("gallery-app", (r) => {
    r.entity(
      createEntity({
        name: "photo",
        table: "Photos",
        fields: { image: { type: "image", personal: false, reason: "is_business_data" } },
      }),
    );
  });

  async function validateWith(overrides: Pick<RunDevAppOptions, "appOverrides">): Promise<void> {
    const options: RunDevAppOptions = {
      features: [createConfigFeature(), gallery],
      envSource: {},
      validateBootOptions: { env: {} },
      ...overrides,
    };
    const config = await resolveDevBootConfig(options, { release: undefined });
    try {
      validateDevBoot(options, config);
    } finally {
      await config.wiring.kms.close();
    }
  }

  test("a provider set via appOverrides satisfies the boot gate", async () => {
    const appOverrides = { [FILE_PROVIDER_CONFIG_KEY]: "s3-env" };
    await expect(validateWith({ appOverrides })).resolves.toBeUndefined();
  });

  test("without env or override the boot gate rejects", async () => {
    await expect(validateWith({})).rejects.toThrow(/FILE_STORAGE_PROVIDER/);
  });
});
