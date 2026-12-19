import { describe, expect, test } from "bun:test";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { createRegistry, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import type { MasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { buildBootExtraContext } from "../run-prod-app.ts";

// Pins runProdApp's framework-default-provider autowire (buildBootExtraContext):
// textContent unconditional, secrets feature-gated, KEK-env trap avoided, the
// money-horse regression (no secrets feature → no forced KEK → no throw), and
// the delivery _notifyFactory wiring that makes ctx.notify work in prod (only
// test-wired before — runProdApp/runDevApp call THIS, not createDeliveryTestContext).

// db is never touched at construction time — createTextContentApi /
// createSecretsContext only store the handle and query lazily. A bare stub
// keeps this a fast unit test (no Postgres) instead of a full boot.
const fakeDb = {} as unknown as DbConnection;
const registry = createRegistry([]);
const KEK = Buffer.alloc(32, 7).toString("base64");

const otherFeature = defineFeature("widgets", () => {});

describe("buildBootExtraContext — framework-default provider autowire", () => {
  test("templateResolver is wired unconditionally (no secrets feature, no auth)", () => {
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [otherFeature],
      envSource: {},
      registry,
      hasAuth: false,
    });
    expect(typeof (ctx["templateResolver"] as { findExact?: unknown }).findExact).toBe("function");
    expect(ctx["secrets"]).toBeUndefined();
    expect(ctx["configResolver"]).toBeUndefined();
    expect(ctx["_notifyFactory"]).toBeUndefined();
  });

  test("delivery feature mounted → _notifyFactory and _deliveryAttemptLogFactory wired (ctx.notify and the test mail log work in prod)", () => {
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [createDeliveryFeature()],
      envSource: {},
      registry,
      hasAuth: false,
    });
    expect(typeof ctx["_notifyFactory"]).toBe("function");
    expect(typeof ctx["_deliveryAttemptLogFactory"]).toBe("function");
  });

  test("deliveryMaxPerHour must be a positive whole number and needs Redis", () => {
    const boot = (deliveryMaxPerHour: number) =>
      buildBootExtraContext({
        db: fakeDb,
        features: [createDeliveryFeature()],
        envSource: {},
        registry,
        hasAuth: false,
        deliveryMaxPerHour,
      });
    expect(() => boot(0)).toThrow(/deliveryMaxPerHour must be a positive whole number/);
    expect(() => boot(2.5)).toThrow(/deliveryMaxPerHour must be a positive whole number/);
    expect(() => boot(100)).toThrow(/deliveryMaxPerHour needs Redis/);
  });

  test("deliveryMaxPerHour without the delivery feature aborts instead of being dropped", () => {
    expect(() =>
      buildBootExtraContext({
        db: fakeDb,
        features: [otherFeature],
        envSource: {},
        registry,
        hasAuth: false,
        deliveryMaxPerHour: 100,
      }),
    ).toThrow(/deliveryMaxPerHour needs the delivery feature/);
  });

  test("appOverrides without auth or delivery feature aborts instead of being dropped", () => {
    expect(() =>
      buildBootExtraContext({
        db: fakeDb,
        features: [otherFeature],
        envSource: {},
        registry,
        hasAuth: false,
        appOverrides: { "widgets:config:name": "x" },
      }),
    ).toThrow(/appOverrides needs `auth` or a delivery feature/);
  });

  test("no delivery feature → _notifyFactory not wired", () => {
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [otherFeature],
      envSource: {},
      registry,
      hasAuth: false,
    });
    expect(ctx["_notifyFactory"]).toBeUndefined();
    expect(ctx["_deliveryAttemptLogFactory"]).toBeUndefined();
  });

  test("secrets feature mounted + valid KEK env → ctx.secrets wired", () => {
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [createSecretsFeature()],
      envSource: {
        KUMIKO_SECRETS_MASTER_KEY_V1: KEK,
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
      registry,
      hasAuth: false,
    });
    const secrets = ctx["secrets"] as {
      get?: unknown;
      set?: unknown;
      has?: unknown;
      delete?: unknown;
    };
    expect(typeof secrets.get).toBe("function");
    expect(typeof secrets.set).toBe("function");
  });

  test("secrets feature mounted, only V1 set (no CURRENT_VERSION) → wired (default '1')", () => {
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [createSecretsFeature()],
      envSource: { KUMIKO_SECRETS_MASTER_KEY_V1: KEK },
      registry,
      hasAuth: false,
    });
    expect(ctx["secrets"]).toBeDefined();
  });

  test("secrets feature mounted but NO KEK + no override → skipped, no throw (dev DEV_KEY path)", () => {
    // dev wires its own DEV_KEY secrets explicitly; the auto-wire must not
    // eagerly construct an env-provider and crash the boot when no env KEK
    // exists. ctx.services.secrets stays unset so the app's explicit wiring wins.
    let ctx: Record<string, unknown> | undefined;
    expect(() => {
      ctx = buildBootExtraContext({
        db: fakeDb,
        features: [createSecretsFeature()],
        envSource: {},
        registry,
        hasAuth: false,
      });
    }).not.toThrow();
    expect(ctx?.["secrets"]).toBeUndefined();
  });

  test("no secrets feature → no KEK ever read, boots green (money-horse regression)", () => {
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [otherFeature],
      envSource: {}, // no KEK — must NOT matter when secrets isn't mounted
      registry,
      hasAuth: false,
    });
    expect(ctx["secrets"]).toBeUndefined();
  });

  test("masterKey override is used verbatim — no env-provider built", () => {
    const override: MasterKeyProvider = {
      wrapDek: async () => ({ encryptedDek: Buffer.alloc(0), kekVersion: 1 }),
      unwrapDek: async () => Buffer.alloc(0),
      currentVersion: () => 1,
      isAvailable: async () => true,
    };
    // envSource is empty: if the override weren't honoured, createEnvMasterKeyProvider
    // would throw "no KEK". It doesn't → the override path is taken.
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [createSecretsFeature()],
      envSource: {},
      registry,
      hasAuth: false,
      masterKey: override,
    });
    expect(ctx["secrets"]).toBeDefined();
  });

  test("audit feature mounted → _escapeHatchAuditSink wired", () => {
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [createAuditFeature()],
      envSource: {},
      registry,
      hasAuth: false,
    });
    expect(typeof ctx["_escapeHatchAuditSink"]).toBe("function");
  });

  test("no audit feature → _escapeHatchAuditSink not wired", () => {
    const ctx = buildBootExtraContext({
      db: fakeDb,
      features: [otherFeature],
      envSource: {},
      registry,
      hasAuth: false,
    });
    expect(ctx["_escapeHatchAuditSink"]).toBeUndefined();
  });
});
