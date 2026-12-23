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

type BootArgs = Parameters<typeof buildBootExtraContext>[0];

function boot(features: BootArgs["features"] = [otherFeature], args: Partial<BootArgs> = {}) {
  return buildBootExtraContext({
    db: fakeDb,
    features,
    envSource: {},
    registry,
    hasAuth: false,
    ...args,
  });
}

describe("buildBootExtraContext — framework-default provider autowire", () => {
  test("templateResolver is wired unconditionally (no secrets feature, no auth)", () => {
    const ctx = boot();
    expect(typeof (ctx["templateResolver"] as { findExact?: unknown }).findExact).toBe("function");
    expect(ctx["secrets"]).toBeUndefined();
    expect(ctx["configResolver"]).toBeUndefined();
    expect(ctx["_notifyFactory"]).toBeUndefined();
  });

  test("delivery feature → _notifyFactory + _deliveryAttemptLogFactory (ctx.notify, mail log)", () => {
    const ctx = boot([createDeliveryFeature()]);
    expect(typeof ctx["_notifyFactory"]).toBe("function");
    expect(typeof ctx["_deliveryAttemptLogFactory"]).toBe("function");
  });

  test("deliveryMaxPerHour must be a positive whole number and needs Redis", () => {
    const limited = (deliveryMaxPerHour: number) => () =>
      boot([createDeliveryFeature()], { deliveryMaxPerHour });
    expect(limited(0)).toThrow(/deliveryMaxPerHour must be a positive whole number/);
    expect(limited(2.5)).toThrow(/deliveryMaxPerHour must be a positive whole number/);
    expect(limited(100)).toThrow(/deliveryMaxPerHour needs Redis/);
  });

  test.each<[string, Partial<BootArgs>, RegExp]>([
    [
      "deliveryMaxPerHour without the delivery feature",
      { deliveryMaxPerHour: 100 },
      /deliveryMaxPerHour needs the delivery feature/,
    ],
    [
      "appOverrides without auth or delivery feature",
      { appOverrides: { "widgets:config:name": "x" } },
      /appOverrides needs `auth` or a delivery feature/,
    ],
  ])("%s aborts instead of being dropped", (_name, args, error) => {
    expect(() => boot([otherFeature], args)).toThrow(error);
  });

  test("no delivery feature → _notifyFactory not wired", () => {
    const ctx = boot();
    expect(ctx["_notifyFactory"]).toBeUndefined();
    expect(ctx["_deliveryAttemptLogFactory"]).toBeUndefined();
  });

  test("secrets feature mounted + valid KEK env → ctx.secrets wired", () => {
    const ctx = boot([createSecretsFeature()], {
      envSource: {
        KUMIKO_SECRETS_MASTER_KEY_V1: KEK,
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    });
    const secrets = ctx["secrets"] as { get?: unknown; set?: unknown };
    expect(typeof secrets.get).toBe("function");
    expect(typeof secrets.set).toBe("function");
  });

  test("secrets feature mounted, only V1 set (no CURRENT_VERSION) → wired (default '1')", () => {
    const ctx = boot([createSecretsFeature()], {
      envSource: { KUMIKO_SECRETS_MASTER_KEY_V1: KEK },
    });
    expect(ctx["secrets"]).toBeDefined();
  });

  test("secrets feature mounted but NO KEK + no override → skipped, no throw (dev DEV_KEY path)", () => {
    // Dev wires its own DEV_KEY secrets; the auto-wire must not build an env-provider
    // eagerly and crash, and leaves secrets unset so the app's wiring wins.
    let ctx: Record<string, unknown> | undefined;
    expect(() => {
      ctx = boot([createSecretsFeature()]);
    }).not.toThrow();
    expect(ctx?.["secrets"]).toBeUndefined();
  });

  test("no secrets feature → no KEK ever read, boots green (money-horse regression)", () => {
    expect(boot()["secrets"]).toBeUndefined();
  });

  test("masterKey override is used verbatim — no env-provider built", () => {
    const override: MasterKeyProvider = {
      wrapDek: async () => ({ encryptedDek: Buffer.alloc(0), kekVersion: 1 }),
      unwrapDek: async () => Buffer.alloc(0),
      currentVersion: () => 1,
      isAvailable: async () => true,
    };
    // envSource is empty: without the override createEnvMasterKeyProvider would throw "no KEK".
    const ctx = boot([createSecretsFeature()], { masterKey: override });
    expect(ctx["secrets"]).toBeDefined();
  });

  test("audit feature mounted → _escapeHatchAuditSink wired", () => {
    expect(typeof boot([createAuditFeature()])["_escapeHatchAuditSink"]).toBe("function");
  });

  test("no audit feature → _escapeHatchAuditSink not wired", () => {
    expect(boot()["_escapeHatchAuditSink"]).toBeUndefined();
  });
});
