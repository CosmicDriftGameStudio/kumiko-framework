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

const withFileField = (field: string, type: "file" | "image") => [
  defineFeature("a", (r) => {
    r.entity(createEntity({ name: "doc", table: "Docs", fields: { [field]: { type } } }));
  }),
];
const required = /FILE_STORAGE_PROVIDER.*required/i;

test("throws when file fields exist but FILE_STORAGE_PROVIDER not set", async () => {
  await withEnv({ FILE_STORAGE_PROVIDER: undefined }, () => {
    expect(() => validateBoot(withFileField("contract", "file"))).toThrow(required);
  });
});

test("passes when file fields exist and FILE_STORAGE_PROVIDER is set", async () => {
  await withEnv({ FILE_STORAGE_PROVIDER: "local" }, () => {
    expect(() => validateBoot(withFileField("photo", "image"))).not.toThrow();
  });
});

test("file-storage gate reads the injected env option, not process.env", async () => {
  await withEnv({ FILE_STORAGE_PROVIDER: undefined }, () => {
    const fixtured = withBootValidatorFixture(withFileField("photo", "image"));
    expect(() =>
      validateBootRaw(fixtured, { env: { FILE_STORAGE_PROVIDER: "s3-env" } }),
    ).not.toThrow();
    expect(() => validateBootRaw(fixtured, { env: {} })).toThrow(required);
  });
});

test("file-storage gate accepts a provider override of the config key, not the sentinel or empty", async () => {
  await withEnv({ FILE_STORAGE_PROVIDER: undefined }, () => {
    const fixtured = withBootValidatorFixture(withFileField("photo", "image"));
    const boot = (configOverrides: Record<string, string>) => () =>
      validateBootRaw(fixtured, { env: {}, configOverrides });
    const override = (value: string) => boot({ [FILE_PROVIDER_CONFIG_KEY]: value });

    expect(override("s3-env")).not.toThrow();
    expect(override("")).toThrow(required);
    expect(override(FILE_STORAGE_PROVIDER_BOOT_SENTINEL)).toThrow(required);
    expect(boot({})).toThrow(required);
  });
});
