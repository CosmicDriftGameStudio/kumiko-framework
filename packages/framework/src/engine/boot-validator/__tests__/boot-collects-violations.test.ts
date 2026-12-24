import { describe, expect, test } from "bun:test";
import { listScreen, stubWrite, textEntity, violationsOf } from "../../__tests__/boot-fixtures.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity } from "../../factories.ts";
import { validateNavBootSubset } from "../index.ts";

const danglingNav = (featureName: string) =>
  defineFeature(featureName, (r) => {
    r.nav({ id: "home", label: "Home", screen: `${featureName}:screen:missing` });
  });

const failingBootCheck = (featureName: string, text: string) =>
  defineFeature(featureName, (r) => {
    r.bootCheck(() => {
      throw new Error(text);
    });
  });

const exposingSharedApi = (featureName: string) =>
  defineFeature(featureName, (r) => r.exposesApi("shared.api"));

describe("validateBoot collects violations", () => {
  test("violations of phases 2, 3 and 4 arrive as one error", () => {
    const fields = { contract: { type: "file" } } as const;
    const features = [
      danglingNav("alpha"),
      danglingNav("beta"),
      failingBootCheck("gamma", "gamma invariant broken"),
      defineFeature("docs", (r) => {
        r.entity(createEntity({ name: "doc", table: "Docs", fields }));
      }),
    ];
    const envWithoutFileProvider = {};
    const boot = () => validateBoot(features, { env: envWithoutFileProvider });

    const violations = violationsOf(boot);
    expect(violations.map((v) => [v.check, v.feature, v.ruleId])).toEqual([
      ["validateNavs", "alpha", "nav/screen-unregistered"],
      ["validateNavs", "beta", "nav/screen-unregistered"],
      ["runFeatureBootCheck", "gamma", "boot-check/failed"],
      ["fileStorageProvider", undefined, "file-storage/provider-env-missing"],
    ]);
    for (const part of [
      ...violations.map((v) => v.message),
      "Boot validation failed: 4 violations",
      "alpha:screen:missing",
      "[Feature gamma] r.bootCheck failed: gamma invariant broken",
      "FILE_STORAGE_PROVIDER",
    ]) {
      expect(boot).toThrow(part);
    }
  });

  test("a preSave wiring violation is reported once, not again by the registry build", () => {
    const ext = defineFeature("cap-ext", (r) => {
      r.extendsRegistrar("credit-cap", { hooks: { preSave: async (changes) => changes } });
    });
    const consumer = defineFeature("money-horse", (r) => {
      r.requires({ features: ["cap-ext"] });
      r.entity(textEntity("credit", ["name"], "Credits"));
      r.applyExtension({ name: "credit-cap", entity: "credit" });
    });
    const messages = violationsOf(() => validateBoot([ext, consumer])).map((v) => v.message);
    expect(messages.filter((m) => /no write handler is entity-mapped/i.test(m))).toHaveLength(1);
  });

  test("a single violation still carries the header", () => {
    expect(() => validateBoot([danglingNav("alpha")])).toThrow(
      /^Boot validation failed: 1 violation\n- \[nav\/screen-unregistered\]/,
    );
  });

  test("two failing bootChecks in two features are both reported with their prefix", () => {
    const features = [failingBootCheck("one", "first"), failingBootCheck("two", "second")];
    expect(violationsOf(() => validateBoot(features)).map((v) => [v.feature, v.message])).toEqual([
      ["one", "[Feature one] r.bootCheck failed: first"],
      ["two", "[Feature two] r.bootCheck failed: second"],
    ]);
  });

  test("a structural violation aborts before later phases", () => {
    const features = [exposingSharedApi("one"), exposingSharedApi("two"), danglingNav("alpha")];
    const violations = violationsOf(() => validateBoot(features));
    expect(violations.map((v) => v.check)).toEqual(["collectExposedApis"]);
    expect(violations[0]?.message).toContain('Cross-feature API "shared.api"');
  });

  test("a wiring violation suppresses validateScreens for the same feature only", () => {
    const wired = defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name"]));
      const sync = {
        kind: "writeHandler",
        id: "sync",
        label: "actions.sync",
        handler: "shop:write:sync",
        payload: Object.assign(() => ({}), { pick: ["name"] }),
      } as const;
      r.screen(listScreen("product-list", "product", ["nonexistent"], { rowActions: [sync] }));
      r.writeHandler(stubWrite("sync", { access: { roles: ["Admin"] }, data: null }));
    });
    const checks = violationsOf(() => validateBoot([wired]))
      .filter((v) => v.feature === "shop")
      .map((v) => v.check);
    expect(checks).toContain("validateActionWiring");
    expect(checks).not.toContain("validateScreens");
  });
});

test("validateNavBootSubset reports the nav errors of two features", () => {
  const boot = () => validateNavBootSubset([danglingNav("alpha"), danglingNav("beta")]);
  expect(violationsOf(boot).map((v) => [v.check, v.feature])).toEqual([
    ["validateNavs", "alpha"],
    ["validateNavs", "beta"],
  ]);
});
