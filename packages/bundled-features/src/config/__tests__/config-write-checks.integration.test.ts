import { describe, expect, test } from "bun:test";
import {
  access,
  createTenantConfig,
  createUserConfig,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { configValuesTable } from "../table.ts";
import { configStackForSuite, newAdmin } from "./config-stage.ts";

const write = access.roles("Admin");
const text = { default: "", write };

const ORDERS = "checked:config:max-order-count";
const QUOTA = "checked:config:unset-quota";
const UPLOAD = "checked:config:max-upload-size";
const PUSH = "checked:config:push-enabled";
const COLOR = "checked:config:hex-color";
const LABEL = "checked:config:label";
const VAULT = "checked:config:vault";
const ENDPOINT = "checked:config:endpoint";
const ROWS = "checked:config:rows";
const GATE = "checked:config:gate";
const GUARDED = "checked:config:guarded";
const PEEKING = "checked:config:peeking";

const refused = (reason: string) =>
  new UnprocessableError(reason, { i18nKey: "checked.errors.refused" });

const validatorCalls: { value: string; ctx: Record<string, unknown> }[] = [];
let tenantsSeenByValidator: string[] = [];

const checked = defineFeature("checked", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      maxOrderCount: createTenantConfig("number", { default: 100, write }),
      unsetQuota: createTenantConfig("number", { write }),
      maxUploadSize: createTenantConfig("number", {
        default: 10,
        bounds: { min: 1, max: 1000 },
        write,
      }),
      pushEnabled: createUserConfig("boolean", { default: true }),
      hexColor: createTenantConfig("text", {
        ...text,
        pattern: { regex: "^$|^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$" },
      }),
      label: createTenantConfig("text", text),
      vault: createTenantConfig("text", { write, read: write, encrypted: true }),
      endpoint: createTenantConfig("text", {
        ...text,
        validate: async (value, { db: _db, readCascade: _readCascade, ...ctx }) => {
          await Promise.resolve();
          validatorCalls.push({ value, ctx });
          if (value === "boom") throw new Error("validator_crashed");
          if (new URL(value).hostname === "localhost") throw refused("test_endpoint_not_public");
        },
      }),
      rows: createTenantConfig("text", {
        ...text,
        validate: async (_value, { db }) => {
          const rows = await db.selectMany<{ tenantId: string }>(configValuesTable);
          tenantsSeenByValidator = rows.map(({ tenantId }) => tenantId);
        },
      }),
      gate: createTenantConfig("text", { default: "open", write }),
      guarded: createTenantConfig("text", {
        ...text,
        validate: async (_value, { readCascade }) => {
          if ((await readCascade(GATE)).value === "locked") throw refused("test_gate_locked");
        },
      }),
      peeking: createTenantConfig("text", {
        ...text,
        validate: async (_value, { readCascade }) => {
          await readCascade(VAULT);
        },
      }),
    },
  });
});

const { stack, set, setOutcome, reset, read, storedRows } = configStackForSuite([checked]);

describe("a set value", () => {
  test.each<[string, string, string | number]>([
    ["a number inside its bounds", UPLOAD, 500],
    ["the lower bound", UPLOAD, 1],
    ["the upper bound", UPLOAD, 1000],
    ["a text matching the pattern", COLOR, "#abc123"],
    ["the empty text the pattern allows", COLOR, ""],
  ])("is accepted: %s", async (_what, key, value) => {
    const admin = newAdmin();
    expect(await set(admin, key, value)).toMatchObject({ value });
    expect(await read(admin, key)).toBe(value);
  });

  // The admin holds the write role in every case, and nothing is clamped silently.
  test.each<[string, string, string | number, string]>([
    ["a text for a number", ORDERS, "not a number", "400 validation_error invalid_type"],
    ["a number for a boolean", PUSH, 42, "400 validation_error invalid_type"],
    ["an unknown key", "nonexistent:config:key", "test", "404 config_key_not_found"],
    ["a number just below the minimum", UPLOAD, 0, "400 validation_error out_of_bounds"],
    ["a negative number", UPLOAD, -1, "400 validation_error out_of_bounds"],
    ["a number above the maximum", UPLOAD, 10_000, "400 validation_error out_of_bounds"],
    ["a text off the pattern", COLOR, "tomato", "400 validation_error invalid_format"],
    ["a style breakout", COLOR, "#fff;}</style><script>", "400 validation_error invalid_format"],
  ])("is refused: %s", async (_what, key, value, outcome) => {
    const admin = newAdmin();
    expect(await setOutcome(admin, key, value)).toBe(outcome);
    expect(await storedRows({ tenantId: admin.tenantId })).toEqual([]);
  });

  // (key, tenantId, userId) is unique, but a NULL userId makes every row distinct to Postgres, so
  // the handler must serialise parallel first writes of a tenant value.
  test("parallel first writes of one tenant value leave exactly one row", async () => {
    const admin = newAdmin();
    await Promise.all(["a", "b", "c", "d"].map((value) => setOutcome(admin, LABEL, value)));
    expect(await storedRows({ key: LABEL, tenantId: admin.tenantId })).toHaveLength(1);
  });
});

describe("the validator of a key", () => {
  test("lets a valid value through and gets key, scope and tenant of the write", async () => {
    const admin = newAdmin();
    validatorCalls.length = 0;
    await set(admin, ENDPOINT, "https://example.com/api");
    expect(await read(admin, ENDPOINT)).toBe("https://example.com/api");
    const ctx = { key: ENDPOINT, scope: "tenant", tenantId: admin.tenantId, userId: null };
    expect(validatorCalls).toEqual([{ value: "https://example.com/api", ctx }]);
  });

  test.each([
    ["its refusal", "http://localhost:8080", "422 test_endpoint_not_public"],
    ["its crash", "boom", "500 internal_error"],
  ])("answers with %s and keeps the previous value", async (_what, value, outcome) => {
    const admin = newAdmin();
    await set(admin, ENDPOINT, "https://kept.example.com");
    expect(await setOutcome(admin, ENDPOINT, value)).toBe(outcome);
    expect(await read(admin, ENDPOINT)).toBe("https://kept.example.com");
  });

  test("stores nothing when it refuses the first value", async () => {
    const admin = newAdmin();
    const outcome = await setOutcome(admin, ENDPOINT, "http://localhost");
    expect(outcome).toBe("422 test_endpoint_not_public");
    expect(await read(admin, ENDPOINT)).toBe("");
    expect(await storedRows({ tenantId: admin.tenantId })).toEqual([]);
  });

  // Tenant reads include the shared system rows; the point is no other tenant.
  test("reads no rows of another tenant", async () => {
    const [admin, stranger] = [newAdmin(), newAdmin()];
    await set(stranger, LABEL, "other");
    await set(admin, LABEL, "own");
    await set(admin, ROWS, "x");
    expect(tenantsSeenByValidator).toEqual([admin.tenantId]);
  });

  test("decides by the value of another key", async () => {
    const admin = newAdmin();
    await set(admin, GATE, "locked");
    expect(await setOutcome(admin, GUARDED, "x")).toBe("422 test_gate_locked");
    expect(await read(admin, GUARDED)).toBe("");

    await set(admin, GATE, "open");
    await set(admin, GUARDED, "x");
    expect(await read(admin, GUARDED)).toBe("x");
  });

  test("may not read an encrypted key", async () => {
    const admin = newAdmin();
    expect(await setOutcome(admin, PEEKING, "x")).toBe("500 internal_error");
    expect(await read(admin, PEEKING)).toBe("");
  });
});

// Each (key, scope) pair is an aggregate stream of its own.
describe("the events of a config value", () => {
  const eventsOf = async ({ tenantId }: SessionUser) =>
    (await storedEvents(stack.db, { aggregateType: "config-value", tenantId })).map(
      ({ type, payload }) => ({ type, payload }),
    );

  test.each<[string, string | number, string | number]>([
    [LABEL, "alpha", "beta"],
    [ORDERS, 200, 250],
  ])("%s: created, then updated with the previous value", async (key, first, second) => {
    const admin = newAdmin();
    await set(admin, key, first);
    await set(admin, key, second);
    const events = await eventsOf(admin);
    expect(events).toMatchObject([
      { type: "config-value.created", payload: { key, value: JSON.stringify(first) } },
      {
        type: "config-value.updated",
        payload: {
          changes: { value: JSON.stringify(second) },
          previous: { value: JSON.stringify(first) },
        },
      },
    ]);
    expect(events[1]?.payload["previous"]).not.toHaveProperty("key");
  });

  test("reset deletes the value", async () => {
    const admin = newAdmin();
    await set(admin, LABEL, "Cheers");
    await reset(admin, LABEL);
    expect(await eventsOf(admin)).toMatchObject([
      { type: "config-value.created" },
      { type: "config-value.deleted", payload: { previous: { key: LABEL } } },
    ]);
  });

  test("reset of a value that was never set stores no event", async () => {
    const admin = newAdmin();
    const before = await storedEvents(stack.db, {});
    await reset(admin, QUOTA);
    expect(await read(admin, QUOTA)).toBeUndefined();
    expect(await storedEvents(stack.db, {})).toHaveLength(before.length);
  });

  test("never carry the plaintext of an encrypted value", async () => {
    const admin = newAdmin();
    await set(admin, VAULT, "first-secret-123");
    await set(admin, VAULT, "rotated-secret-987");
    const events = await eventsOf(admin);
    expect(events.map(({ type }) => type)).toEqual([
      "config-value.created",
      "config-value.updated",
    ]);
    expect(JSON.stringify(events)).not.toMatch(/first-secret-123|rotated-secret-987/);
  });
});
