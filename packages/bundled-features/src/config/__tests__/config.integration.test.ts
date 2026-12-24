import { describe, expect, test } from "bun:test";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemConfig,
  createTenantConfig,
  createUserConfig,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { ConfigQueries } from "../web/constants.ts";
import { configStackForSuite, newAdmin, newSystemAdmin } from "./config-stage.ts";

const write = access.roles("Admin");
const required = { required: true, write };

const shop = defineFeature("shop", (r) => {
  r.requires({ features: ["config"] });
  return r.config({
    keys: {
      serviceUrl: createSystemConfig("text", {
        default: "https://default.example.com",
        write: access.systemAdmin,
      }),
      mailServer: createTenantConfig("text", {
        default: "smtp.default.com",
        write: access.roles("SystemAdmin", "Admin"),
        read: access.admin,
      }),
      mailSignature: createTenantConfig("text", { default: "Best regards", write }),
      invoicePattern: createTenantConfig("text", {
        default: "INV-{year}-{number}",
        write: access.roles("Billing"),
        read: access.roles("Admin", "Billing"),
      }),
      pushEnabled: createUserConfig("boolean", { default: true }),
      maxOrderCount: createTenantConfig("number", { default: 100, write }),
      billingLive: createSystemConfig("boolean", {
        default: false,
        write: access.privileged,
        read: access.admin,
      }),
      systemSecret: createSystemConfig("text", {
        write: access.systemAdmin,
        read: access.systemAdmin,
        encrypted: true,
      }),
    },
  });
});

const SERVICE_URL = "shop:config:service-url";
const MAIL_SERVER = "shop:config:mail-server";
const SIGNATURE = "shop:config:mail-signature";
const INVOICE_PATTERN = "shop:config:invoice-pattern";
const PUSH = "shop:config:push-enabled";
const MAX_ORDERS = "shop:config:max-order-count";
const LIVE = "shop:config:billing-live";
const SECRET = "shop:config:system-secret";

const beta = defineFeature("beta", (r) => {
  r.requires({ features: ["config"] });
  const { enabled } = r.config({
    keys: { enabled: createTenantConfig("boolean", { default: false, write }) },
  });
  return { enabled };
});

const probe = defineFeature("probe", (r) => {
  r.requires({ features: ["config", "shop", "beta"] });
  r.writeHandler(
    probeWriteHandler(
      "read-config",
      z.object({}),
      async ({ config }) => ({
        orders: await config?.(shop.exports.maxOrderCount),
        push: await config?.(shop.exports.pushEnabled),
        beta: await config?.(beta.exports.enabled),
      }),
      ["Admin"],
    ),
  );
});

// Unusable until the tenant sets real values, like mail-transport-smtp or file-provider-s3.
const transport = defineFeature("transport", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      smtpHost: createTenantConfig("text", { ...required, default: "", read: access.admin }),
      apiUrl: createTenantConfig("text", { ...required, default: "" }),
      webhookUrl: createTenantConfig("text", { ...required, default: "" }),
      timeout: createTenantConfig("number", required),
      // Optional and never set: must not show up as missing.
      retries: createTenantConfig("number", { write }),
    },
  });
});

const SMTP_HOST = "transport:config:smtp-host";
const API_URL = "transport:config:api-url";
const WEBHOOK_URL = "transport:config:webhook-url";
const TIMEOUT = "transport:config:timeout";

const { stack, set, setOutcome, reset, read, values } = configStackForSuite([
  shop,
  beta,
  probe,
  transport,
]);
const operator = newSystemAdmin();

describe("a system key", () => {
  test("answers with its default while nothing is set", async () => {
    await reset(operator, SERVICE_URL);
    expect(await read(newAdmin(), SERVICE_URL)).toBe("https://default.example.com");
  });

  test("set by a SystemAdmin holds for every tenant", async () => {
    await set(operator, SERVICE_URL, "https://custom.example.com");
    expect(await read(newAdmin(), SERVICE_URL)).toBe("https://custom.example.com");
  });
});

test.each<[string, string, string, string | boolean, "system" | undefined]>([
  ["Admin", "a system key", SERVICE_URL, "https://hacked.com", undefined],
  ["Admin", "a privileged system key", LIVE, false, "system"],
  ["User", "a key for admins", SIGNATURE, "Hacked signature", undefined],
  ["Admin", "a key for billing", INVOICE_PATTERN, "ADM-{number}", undefined],
])("role %s may not set %s", async (role, _what, key, value, scope) => {
  const user = colleagueOf(newAdmin(), [role]);
  expect(await setOutcome(user, key, value, scope)).toBe("403 access_denied");
});

// The derived settings screen surfaces a privileged boolean and an encrypted secret; both once
// rejected the human operator with config.errors.systemOnly.
describe("a SystemAdmin saving system keys in the settings hub", () => {
  async function saveAndReadBack(key: string, value: string | boolean) {
    await set(operator, key, value, "system");
    expect(await read(operator, key)).toBe(value);
  }

  test.each([
    ["a privileged boolean", LIVE, true],
    ["an encrypted secret", SECRET, "sk_live_roundtrip"],
  ])("reads back %s", (_what, key, value) => saveAndReadBack(key, value));

  // Every save after the first updates the stream; a stale version only surfaced after several.
  test.each<[string, string, (string | boolean)[]]>([
    ["a plain key", LIVE, [true, false, true, false]],
    ["an encrypted key", SECRET, ["sk_live_v1", "sk_live_v2", "sk_live_v3"]],
  ])("saves %s again and again without a version conflict", async (_what, key, saved) => {
    for (const value of saved) await saveAndReadBack(key, value);
  });

  test("saves although the projection version drifted from its stream", async () => {
    await set(operator, LIVE, true, "system");
    await asRawClient(stack.db).unsafe(
      `UPDATE read_config_values SET version = version + 5 WHERE key = '${LIVE}'`,
    );
    // The first save proves the lock is bypassed, the second that the projection resynced.
    await saveAndReadBack(LIVE, false);
    await saveAndReadBack(LIVE, true);
  });

  // The row belongs to SYSTEM_TENANT_ID, which the tenant self-check must not compare.
  test("resets a system key to its default", async () => {
    await saveAndReadBack(LIVE, true);
    await reset(operator, LIVE, "system");
    expect(await read(operator, LIVE)).toBe(false);
  });
});

describe("a tenant key with a system value", () => {
  const readByBoth = async (one: SessionUser, other: SessionUser) => [
    await read(one, MAIL_SERVER),
    await read(other, MAIL_SERVER),
  ];

  test("answers with its default while nothing is set", async () => {
    await reset(operator, MAIL_SERVER, "system");
    expect(await read(newAdmin(), MAIL_SERVER)).toBe("smtp.default.com");
  });

  test("hands the system value to every tenant", async () => {
    await set(operator, MAIL_SERVER, "smtp.company.com", "system");
    expect(await readByBoth(newAdmin(), newAdmin())).toStrictEqual([
      "smtp.company.com",
      "smtp.company.com",
    ]);
  });

  test("is overridden by a tenant for itself only, until it resets", async () => {
    const [admin, stranger] = [newAdmin(), newAdmin()];
    await set(operator, MAIL_SERVER, "smtp.company.com", "system");
    await set(admin, MAIL_SERVER, "smtp.own.com", "tenant");
    expect(await readByBoth(admin, stranger)).toStrictEqual(["smtp.own.com", "smtp.company.com"]);

    await reset(admin, MAIL_SERVER, "tenant");
    expect(await read(admin, MAIL_SERVER)).toBe("smtp.company.com");
  });
});

describe("a tenant key", () => {
  test.each<[string, string, string | number]>([
    ["Admin", SIGNATURE, "Mit freundlichen Grüßen, Firma ABC"],
    ["Billing", INVOICE_PATTERN, "RE-{year}/{number}"],
    ["Admin", MAX_ORDERS, 50],
  ])("set by role %s holds for the whole tenant: %s", async (role, key, value) => {
    const user = colleagueOf(newAdmin(), [role]);
    await set(user, key, value);
    expect(await read(colleagueOf(user, ["User"]), key)).toBe(value);
  });

  test("keeps its declared type in the default", async () => {
    expect(await read(newAdmin(), MAX_ORDERS)).toBe(100);
  });

  test("differs between tenants", async () => {
    const [small, large] = [newAdmin(), newAdmin()];
    await set(small, MAX_ORDERS, 50);
    await set(large, MAX_ORDERS, 200);
    expect([await read(small, MAX_ORDERS), await read(large, MAX_ORDERS)]).toStrictEqual([50, 200]);
  });
});

describe("a user key", () => {
  test("answers with its default while nothing is set", async () => {
    expect(await read(newAdmin(), PUSH)).toBe(true);
  });

  test("is set by a user for themselves only", async () => {
    const user = colleagueOf(newAdmin(), ["User"]);
    await set(user, PUSH, false);
    expect(await read(user, PUSH)).toBe(false);
    expect(await read(colleagueOf(user), PUSH)).toBe(true);
  });

  test("falls back to the tenant value, which a user's own value beats", async () => {
    const admin = newAdmin();
    const user = colleagueOf(admin, ["User"]);
    await set(user, PUSH, true);
    await set(admin, PUSH, false, "tenant");
    expect(await read(admin, PUSH)).toBe(false);
    expect(await read(user, PUSH)).toBe(true);
  });
});

describe("ctx.config() in a handler", () => {
  const readInHandler = (user: SessionUser) =>
    stack.http.writeOk("probe:write:read-config", {}, user);

  test("answers every handle with its typed default", async () => {
    expect(await readInHandler(newAdmin())).toEqual({ orders: 100, push: true, beta: false });
  });

  test("answers with the values set over HTTP", async () => {
    const admin = newAdmin();
    await set(admin, MAX_ORDERS, 50);
    await set(admin, PUSH, false);
    await set(admin, "beta:config:enabled", true);
    expect(await readInHandler(admin)).toEqual({ orders: 50, push: false, beta: true });
  });

  test("a handle carries the qualified key the registry stores", () => {
    const { maxOrderCount, pushEnabled } = shop.exports;
    const handles = [maxOrderCount, pushEnabled, beta.exports.enabled];
    expect(handles.map(({ name }) => name)).toEqual([MAX_ORDERS, PUSH, "beta:config:enabled"]);
  });
});

describe("the values and schema queries", () => {
  const plainUser = colleagueOf(newAdmin(), ["User"]);
  const shopKeys = (shown: object) => Object.keys(shown).filter((key) => key.startsWith("shop:"));

  test.each([
    [
      "an Admin everything but the platform secret",
      newAdmin(),
      [SERVICE_URL, MAIL_SERVER, SIGNATURE, INVOICE_PATTERN, PUSH, MAX_ORDERS, LIVE],
    ],
    ["a plain User only what everyone may read", plainUser, [SIGNATURE, PUSH, MAX_ORDERS]],
  ])("values shows %s", async (_who, user, keys) => {
    expect(shopKeys(await values(user))).toEqual(keys);
  });

  test("keys narrows the values, still behind read access", async () => {
    const shown = await values(plainUser, { keys: [MAX_ORDERS, SERVICE_URL] });
    expect(Object.keys(shown)).toEqual([MAX_ORDERS]);
  });

  test("schema shows only the keys the user may read", async () => {
    const schema = await stack.http.queryOk<object>(ConfigQueries.schema, {}, plainUser);
    expect(shopKeys(schema)).toEqual([SIGNATURE, PUSH, MAX_ORDERS]);
  });

  test("schema marks required keys", async () => {
    const schema = await stack.http.queryOk<Record<string, { required?: boolean }>>(
      ConfigQueries.schema,
      {},
      newAdmin(),
    );
    expect(schema[SMTP_HOST]?.required).toBe(true);
    expect(schema[MAIL_SERVER]).toBeDefined();
    expect(schema[MAIL_SERVER]?.required).toBeUndefined();
  });
});

describe("the readiness query", () => {
  type Missing = { key: string; scope: string; type: string };
  type Readiness = { missing: Missing[]; missingCount: number; missingTone: string };

  const readiness = (user: SessionUser) =>
    stack.http.queryOk<Readiness>(ConfigQueries.readiness, {}, user);
  const missingKeys = async (user: SessionUser) =>
    (await readiness(user)).missing.map(({ key }) => key);

  test("lists exactly the required keys without a value and warns", async () => {
    expect(await readiness(newAdmin())).toEqual({
      missing: [
        { key: SMTP_HOST, scope: "tenant", type: "text" },
        { key: API_URL, scope: "tenant", type: "text" },
        { key: WEBHOOK_URL, scope: "tenant", type: "text" },
        { key: TIMEOUT, scope: "tenant", type: "number" },
      ],
      missingCount: 4,
      missingTone: "warn",
    });
  });

  test("is calm once every required key is set", async () => {
    const admin = newAdmin();
    await set(admin, SMTP_HOST, "smtp.example.com");
    await set(admin, API_URL, "https://api.example.com");
    await set(admin, WEBHOOK_URL, "https://webhook.example.com");
    await set(admin, TIMEOUT, 30);
    expect(await readiness(admin)).toEqual({
      missing: [],
      missingCount: 0,
      missingTone: "default",
    });
  });

  test("still counts a text of blanks as missing", async () => {
    const admin = newAdmin();
    await set(admin, API_URL, "   ");
    expect(await missingKeys(admin)).toContain(API_URL);
  });

  test("drops a key once it is set, for this tenant only", async () => {
    const admin = newAdmin();
    await set(admin, API_URL, "https://api.example.com");
    await set(admin, TIMEOUT, 30);
    expect(await missingKeys(admin)).toEqual([SMTP_HOST, WEBHOOK_URL]);
    expect(await missingKeys(newAdmin())).toEqual([SMTP_HOST, API_URL, WEBHOOK_URL, TIMEOUT]);
  });

  test("hides keys the user may not read", async () => {
    const plainUser = colleagueOf(newAdmin(), ["User"]);
    expect(await missingKeys(plainUser)).toEqual([API_URL, WEBHOOK_URL, TIMEOUT]);
  });
});
