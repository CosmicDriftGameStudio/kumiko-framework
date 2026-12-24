import { expect, test } from "bun:test";
import { withBootValidatorFixture, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { validateBoot } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  FILE_PROVIDER_CONFIG_KEY,
  FILE_STORAGE_PROVIDER_BOOT_SENTINEL,
} from "../../extension-names.ts";
import { createEntity } from "../../factories.ts";

const withField = (type: "file" | "image") => [
  defineFeature("a", (r) => {
    r.entity(createEntity({ name: "doc", fields: { upload: { type } } }));
  }),
];
const required = /FILE_STORAGE_PROVIDER.*required/i;

test("without options the gate reads FILE_STORAGE_PROVIDER from process.env", async () => {
  await withEnv({ FILE_STORAGE_PROVIDER: undefined }, () => {
    expect(() => validateBoot(withField("file"))).toThrow(required);
  });
  await withEnv({ FILE_STORAGE_PROVIDER: "local" }, () => {
    expect(() => validateBoot(withField("image"))).not.toThrow();
  });
});

type Options = Parameters<typeof validateBootRaw>[1];
const override = (provider: string): Options => ({
  env: {},
  configOverrides: { [FILE_PROVIDER_CONFIG_KEY]: provider },
});

test.each<[string, Options, boolean]>([
  ["an injected env", { env: { FILE_STORAGE_PROVIDER: "s3-env" } }, true],
  ["an empty injected env", { env: {} }, false],
  ["a config override naming a provider", override("s3-env"), true],
  ["an empty config override", override(""), false],
  ["the boot sentinel as config override", override(FILE_STORAGE_PROVIDER_BOOT_SENTINEL), false],
  ["no config override at all", { env: {}, configOverrides: {} }, false],
])("%s decides the gate", async (_name, options, boots) => {
  await withEnv({ FILE_STORAGE_PROVIDER: undefined }, () => {
    const boot = expect(() =>
      validateBootRaw(withBootValidatorFixture(withField("image")), options),
    );
    if (boots) boot.not.toThrow();
    else boot.toThrow(required);
  });
});
