import { describe, expect, test } from "bun:test";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createStoreEngine } from "../payments.ts";
import type { StoreSettings } from "../settings.ts";
import { assertStoreSettingsMatchAppJson } from "../testing.ts";
import { CATALOG, SETTINGS } from "./fakes.ts";

const start = (settings: StoreSettings) => () =>
  createStoreEngine({ settings, catalog: CATALOG, tenantId: testTenantId(1) });

const apple = { bundleId: "com.example.game", appAppleId: 123 };

describe("store settings at start", () => {
  test("half-set Apple API credentials name what is missing, never a value", () => {
    const settings = {
      apple: { ...apple, api: { keyId: "secret-key-id", issuerId: undefined, privateKey: "" } },
      acceptSandbox: false,
    };
    expect(start(settings)).toThrow("missing apple.api.issuerId, apple.api.privateKey");
    expect(start(settings)).not.toThrow("secret-key-id");
  });

  test("settings given as a function are read and checked at start, not before", () => {
    let reads = 0;
    const store = createStoreEngine({
      catalog: CATALOG,
      tenantId: testTenantId(1),
      settings: () => {
        reads += 1;
        const api = { keyId: "k", issuerId: undefined, privateKey: "p" };
        return { apple: { ...apple, api }, acceptSandbox: false };
      },
    });
    expect(reads).toBe(0);
    expect(() => store.checkStartSettings()).toThrow("missing apple.api.issuerId");
  });

  test("starts without any Apple API credentials", () => {
    const api = { keyId: undefined, issuerId: undefined, privateKey: undefined };
    expect(start({ apple: { ...apple, api }, acceptSandbox: false })).not.toThrow();
  });

  test.each(["not json", "{}", '{"client_email":"a@example.com"}'])(
    "refuses the service account %s",
    (serviceAccountJson) => {
      const google = { packageName: "com.example.game", serviceAccountJson };
      expect(start({ google, acceptSandbox: false })).toThrow("serviceAccountJson");
    },
  );

  test("refuses an app id that did not parse", () => {
    const settings = { apple: { ...apple, appAppleId: Number.NaN }, acceptSandbox: false };
    expect(start(settings)).toThrow("appAppleId");
  });

  test("refuses a missing decision on test purchases", () => {
    // @ts-expect-error acceptSandbox has no default
    const settings: StoreSettings = { apple };
    expect(start(settings)).toThrow("acceptSandbox");
  });
});

describe("assertStoreSettingsMatchAppJson", () => {
  const app = {
    ios: { bundleIdentifier: "com.example.game" },
    android: { package: "com.example.game" },
  };

  test("accepts matching ids with and without the expo wrapper", () => {
    expect(() => assertStoreSettingsMatchAppJson(SETTINGS, app)).not.toThrow();
    expect(() => assertStoreSettingsMatchAppJson(SETTINGS, { expo: app })).not.toThrow();
  });

  test("names every id that differs or is missing", () => {
    const wrong = { expo: { android: { package: "com.example.other" } } };
    expect(() => assertStoreSettingsMatchAppJson(SETTINGS, wrong)).toThrow(
      /apple\.bundleId.*missing; google\.packageName.*com\.example\.other/,
    );
  });
});
