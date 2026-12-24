import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { createTestUser } from "../../seeding/seed-users.ts";
import { createSystemConfig, createTenantConfig, createUserConfig } from "../config-helpers.ts";
import { defineQueryHandler, defineWriteHandler } from "../define-handler.ts";
import { defineFeature } from "../index.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { buildMinimalCtx } from "./_pipeline-test-utils.ts";
import { ANY_USER } from "./_schema-fixtures.ts";
import { stubQuery, stubWrite, textEntity } from "./boot-fixtures.ts";

type Setup = (r: FeatureRegistrar) => void;

const defining = (setup: Setup) => defineFeature("shop", setup);
const noop = async () => {};
const label = { en: "Stripe API Key" };
const secret = { name: "apiKey", label, scope: "tenant" } as const;
const storedSecret = {
  shortName: "apiKey",
  qualifiedName: "shop:secret:api-key",
  label,
  scope: "tenant",
};
const namespace = { name: "hooks", label, scope: "tenant" } as const;
const event = z.object({ orderId: z.number() });
const title = { de: "Benutzer", en: "Users" };
const belongsTo = { type: "belongsTo", target: "user", foreignKey: "supplierId" } as const;
const hasMany = { type: "hasMany", target: "user", foreignKey: "departmentId" } as const;
const manyToMany = {
  type: "manyToMany",
  target: "role",
  through: { table: "UserRoles", sourceKey: "userId", targetKey: "roleId" },
} as const;
const uiHints = {
  displayLabel: "Test Feature",
  category: "demo",
  recommended: true,
  configurableOptions: [
    { key: "fancy", label: "Fancy mode", type: "boolean" as const, default: false },
  ],
};

// The renderer of feature-ast emits the object form; these tests execute the registrar runtime
// that unpacks it into feature state (the types alone prove nothing about the state written).
describe("each registrar method stores what it declares", () => {
  test.each<[string, Setup, keyof FeatureDefinition, unknown]>([
    ["describe, trimmed", (r) => r.describe("  Widgets.  "), "description", "Widgets."],
    ["uiHints", (r) => r.uiHints(uiHints), "uiHints", uiHints],
    [
      "translations",
      (r) => r.translations({ keys: { "nav.title": title } }),
      "translations",
      { "nav.title": title },
    ],
    [
      "requires, in order",
      (r) => r.requires({ features: ["auth", "tenant"] }),
      "requires",
      ["auth", "tenant"],
    ],
    [
      "optionalRequires",
      (r) => r.optionalRequires({ features: ["tags", "customFields"] }),
      "optionalRequires",
      ["tags", "customFields"],
    ],
    [
      "optionalRequires apart from requires",
      (r) => r.optionalRequires({ features: ["tags"] }),
      "requires",
      [],
    ],
    [
      "readsConfig",
      (r) => r.readsConfig({ keys: ["auth.smtpHost"] }),
      "configReads",
      ["auth.smtpHost"],
    ],
    [
      "entity",
      (r) => r.entity(textEntity("item", ["title"], "Items")),
      "entities",
      { item: textEntity("item", ["title"], "Items") },
    ],
    [
      "entity without its backingTable",
      (r) => r.entity({ name: "item", fields: {}, backingTable: { sentinel: "drizzle table" } }),
      "entities",
      { item: { name: "item", fields: {} } },
    ],
    [
      "metric",
      (r) => r.metric({ name: "created", type: "counter" }),
      "metrics",
      { created: { shortName: "created", type: "counter" } },
    ],
    ["secret", (r) => r.secret(secret), "secretKeys", { apiKey: storedSecret }],
    [
      "secret with writeRoles",
      (r) => r.secret({ ...secret, writeRoles: ["SystemAdmin"] }),
      "secretKeys",
      { apiKey: { ...storedSecret, writeRoles: ["SystemAdmin"] } },
    ],
    [
      "secretNamespace",
      (r) => r.secretNamespace(namespace),
      "secretNamespaces",
      { hooks: { shortName: "hooks", qualifiedPrefix: "shop:hooks.", label, scope: "tenant" } },
    ],
    [
      "relation",
      (r) => {
        r.relation({ entity: "item", name: "supplier", ...belongsTo });
        r.relation({ entity: "item", name: "users", ...hasMany });
        r.relation({ entity: "item", name: "roles", ...manyToMany });
      },
      "relations",
      { item: { supplier: belongsTo, users: hasMany, roles: manyToMany } },
    ],
    [
      "referenceData",
      (r) => r.referenceData({ entity: "category", data: [{ id: "a" }], upsertKey: "id" }),
      "referenceData",
      [{ entityName: "category", data: [{ id: "a" }], upsertKey: "id" }],
    ],
    [
      "applyExtension",
      (r) => r.applyExtension({ name: "audit-log", entity: "item", verbose: true }),
      "extensionUsages",
      [{ extensionName: "audit-log", entityName: "item", options: { verbose: true } }],
    ],
    [
      "job",
      (r) => r.job({ name: "reconcile", trigger: { manual: true }, handler: noop }),
      "jobs",
      { reconcile: { name: "reconcile", trigger: { manual: true }, handler: noop } },
    ],
    [
      "notification",
      (r) =>
        r.notification({
          name: "itemLowStock",
          trigger: { on: "item:lowStock" },
          recipient: () => null,
          data: () => ({}),
        }),
      "notifications",
      {
        itemLowStock: {
          name: "itemLowStock",
          trigger: { on: "item:lowStock" },
          recipient: expect.any(Function),
          data: expect.any(Function),
        },
      },
    ],
    [
      "defineEvent",
      (r) => r.defineEvent("order:created", event, { piiFields: "none" }),
      "events",
      {
        "order:created": {
          name: "shop:event:order:created",
          schema: event,
          version: 1,
          piiFields: "none",
        },
      },
    ],
    [
      "config",
      (r) => {
        r.config({ keys: { maxItems: createTenantConfig("number", { default: 10 }) } });
      },
      "configKeys",
      { maxItems: createTenantConfig("number", { default: 10 }) },
    ],
  ])("%s", (_case, setup, slot, expected) => {
    expect<unknown>(defining(setup)[slot]).toEqual(expected);
  });

  test("entity: a backingTable is kept by reference in entityTables, only when given", () => {
    const backingTable = { sentinel: "drizzle table" };
    const { entityTables } = defining((r) => {
      r.entity({ name: "item", fields: {}, backingTable });
      r.entity({ name: "bare", fields: {} });
    });
    expect(entityTables?.["item"]).toBe(backingTable);
    expect(entityTables?.["bare"]).toBeUndefined();
  });

  test("an empty feature has a name and neither description, uiHints nor exports", () => {
    const feature = defining(() => {});
    expect(feature.name).toBe("shop");
    expect("description" in feature).toBe(false);
    expect("uiHints" in feature).toBe(false);
    expect(feature.exports).toBeUndefined();
  });

  // Would not compile if the TExports generic regressed to void (.exports unknown).
  test("setup returns config handles with kebab-cased qualified names as feature.exports", () => {
    const { exports } = defineFeature("billingCore", (r) => {
      const config = r.config({
        keys: {
          limit: createTenantConfig("number", { default: 19 }),
          showNetPrices: createUserConfig("boolean", { default: true }),
          monthlyTotalCents: createSystemConfig("number", { default: 0 }),
        },
      });
      const numberHandle: { readonly name: string; readonly type: "number" } = config.limit;
      const booleanHandle: { readonly type: "boolean" } = config.showNetPrices;
      return { config, numberHandle, booleanHandle };
    });

    expect(exports.config).toEqual({
      limit: { name: "billing-core:config:limit", type: "number" },
      showNetPrices: { name: "billing-core:config:show-net-prices", type: "boolean" },
      monthlyTotalCents: { name: "billing-core:config:monthly-total-cents", type: "number" },
    });
  });

  test("handlers and events return refs, the defined handler is stored under its name", async () => {
    const schema = z.object({ email: z.email() });
    const create = defineWriteHandler({
      name: "user:create",
      schema,
      access: { roles: ["Admin"] },
      handler: async (write) => ({ isSuccess: true, data: { email: write.payload.email } }),
    });
    const list = defineQueryHandler({
      name: "user:list",
      schema: z.object({ limit: z.number().optional() }),
      handler: async () => [{ id: 1 }],
      access: ANY_USER,
    });
    const feature = defineFeature("shop", (r) => ({
      create: r.writeHandler(create),
      list: r.queryHandler(list),
      complete: r.streamHandler({
        name: "chat:complete",
        schema: z.object({ prompt: z.string() }),
        handler: async function* (query) {
          yield `echo:${query.payload.prompt}`;
        },
        access: ANY_USER,
      }),
      created: r.defineEvent("order:created", event, { piiFields: "none" }),
    }));

    expect(feature.exports.create.name).toBe("user:create");
    expect(feature.exports.list.name).toBe("user:list");
    expect(feature.exports.complete.name).toBe("chat:complete");
    // Qualified so callers can pass it straight to ctx.events.append.
    expect(feature.exports.created.name).toBe("shop:event:order:created");
    expect(feature.writeHandlers["user:create"]).toMatchObject({
      name: "user:create",
      access: { roles: ["Admin"] },
    });
    expect(feature.queryHandlers["user:list"]).toMatchObject({
      name: "user:list",
      access: ANY_USER,
    });

    const stored = feature.streamHandlers["chat:complete"];
    expect(stored?.access).toEqual(ANY_USER);
    const query = { type: "chat:complete", payload: { prompt: "hi" }, user: createTestUser() };
    const chunks: unknown[] = [];
    for await (const chunk of stored?.handler(query, buildMinimalCtx()) ?? []) chunks.push(chunk);
    expect(chunks).toEqual(["echo:hi"]);
  });
});

test("inline handler payloads are typed by their schema", () => {
  const feature = defining((r) => {
    r.writeHandler({
      name: "user:invite",
      schema: z.object({ email: z.email() }),
      handler: async (write) => {
        const email: string = write.payload.email;
        return { isSuccess: true, data: { email } };
      },
      access: ANY_USER,
    });
    r.queryHandler({
      name: "user:detail",
      schema: z.object({ userId: z.number() }),
      handler: async (query) => {
        const id: number = query.payload.userId;
        return { id };
      },
      access: ANY_USER,
    });
  });
  expect(Object.keys(feature.writeHandlers)).toEqual(["user:invite"]);
  expect(Object.keys(feature.queryHandlers)).toEqual(["user:detail"]);
});

describe("handler → entity mapping", () => {
  const create = stubWrite("create");
  const note = textEntity("note", ["title"], "Notes");
  const tag = textEntity("tag", ["label"], "Tags");

  // The bare verb "create" names no entity: it maps by feature name, else to the only entity.
  test.each<[string, string, Setup, Record<string, string>]>([
    [
      "a bare verb falls back to the feature's only entity",
      "mynotes",
      (r) => {
        r.entity(note);
        r.writeHandler(create);
      },
      { create: "note" },
    ],
    [
      "the entity named like the feature wins among several",
      "note",
      (r) => {
        r.entity(note);
        r.entity(tag);
        r.writeHandler(create);
      },
      { create: "note" },
    ],
    [
      "no fallback with more than one entity",
      "mixed",
      (r) => {
        r.entity(note);
        r.entity(tag);
        r.writeHandler(create);
      },
      {},
    ],
    [
      "handlers registered before their entity map the same",
      "mynotes",
      (r) => {
        r.writeHandler(create);
        r.writeHandler(stubWrite("note:archive"));
        r.queryHandler(stubQuery("note:get"));
        r.writeHandler(stubWrite("ghost:create"));
        r.entity(note);
      },
      { create: "note", "note:archive": "note", "note:get": "note" },
    ],
    [
      "a bare verb keeps its entity when a second one follows",
      "mixed",
      (r) => {
        r.entity(note);
        r.writeHandler(create);
        r.entity(tag);
      },
      { create: "note" },
    ],
  ])("%s", (_case, featureName, setup, expected) => {
    expect(defineFeature(featureName, setup).handlerEntityMappings).toEqual(expected);
  });
});

test.each<[string, Setup, string | RegExp]>([
  [
    "describe called twice",
    (r) => {
      r.describe("first");
      r.describe("second");
    },
    "[Feature shop] r.describe() called twice — a feature's description is declared once",
  ],
  ["describe with whitespace-only text", (r) => r.describe("   "), /non-empty string/],
  [
    "uiHints called twice",
    (r) => {
      r.uiHints({ displayLabel: "A" });
      r.uiHints({ displayLabel: "B" });
    },
    /r\.uiHints\(\) called twice/,
  ],
  [
    "toggleable called twice",
    (r) => {
      r.toggleable({ default: true });
      r.toggleable({ default: false });
    },
    /r\.toggleable\(\) called twice/,
  ],
  [
    "envSchema called twice",
    (r) => {
      r.envSchema(z.object({ FOO: z.string() }));
      r.envSchema(z.object({ BAR: z.string() }));
    },
    /r\.envSchema\(\) called twice/,
  ],
  [
    "a misspelled requires key",
    (r) => Reflect.apply(r.requires, r, [{ feature: ["auth"] }]),
    "[Feature shop] r.requires() needs { features: string[] }",
  ],
  [
    "extra requires arguments",
    (r) => Reflect.apply(r.requires, r, [{ features: ["a"] }, { features: ["b"] }]),
    "[Feature shop] r.requires() takes one options object",
  ],
  [
    "an empty secret writeRoles list",
    (r) => r.secret({ ...secret, writeRoles: [] }),
    /\[Feature shop\] Secret "apiKey" declares an empty writeRoles list/,
  ],
  [
    "an empty namespace writeRoles list",
    (r) => r.secretNamespace({ ...namespace, writeRoles: [] }),
    /\[Feature shop\] Secret namespace "hooks" declares an empty writeRoles list/,
  ],
  [
    "a duplicate secret namespace",
    (r) => {
      r.secretNamespace(namespace);
      r.secretNamespace(namespace);
    },
    /\[Feature shop\] Secret namespace "hooks" already registered/,
  ],
])("registration rejects %s", (_case, setup, message) => {
  expect(() => defining(setup)).toThrow(message);
});

// The static types reject positional calls, so the runtime check is reached through
// Reflect.apply, like untyped JS callers or stale generated code would reach it.
const schema = z.object({});
const options = { access: ANY_USER };
test.each<[keyof FeatureRegistrar & string, readonly unknown[]]>([
  ["writeHandler", ["x", schema, noop, options]],
  ["queryHandler", ["x", schema, noop, options]],
  ["entity", ["item", { fields: {} }]],
  ["requires", ["auth"]],
  ["hook", ["postSave", "item", noop]],
  ["defineWebhookEvent", ["item.created", {}]],
])("r.%s: a positional call throws instead of registering", (method, args) => {
  expect(() => defining((r) => Reflect.apply(r[method], r, args))).toThrow(
    `[Feature shop] r.${method}() takes one options object`,
  );
});

describe("hook definitions are checked by the type system", () => {
  test("a validation hook rejects escapeHatch", () => {
    expect(() =>
      defining((r) => {
        r.hook({
          type: "validation",
          target: "item",
          handler: () => null,
          // @ts-expect-error validation hooks have no escapeHatch
          escapeHatch: { reason: "not allowed here", grants: ["systemIdentity"] },
        });
      }),
    ).toThrow(/does not accept escapeHatch/);
  });

  test("a preDelete hook rejects phase", () => {
    // The type is the only barrier here: the registrar itself does not inspect `phase`.
    expect(() =>
      defining((r) => {
        r.hook({
          type: "preDelete",
          target: "item",
          handler: noop,
          // @ts-expect-error only post hooks (postSave, postDelete, postQuery) take a phase
          phase: "before",
        });
      }),
    ).not.toThrow();
  });

  test("a preSave hook rejects an { allOf } target", () => {
    expect(() =>
      defining((r) => {
        r.hook({
          type: "preSave",
          // @ts-expect-error preSave needs a concrete handler target, not { allOf }
          target: { allOf: "item" },
          handler: async (changes) => changes,
        });
      }),
    ).toThrow(/only supports postSave\/preDelete\/postDelete\/postQuery/);
  });
});
