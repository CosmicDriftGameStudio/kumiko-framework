import { describe, expect, test } from "bun:test";
import { rolesOf } from "@cosmicdrift/kumiko-testing/helpers";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { createTestUser } from "../../seeding/seed-users.ts";
import { hasAccess } from "../access.ts";
import { createSystemConfig, createTenantConfig, createUserConfig } from "../config-helpers.ts";
import { createApp } from "../create-app.ts";
import { defineQueryHandler, defineWriteHandler } from "../define-handler.ts";
import {
  createBooleanField,
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createMoneyField,
  createSelectField,
  createTextField,
} from "../factories.ts";
import { createRegistry, defineFeature } from "../index.ts";

import { buildMinimalCtx } from "./_pipeline-test-utils.ts";

// --- defineFeature ---

describe("defineFeature", () => {
  test("creates a feature with name", () => {
    const feature = defineFeature("test", () => {});
    expect(feature.name).toBe("test");
  });

  test("r.describe() flows into the definition, trimmed", () => {
    const feature = defineFeature("test", (r) => {
      r.describe("  Stores per-tenant widgets.  ");
    });
    expect(feature.description).toBe("Stores per-tenant widgets.");
  });

  test("description is absent when r.describe() is not called", () => {
    const feature = defineFeature("test", () => {});
    expect("description" in feature).toBe(false);
  });

  test("r.describe() throws when called twice", () => {
    expect(() =>
      defineFeature("test", (r) => {
        r.describe("first");
        r.describe("second");
      }),
    ).toThrow(
      "[Feature test] r.describe() called twice — a feature's description is declared once",
    );
  });

  test("r.describe() throws on empty or whitespace-only text", () => {
    expect(() =>
      defineFeature("test", (r) => {
        r.describe("   ");
      }),
    ).toThrow(/non-empty string/);
  });

  test("collects entities", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "user",
          table: "Users",
          fields: {
            email: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
          },
        }),
      );
    });

    expect(feature.entities?.["user"]).toBeDefined();
    expect(feature.entities?.["user"]?.table).toBe("Users");
    expect(feature.entities?.["user"]?.fields["email"]?.type).toBe("text");
  });

  test("collects write handlers with inferred types", () => {
    const schema = z.object({ email: z.email() });

    const feature = defineFeature("test", (r) => {
      r.writeHandler({
        name: "user:invite",
        schema,
        handler: async (event) => {
          // event.payload.email is inferred as string
          const _email: string = event.payload.email;
          return { isSuccess: true, data: { id: 1 } };
        },
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    expect(feature.writeHandlers["user:invite"]).toBeDefined();
    expect(feature.writeHandlers["user:invite"]?.name).toBe("user:invite");
  });

  test("writeHandler returns typed HandlerRef", () => {
    let ref: { name: string } | undefined;
    defineFeature("test", (r) => {
      ref = r.writeHandler({
        name: "order:create",
        schema: z.object({}),
        handler: async () => ({
          isSuccess: true,
          data: null,
        }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });
    expect(ref?.name).toBe("order:create");
  });

  test("queryHandler returns typed HandlerRef", () => {
    let ref: { name: string } | undefined;
    defineFeature("test", (r) => {
      ref = r.queryHandler({
        name: "order:list",
        schema: z.object({}),
        handler: async () => [],
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });
    expect(ref?.name).toBe("order:list");
  });

  test("streamHandler registers on feature.streamHandlers with schema/access/handler intact", async () => {
    let ref: { name: string } | undefined;
    const feature = defineFeature("test", (r) => {
      ref = r.streamHandler({
        name: "chat:complete",
        schema: z.object({ prompt: z.string() }),
        handler: async function* (query) {
          yield `echo:${query.payload.prompt}`;
        },
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });
    expect(ref?.name).toBe("chat:complete");

    const stored = feature.streamHandlers["chat:complete"];
    expect(stored?.access).toEqual({
      openToAll: { reason: "test handler callable by any signed-in test user" },
    });

    const chunks: string[] = [];
    for await (const chunk of stored!.handler(
      { type: "chat:complete", payload: { prompt: "hi" }, user: createTestUser() },
      buildMinimalCtx(),
    )) {
      chunks.push(chunk as string);
    }
    expect(chunks).toEqual(["echo:hi"]);
  });

  test("r.defineEvent returns typed EventDef and registers on feature", () => {
    let eventRef: { name: string } | undefined;
    const feature = defineFeature("orders", (r) => {
      eventRef = r.defineEvent("order:created", z.object({ orderId: z.number() }), {
        piiFields: "none",
      });
    });

    // E.3: defineEvent returns the fully-qualified name so callers can
    // pass it straight to ctx.events.append without building the qn manually.
    expect(eventRef?.name).toBe("orders:event:order:created");
    expect(feature.events["order:created"]).toBeDefined();
    expect(feature.events["order:created"]?.schema).toBeDefined();
    // The stored def carries the qualified name too (registry will confirm).
    expect(feature.events["order:created"]?.name).toBe("orders:event:order:created");
  });

  test("setup-callback return is exposed as feature.exports (cross-feature pull-down)", () => {
    const feature = defineFeature("invoicing", (r) => {
      const config = r.config({
        keys: {
          defaultVat: createTenantConfig("number", { default: 19 }),
        },
      });
      return { config };
    });
    // Type-narrow access — `feature.exports.config.defaultVat` is typed
    // through the defineFeature<TExports> generic; if the generic regressed
    // to void, .exports would be `unknown` and these reads wouldn't compile.
    expect(feature.exports.config.defaultVat.name).toBe("invoicing:config:default-vat");
    expect(feature.exports.config.defaultVat.type).toBe("number");
  });

  test("setup with no return leaves exports undefined", () => {
    const feature = defineFeature("noop", () => {});
    expect(feature.exports).toBeUndefined();
  });

  test("registry prefixes event names with feature name", () => {
    const feature = defineFeature("orders", (r) => {
      r.defineEvent("order:created", z.object({ orderId: z.number() }), { piiFields: "none" });
    });
    const registry = createRegistry([feature]);
    expect(registry.getEvent("orders:event:order:created")).toBeDefined();
    expect(registry.getEvent("order:created")).toBeUndefined();
  });

  test("collects write handlers via object form (defineWriteHandler)", () => {
    const handler = defineWriteHandler({
      name: "user:create",
      schema: z.object({ email: z.email() }),
      access: { roles: ["Admin"] },
      handler: async (event) => {
        return { isSuccess: true, data: { id: 1, email: event.payload.email } };
      },
    });

    const feature = defineFeature("test", (r) => {
      r.writeHandler(handler);
    });

    expect(feature.writeHandlers["user:create"]).toBeDefined();
    expect(feature.writeHandlers["user:create"]?.name).toBe("user:create");
    expect(rolesOf(feature.writeHandlers["user:create"]?.access)).toEqual(["Admin"]);
  });

  test("collects query handlers with inferred types", () => {
    const schema = z.object({ userId: z.number() });

    const feature = defineFeature("test", (r) => {
      r.queryHandler({
        name: "user:detail",
        schema,
        handler: async (query) => {
          const _id: number = query.payload.userId;
          return { id: _id, email: "test@test.de" };
        },
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    expect(feature.queryHandlers["user:detail"]?.name).toBe("user:detail");
  });

  test("collects query handlers via object form (defineQueryHandler)", () => {
    const handler = defineQueryHandler({
      name: "user:list",
      schema: z.object({ limit: z.number().optional() }),
      handler: async () => {
        return [{ id: 1, email: "test@test.de" }];
      },
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    });

    const feature = defineFeature("test", (r) => {
      r.queryHandler(handler);
    });

    expect(feature.queryHandlers["user:list"]).toBeDefined();
    expect(feature.queryHandlers["user:list"]?.name).toBe("user:list");
  });

  test("collects translations", () => {
    const feature = defineFeature("test", (r) => {
      r.translations({
        keys: {
          "nav.title": { de: "Benutzer", en: "Users" },
          "field.email": { de: "E-Mail", en: "Email" },
        },
      });
    });

    expect(feature.translations["nav.title"]).toEqual({ de: "Benutzer", en: "Users" });
  });

  test("handlers can have access rules", () => {
    const feature = defineFeature("test", (r) => {
      r.writeHandler({
        name: "user:invite",
        schema: z.object({ email: z.string() }),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { roles: ["Admin", "SystemAdmin"] },
      });
    });

    expect(rolesOf(feature.writeHandlers["user:invite"]?.access)).toEqual(["Admin", "SystemAdmin"]);
  });

  test("r.uiHints() flows into the definition", () => {
    const feature = defineFeature("test", (r) => {
      r.uiHints({
        displayLabel: "Test Feature",
        category: "demo",
        recommended: true,
        configurableOptions: [
          { key: "fancy", label: "Fancy mode", type: "boolean", default: false },
        ],
      });
    });
    expect(feature.uiHints?.displayLabel).toBe("Test Feature");
    expect(feature.uiHints?.category).toBe("demo");
    expect(feature.uiHints?.recommended).toBe(true);
    expect(feature.uiHints?.configurableOptions).toEqual([
      { key: "fancy", label: "Fancy mode", type: "boolean", default: false },
    ]);
  });

  test("uiHints is absent when r.uiHints() is not called", () => {
    const feature = defineFeature("test", () => {});
    expect("uiHints" in feature).toBe(false);
  });

  test("r.uiHints() throws when called twice", () => {
    expect(() =>
      defineFeature("test", (r) => {
        r.uiHints({ displayLabel: "A" });
        r.uiHints({ displayLabel: "B" });
      }),
    ).toThrow(/r\.uiHints\(\) called twice/);
  });

  test("r.toggleable() throws when called twice", () => {
    expect(() =>
      defineFeature("test", (r) => {
        r.toggleable({ default: true });
        r.toggleable({ default: false });
      }),
    ).toThrow(/r\.toggleable\(\) called twice/);
  });

  test("r.envSchema() throws when called twice", () => {
    expect(() =>
      defineFeature("test", (r) => {
        r.envSchema(z.object({ FOO: z.string() }));
        r.envSchema(z.object({ BAR: z.string() }));
      }),
    ).toThrow(/r\.envSchema\(\) called twice/);
  });
});

// --- Field Factories ---

describe("field factories", () => {
  test("createTextField has sensible defaults", () => {
    const field = createTextField({ personal: false, reason: "test_fixture" });
    expect(field.type).toBe("text");
    expect(field.maxLength).toBe(200);
    expect(field.searchable).toBe(false);
    expect(field.required).toBe(false);
  });

  test("createTextField accepts overrides", () => {
    const field = createTextField({
      searchable: true,
      maxLength: 500,
      format: "email",
      personal: false,
      reason: "test_fixture",
    });
    expect(field.searchable).toBe(true);
    expect(field.maxLength).toBe(500);
    expect(field.format).toBe("email");
  });

  test("createBooleanField has sensible defaults", () => {
    const field = createBooleanField();
    expect(field.type).toBe("boolean");
    expect(field.default).toBe(false);
  });

  test("createSelectField requires options", () => {
    const field = createSelectField({ options: ["A", "B", "C"] as const });
    expect(field.type).toBe("select");
    expect(field.options).toEqual(["A", "B", "C"]);
  });
});

// --- createRegistry ---

describe("createRegistry", () => {
  test("creates registry from features", () => {
    const feature = defineFeature("admin", (r) => {
      r.entity(
        createEntity({
          name: "user",
          table: "Users",
          fields: {
            email: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
          },
        }),
      );
    });

    const registry = createRegistry([feature]);
    expect(registry.getFeature("admin")?.name).toBe("admin");
  });

  test("looks up entities across features", () => {
    const f1 = defineFeature("admin", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
    });
    const f2 = defineFeature("blog", (r) => {
      r.entity(createEntity({ name: "post", table: "Posts", fields: {} }));
    });

    const registry = createRegistry([f1, f2]);
    expect(registry.getEntity("user")?.table).toBe("Users");
    expect(registry.getEntity("post")?.table).toBe("Posts");
    expect(registry.getEntity("nonexistent")).toBeUndefined();
  });

  test("looks up handlers across features", () => {
    const f1 = defineFeature("admin", (r) => {
      r.writeHandler({
        name: "user:invite",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });
    const f2 = defineFeature("profile", (r) => {
      r.queryHandler({
        name: "profile:me",
        schema: z.object({}),
        handler: async () => ({ id: 1 }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    const registry = createRegistry([f1, f2]);
    expect(registry.getWriteHandler("admin:write:user:invite")?.name).toBe(
      "admin:write:user:invite",
    );
    expect(registry.getQueryHandler("profile:query:profile:me")?.name).toBe(
      "profile:query:profile:me",
    );
  });

  test("throws on duplicate entity names (same feature name)", () => {
    const f1 = defineFeature("shared", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
    });
    const f2 = defineFeature("shared", (r) => {
      r.entity(createEntity({ name: "user", table: "Users2", fields: {} }));
    });

    // Duplicate feature name throws first
    expect(() => createRegistry([f1, f2])).toThrow(/duplicate feature.*shared/i);
  });

  test("duplicate entity name across features throws", () => {
    const f1 = defineFeature("a", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
    });
    const f2 = defineFeature("b", (r) => {
      r.entity(createEntity({ name: "user", table: "Users2", fields: {} }));
    });

    expect(() => createRegistry([f1, f2])).toThrow(/duplicate entity.*user/i);
  });

  test("different features can have same handler short name (prefixed differently)", () => {
    const f1 = defineFeature("a", (r) => {
      r.writeHandler({
        name: "user:invite",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });
    const f2 = defineFeature("b", (r) => {
      r.writeHandler({
        name: "user:invite",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    // No error — "a:write:user:invite" and "b:write:user:invite" are distinct
    const registry = createRegistry([f1, f2]);
    expect(registry.getWriteHandler("a:write:user:invite")?.name).toBe("a:write:user:invite");
    expect(registry.getWriteHandler("b:write:user:invite")?.name).toBe("b:write:user:invite");
  });

  test("throws on duplicate feature names", () => {
    const f1 = defineFeature("admin", () => {});
    const f2 = defineFeature("admin", () => {});

    expect(() => createRegistry([f1, f2])).toThrow(/duplicate feature.*admin/i);
  });

  test("merges translations with feature prefix (i18next namespace)", () => {
    const f1 = defineFeature("admin", (r) => {
      r.translations({ keys: { "nav.title": { de: "Admin", en: "Admin" } } });
    });
    const f2 = defineFeature("profile", (r) => {
      r.translations({ keys: { "nav.title": { de: "Profil", en: "Profile" } } });
    });

    const registry = createRegistry([f1, f2]);
    const all = registry.getAllTranslations();
    // Keys prefixed with featureName: (colon = i18next namespace)
    expect(all["admin:nav.title"]).toEqual({ de: "Admin", en: "Admin" });
    expect(all["profile:nav.title"]).toEqual({ de: "Profil", en: "Profile" });
  });

  // A feature that already qualifies its own translation keys (nav
  // labels referencing "featureName:..." verbatim, see cap-counter) must not
  // be double-prefixed — else server-side t() can never resolve them.
  test("does not double-prefix translation keys that already carry the feature's own namespace", () => {
    const f = defineFeature("cap-counter", (r) => {
      r.translations({
        keys: { "cap-counter:nav.cap-list": { de: "Limits", en: "Caps" } },
      });
    });

    const registry = createRegistry([f]);
    const all = registry.getAllTranslations();
    expect(all["cap-counter:nav.cap-list"]).toEqual({ de: "Limits", en: "Caps" });
    expect(all["cap-counter:cap-counter:nav.cap-list"]).toBeUndefined();
  });

  test("treats a full kebab-QN handler key of a camelCase feature as qualified", () => {
    const f = defineFeature("channelTexts", (r) => {
      r.translations({
        keys: {
          "channel-texts:write:generate:title": { en: "Generate" },
          "write:generate:field:vehicleId": { en: "Vehicle" },
        },
      });
    });

    const all = createRegistry([f]).getAllTranslations();
    expect(all["channel-texts:write:generate:title"]).toEqual({ en: "Generate" });
    expect(all["channelTexts:channel-texts:write:generate:title"]).toBeUndefined();
    expect(all["channelTexts:write:generate:field:vehicleId"]).toEqual({ en: "Vehicle" });
  });

  test("throws when write handler is not entity-mapped in feature with field-access", () => {
    const feature = defineFeature("hr", (r) => {
      r.entity(
        createEntity({
          name: "employee",
          table: "employees",
          fields: {
            name: createTextField({ personal: false, reason: "test_fixture" }),
            salary: createTextField({
              access: { write: ["Admin"] },
              personal: false,
              reason: "test_fixture",
            }),
          },
        }),
      );
      // Handler name "promote" has no entity prefix → can't be mapped
      r.writeHandler({
        name: "promote",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    expect(() => createRegistry([feature])).toThrow(/hr:write:promote.*not mapped.*entity:verb/i);
  });

  test("allows unmapped write handlers when feature has no field-access rules", () => {
    const feature = defineFeature("admin", (r) => {
      r.entity(
        createEntity({
          name: "setting",
          table: "settings",
          fields: { key: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      // No field-access rules on entity → "reset" without entity prefix is fine
      r.writeHandler({
        name: "reset",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    expect(() => createRegistry([feature])).not.toThrow();
  });

  test("entity-mapped handlers pass validation with field-access", () => {
    const feature = defineFeature("hr", (r) => {
      r.entity(
        createEntity({
          name: "employee",
          table: "employees",
          fields: {
            name: createTextField({ personal: false, reason: "test_fixture" }),
            salary: createTextField({
              access: { write: ["Admin"] },
              personal: false,
              reason: "test_fixture",
            }),
          },
        }),
      );
      // "employee:promote" follows convention → mapped to entity "employee"
      r.writeHandler({
        name: "employee:promote",
        schema: z.object({}),
        handler: async () => ({
          isSuccess: true,
          data: null,
        }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    expect(() => createRegistry([feature])).not.toThrow();
  });

  describe("custom queries in a feature with a writeOnly field", () => {
    const openAccess = {
      openToAll: { reason: "test handler callable by any signed-in test user" },
    } as const;

    function featureWithQuery(
      queryExtras: { resultEntity?: string; unfilteredResult?: { reason: string } },
      handlerName = "overview",
    ) {
      return defineFeature("vault", (r) => {
        r.entity(
          createEntity({
            name: "secret",
            table: "secrets",
            fields: {
              apiKey: createTextField({ personal: "tenant", find: "secret", writeOnly: true }),
            },
          }),
        );
        r.queryHandler({
          name: handlerName,
          schema: z.object({}),
          handler: async () => ({ rows: [] }),
          access: openAccess,
          ...queryExtras,
        });
      });
    }

    test("a query without resultEntity or unfilteredResult fails the boot", () => {
      expect(() => createRegistry([featureWithQuery({})])).toThrow(
        /vault:query:overview.*declares no resultEntity/i,
      );
    });

    test("an unmapped colon query without resultEntity fails the boot", () => {
      expect(() => createRegistry([featureWithQuery({}, "report:overview")])).toThrow(
        /vault:query:report:overview.*declares no resultEntity/i,
      );
    });

    test("an entity-mapped colon query boots", () => {
      expect(() => createRegistry([featureWithQuery({}, "secret:overview")])).not.toThrow();
    });

    test("resultEntity lets the feature boot", () => {
      expect(() => createRegistry([featureWithQuery({ resultEntity: "secret" })])).not.toThrow();
    });

    test("a placeholder unfilteredResult reason fails the boot", () => {
      expect(() =>
        createRegistry([featureWithQuery({ unfilteredResult: { reason: "todo" } })]),
      ).toThrow(/unfilteredResult/);
    });

    test("a resultEntity that is not registered fails the boot", () => {
      expect(() => createRegistry([featureWithQuery({ resultEntity: "ghost" })])).toThrow(
        /resultEntity "ghost" is not a registered entity/,
      );
    });

    test("resultEntity together with unfilteredResult fails the boot", () => {
      expect(() =>
        createRegistry([
          featureWithQuery({
            resultEntity: "secret",
            unfilteredResult: { reason: "returns only a count, never secret rows" },
          }),
        ]),
      ).toThrow(/both resultEntity and unfilteredResult/);
    });
  });

  test("throws when dotted query handler references unknown entity (typo protection)", () => {
    const feature = defineFeature("hr", (r) => {
      r.entity(
        createEntity({
          name: "employee",
          table: "employees",
          fields: {
            salary: createTextField({
              access: { read: ["Admin"] },
              personal: false,
              reason: "test_fixture",
            }),
          },
        }),
      );
      r.writeHandler({
        name: "employee:create",
        schema: z.object({}),
        handler: async () => ({
          isSuccess: true,
          data: null,
        }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      // Typo: "emp" instead of "employee"
      r.queryHandler({
        name: "emp:list",
        schema: z.object({}),
        handler: async () => [],
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    expect(() => createRegistry([feature])).toThrow(/emp:list.*entity-bound.*no matching entity/i);
  });

  test("allows standalone query handlers without dot in features with field-access", () => {
    const feature = defineFeature("hr", (r) => {
      r.entity(
        createEntity({
          name: "employee",
          table: "employees",
          fields: {
            salary: createTextField({
              access: { read: ["Admin"] },
              personal: false,
              reason: "test_fixture",
            }),
          },
        }),
      );
      r.writeHandler({
        name: "employee:create",
        schema: z.object({}),
        handler: async () => ({
          isSuccess: true,
          data: null,
        }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      // Standalone queries — no colon, intentionally not entity-bound; they declare that no employee rows leave
      r.queryHandler({
        name: "dashboard",
        unfilteredResult: { reason: "returns a fixed aggregate, no employee rows" },
        schema: z.object({}),
        handler: async () => ({ total: 42 }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.queryHandler({
        name: "orgChart",
        unfilteredResult: { reason: "returns a fixed aggregate, no employee rows" },
        schema: z.object({}),
        handler: async () => [],
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });

    expect(() => createRegistry([feature])).not.toThrow();
  });

  test("returns searchable fields for entity", () => {
    const feature = defineFeature("admin", (r) => {
      r.entity(
        createEntity({
          name: "user",
          table: "Users",
          fields: {
            email: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
            firstName: createTextField({ personal: false, reason: "test_fixture" }),
            lastName: createTextField({
              searchable: true,
              personal: false,
              reason: "test_fixture",
            }),
            isEnabled: createBooleanField(),
          },
        }),
      );
    });

    const registry = createRegistry([feature]);
    expect(registry.getSearchableFields("user")).toEqual(["email", "lastName"]);
    expect(registry.getSearchableFields("nonexistent")).toEqual([]);
  });

  test("returns searchable reference fields for entity, without leaking them into getSearchableFields", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "customer",
          table: "Customers",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            note: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
            customerId: {
              type: "reference",
              entity: "customer",
              labelField: "name",
              searchable: true,
            },
          },
        }),
      );
    });

    const registry = createRegistry([feature]);
    // Meili invariant: the search-index build reads getSearchableFields, and
    // a reference field is never text-indexed there — it's resolved via a
    // live DB lookup at query time instead (getSearchableReferences).
    expect(registry.getSearchableFields("order")).toEqual(["note"]);
    expect(registry.getSearchableReferences("order")).toEqual([
      { fieldName: "customerId", targetEntityName: "customer", labelField: "name" },
    ]);
    expect(registry.getSearchableReferences("nonexistent")).toEqual([]);
  });

  test("throws at boot when a searchable reference field has no explicit labelField", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "customer",
          table: "Customers",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            customerId: { type: "reference", entity: "customer", searchable: true },
          },
        }),
      );
    });

    expect(() => createRegistry([feature])).toThrow(/labelField/);
  });

  test("throws at boot when searchable is combined with multiple on a reference field", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "tag",
          table: "Tags",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "post",
          table: "Posts",
          fields: {
            tagIds: {
              type: "reference",
              entity: "tag",
              labelField: "name",
              searchable: true,
              multiple: true,
            },
          },
        }),
      );
    });

    expect(() => createRegistry([feature])).toThrow(/multiple/);
  });

  test("throws at boot when a searchable reference targets an encrypted labelField", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "customer",
          table: "Customers",
          fields: {
            name: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
          },
        }),
      );
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            customerId: {
              type: "reference",
              entity: "customer",
              labelField: "name",
              searchable: true,
            },
          },
        }),
      );
    });

    expect(() => createRegistry([feature])).toThrow(/encrypted\/PII/);
  });

  test('throws at boot when a searchable reference targets a PII labelField without find: "fuzzy" (no plaintext index)', () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "contact",
          table: "Contacts",
          fields: { displayName: createTextField({ personal: "self", find: "exact" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            contactId: {
              type: "reference",
              entity: "contact",
              labelField: "displayName",
              searchable: true,
            },
          },
        }),
      );
    });

    expect(() => createRegistry([feature])).toThrow(/encrypted\/PII/);
  });

  test('does not throw when a searchable reference targets a PII labelField with find: "fuzzy" (derived search index)', () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "contact",
          table: "Contacts",
          fields: { displayName: createTextField({ personal: "self", find: "fuzzy" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            contactId: {
              type: "reference",
              entity: "contact",
              labelField: "displayName",
              searchable: true,
            },
          },
        }),
      );
    });

    expect(() => createRegistry([feature])).not.toThrow();
  });

  test("returns sortable reference fields for entity, without leaking them into getSortableFields", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "customer",
          table: "Customers",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            note: createTextField({ sortable: true, personal: false, reason: "test_fixture" }),
            customerId: {
              type: "reference",
              entity: "customer",
              labelField: "name",
              sortable: true,
            },
          },
        }),
      );
    });

    const registry = createRegistry([feature]);
    // getSortableFields lists plain columns the read path can ORDER BY
    // directly — a reference sorts through its target's label instead.
    expect(registry.getSortableFields("order")).toEqual(["note"]);
    expect(registry.getSortableReferences("order")).toEqual([
      { fieldName: "customerId", targetEntityName: "customer", labelField: "name" },
    ]);
    expect(registry.getSortableReferences("nonexistent")).toEqual([]);
  });

  test("resolves a cross-feature sortable reference to its bare entity name", () => {
    const users = defineFeature("users", (r) => {
      r.entity(
        createEntity({
          name: "user",
          table: "Users",
          fields: { email: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
    });
    const crm = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "ticket",
          table: "Tickets",
          fields: {
            ownerId: {
              type: "reference",
              entity: "users:user",
              labelField: "email",
              sortable: true,
            },
          },
        }),
      );
    });

    const registry = createRegistry([users, crm]);
    expect(registry.getSortableReferences("ticket")).toEqual([
      { fieldName: "ownerId", targetEntityName: "user", labelField: "email" },
    ]);
  });

  test("optionsQuery leaves searchable/sortable on the labelField column", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "customer",
          table: "Customers",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.queryHandler({
        name: "customer:options",
        schema: z.object({}),
        handler: async () => [],
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            customerId: {
              type: "reference",
              entity: "customer",
              labelField: "name",
              optionsQuery: "crm:query:customer:options",
              searchable: true,
              sortable: true,
            },
          },
        }),
      );
    });

    const registry = createRegistry([feature]);
    expect(registry.getSortableReferences("order")).toEqual([
      { fieldName: "customerId", targetEntityName: "customer", labelField: "name" },
    ]);
    expect(registry.getSearchableReferences("order")).toEqual([
      { fieldName: "customerId", targetEntityName: "customer", labelField: "name" },
    ]);
  });

  test("throws at boot when a sortable reference field has no explicit labelField", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "customer",
          table: "Customers",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            customerId: { type: "reference", entity: "customer", sortable: true },
          },
        }),
      );
    });

    expect(() => createRegistry([feature])).toThrow(/labelField/);
  });

  test("throws at boot when a sortable reference field uses labelField: 'id'", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "customer",
          table: "Customers",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            customerId: {
              type: "reference",
              entity: "customer",
              labelField: "id",
              sortable: true,
            },
          },
        }),
      );
    });

    expect(() => createRegistry([feature])).toThrow(/labelField/);
  });

  test("throws at boot when sortable is combined with multiple on a reference field", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(
        createEntity({
          name: "tag",
          table: "Tags",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "post",
          table: "Posts",
          fields: {
            tagIds: {
              type: "reference",
              entity: "tag",
              labelField: "name",
              sortable: true,
              multiple: true,
            },
          },
        }),
      );
    });

    expect(() => createRegistry([feature])).toThrow(/multiple/);
  });
});

// --- Access ---

describe("hasAccess", () => {
  test.each([
    { userRoles: ["Admin"], requiredRoles: ["Admin"], expected: true },
    { userRoles: ["Admin"], requiredRoles: ["Admin", "SystemAdmin"], expected: true },
    { userRoles: ["Employee"], requiredRoles: ["Admin", "SystemAdmin"], expected: false },
    { userRoles: ["Admin", "Employee"], requiredRoles: ["Employee"], expected: true },
    { userRoles: [], requiredRoles: ["Admin"], expected: false },
    // Empty required-roles list denies everyone under default-deny.
    { userRoles: ["Admin"], requiredRoles: [], expected: false },
  ])(
    "user $userRoles vs required $requiredRoles → $expected",
    ({ userRoles, requiredRoles, expected }) => {
      const user = createTestUser({ roles: userRoles });
      expect(hasAccess(user, { roles: requiredRoles })).toBe(expected);
    },
  );

  test("missing access rule denies access (default-deny)", () => {
    const user = createTestUser({ roles: ["Employee"] });
    expect(hasAccess(user, undefined)).toBe(false);
  });

  test("openToAll grants access to any authenticated user", () => {
    const user = createTestUser({ roles: ["Employee"] });
    expect(
      hasAccess(user, {
        openToAll: { reason: "test handler callable by any signed-in test user" },
      }),
    ).toBe(true);
  });

  test("openToAll grants access even to user with no roles", () => {
    const user = createTestUser({ roles: [] });
    expect(
      hasAccess(user, {
        openToAll: { reason: "test handler callable by any signed-in test user" },
      }),
    ).toBe(true);
  });

  test.each([{ openToAll: false }, { openToAll: {} }])(
    "malformed openToAll %p denies access instead of crashing",
    (access) => {
      const user = createTestUser({ roles: ["Employee"] });
      // @cast-boundary test — simulates JSON/Designer input that doesn't match the static union
      expect(hasAccess(user, access as unknown as AccessRule)).toBe(false);
    },
  );

  test.each([
    {
      userRoles: ["Hausmeister"],
      rule: { roles: ["anonymous"], anySignedIn: true } as const,
      expected: true,
    },
    {
      userRoles: ["anonymous"],
      rule: { roles: ["anonymous"], anySignedIn: true } as const,
      expected: true,
    },
    // Without the anonymous role the flag is not a public rule and widens nothing.
    {
      userRoles: ["Hausmeister"],
      rule: { roles: ["Admin"], anySignedIn: true } as const,
      expected: false,
    },
    { userRoles: ["Hausmeister"], rule: { roles: ["anonymous"] } as const, expected: false },
  ])("user $userRoles vs $rule → $expected", ({ userRoles, rule, expected }) => {
    expect(hasAccess(createTestUser({ roles: userRoles }), rule)).toBe(expected);
  });
});

// --- Entity with softDelete ---

describe("entity options", () => {
  test("softDelete defaults to false", () => {
    const entity = createEntity({ name: "entity", table: "Users", fields: {} });
    expect(entity.softDelete).toBe(false);
  });

  test("softDelete can be enabled", () => {
    const entity = createEntity({ name: "entity", table: "Users", fields: {}, softDelete: true });
    expect(entity.softDelete).toBe(true);
  });
});

// --- Sortable fields ---

describe("sortable fields", () => {
  test("createTextField supports sortable property", () => {
    const field = createTextField({ sortable: true, personal: false, reason: "test_fixture" });
    expect(field.sortable).toBe(true);
  });

  test("sortable defaults to false", () => {
    const field = createTextField({ personal: false, reason: "test_fixture" });
    expect(field.sortable).toBe(false);
  });

  test("registry returns sortable fields for entity", () => {
    const feature = defineFeature("sortTest", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: {
            name: createTextField({ sortable: true, personal: false, reason: "test_fixture" }),
            email: createTextField({ personal: false, reason: "test_fixture" }),
            rank: createTextField({ sortable: true, personal: false, reason: "test_fixture" }),
          },
        }),
      );
    });

    const registry = createRegistry([feature]);
    expect(registry.getSortableFields("item")).toEqual(["name", "rank"]);
    expect(registry.getSortableFields("nonexistent")).toEqual([]);
  });
});

// --- createApp with role validation ---

describe("createApp", () => {
  test("validates feature roles against app-defined roles", () => {
    const feature = defineFeature("admin", (r) => {
      r.writeHandler({
        name: "admin.action",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { roles: ["SuperAdmin"] },
      });
    });

    expect(() =>
      createApp({
        roles: ["Admin", "User"] as const,
        features: [feature],
      }),
    ).toThrow(/unknown role.*SuperAdmin/i);
  });

  test("passes when all roles are valid", () => {
    const feature = defineFeature("admin", (r) => {
      r.writeHandler({
        name: "admin.action",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { roles: ["Admin"] },
      });
    });

    expect(() =>
      createApp({
        roles: ["Admin", "User"] as const,
        features: [feature],
      }),
    ).not.toThrow();
  });

  test("validates stream handler roles against app-defined roles", () => {
    const feature = defineFeature("admin", (r) => {
      r.streamHandler({
        name: "admin.tail",
        schema: z.object({}),
        handler: async function* () {},
        access: { roles: ["SuperAdmin"] },
      });
    });

    expect(() =>
      createApp({
        roles: ["Admin", "User"] as const,
        features: [feature],
      }),
    ).toThrow(/unknown role.*SuperAdmin/i);
  });

  test("passes when stream handler roles are valid", () => {
    const feature = defineFeature("admin", (r) => {
      r.streamHandler({
        name: "admin.tail",
        schema: z.object({}),
        handler: async function* () {},
        access: { roles: ["Admin"] },
      });
    });

    expect(() =>
      createApp({
        roles: ["Admin", "User"] as const,
        features: [feature],
      }),
    ).not.toThrow();
  });

  test("createApp returns registry", () => {
    const feature = defineFeature("test", () => {});
    const app = createApp({ roles: ["Admin"] as const, features: [feature] });
    expect(app.registry.getFeature("test")?.name).toBe("test");
  });

  test("softDeleteDefault is true by default, configurable via softDelete", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
    });

    const app1 = createApp({ roles: ["Admin"], features: [feature] });
    expect(app1.softDeleteDefault).toBe(true);

    const app2 = createApp({ roles: ["Admin"], features: [feature], softDelete: false });
    expect(app2.softDeleteDefault).toBe(false);
  });

  test("currencies includes defaults and custom additions", () => {
    const feature = defineFeature("test", () => {});
    const app = createApp({
      roles: ["Admin"],
      features: [feature],
      currencies: ["BHD", "SAR"],
    });
    expect(app.currencies).toContain("EUR");
    expect(app.currencies).toContain("BHD");
    expect(app.currencies).toContain("SAR");
  });

  test("rejects money field without defaultCurrency on entity", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: { total: createMoneyField({ required: true }) },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      "has money fields but no defaultCurrency",
    );
  });

  // A literal currency source is only meaningful for a code the app
  // knows — a typo would otherwise render and submit an unformattable amount.
  function literalCurrencyFeature(code: string) {
    return defineFeature("test", (r) => {
      r.entity({
        ...createEntity({
          table: "Invoices",
          defaultCurrency: "EUR",
          fields: { total: { type: "money", currency: { kind: "literal", code } } },
        } as never),
        name: "invoice",
      });
    });
  }

  test("rejects currency: { kind: 'literal' } with a code outside the currencies list", () => {
    expect(() =>
      createApp({ roles: ["Admin"], features: [literalCurrencyFeature("EURO")] }),
    ).toThrow(/code: "EURO" \} which is not in the currencies list/);
  });

  test("accepts currency: { kind: 'literal' } with a code from the currencies list", () => {
    expect(() =>
      createApp({ roles: ["Admin"], features: [literalCurrencyFeature("EUR")] }),
    ).not.toThrow();
  });

  test("rejects a money currency source with an unknown kind", () => {
    const feature = defineFeature("test", (r) => {
      r.entity({
        ...createEntity({
          table: "Invoices",
          defaultCurrency: "EUR",
          fields: { total: { type: "money", currency: { kind: "literall", code: "CHF" } } },
        } as never),
        name: "invoice",
      });
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      /unknown currency kind "literall"/,
    );
  });

  test("accepts currency: { kind: 'tenant' }", () => {
    const feature = defineFeature("test", (r) => {
      r.entity({
        ...createEntity({
          table: "Invoices",
          defaultCurrency: "EUR",
          fields: { total: { type: "money", currency: { kind: "tenant" } } },
        } as never),
        name: "invoice",
      });
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).not.toThrow();
  });

  test("rejects an unknown literal code on an actionForm screen field too", () => {
    const feature = defineFeature("test", (r) => {
      r.writeHandler({
        name: "invoice:pay",
        schema: { _type: "stub" } as never,
        handler: async () => ({ isSuccess: true, data: {} }) as never,
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "invoice-pay",
        type: "actionForm",
        handler: "test:write:invoice:pay",
        fields: { amount: { type: "money", currency: { kind: "literal", code: "EURO" } } } as never,
        layout: { sections: [{ title: "Pay", fields: ["amount"] }] } as never,
      });
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      /Screen "invoice-pay" in feature "test", money field "amount"/,
    );
  });

  // hasMoneyField used to only look at top-level fields, so an entity whose
  // only money lives inside an embedded-list sub-schema (e.g. invoice lines
  // with no top-level money field) slipped past this check — its cells and
  // totals would then silently render in entity.defaultCurrency ?? "EUR"
  // regardless of the app's actual currency.
  test("rejects an entity whose only money field is nested in an embedded list", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: {
            lines: createEmbeddedListField({ amount: { type: "money", required: true } }),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      "has money fields but no defaultCurrency",
    );
  });

  test("rejects unknown defaultCurrency", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: { total: createMoneyField() },
          defaultCurrency: "FAKE",
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'defaultCurrency "FAKE" which is not in the currencies list',
    );
  });

  test("accepts money field with valid defaultCurrency", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: { total: createMoneyField({ required: true }) },
          defaultCurrency: "EUR",
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).not.toThrow();
  });

  test("accepts custom currency when added to app config", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: { total: createMoneyField() },
          defaultCurrency: "BHD",
        }),
      );
    });
    expect(() =>
      createApp({ roles: ["Admin"], features: [feature], currencies: ["BHD"] }),
    ).not.toThrow();
  });

  test("rejects embedded field with empty schema", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            // biome-ignore lint/suspicious/noExplicitAny: testing invalid input
            meta: createEmbeddedField({} as any),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow("empty schema");
  });

  test("rejects embedded sub-field with invalid type", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            address: createEmbeddedField({
              // biome-ignore lint/suspicious/noExplicitAny: testing invalid input
              street: { type: "embedded" as any },
            }),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'invalid type "embedded"',
    );
  });

  test("rejects embedded sub-field with unknown type", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            address: createEmbeddedField({
              // biome-ignore lint/suspicious/noExplicitAny: testing invalid input
              street: { type: "uuid" as any },
            }),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'invalid type "uuid"',
    );
  });

  test("rejects decimal sub-field with invalid scale", () => {
    const featureWithScale = (scale: number) =>
      defineFeature("test", (r) => {
        r.entity(
          createEntity({
            name: "doc",
            table: "Docs",
            fields: {
              items: createEmbeddedField({
                qty: { type: "decimal", scale },
              }),
            },
          }),
        );
      });
    for (const scale of [-1, 1.5, 16]) {
      expect(() => createApp({ roles: ["Admin"], features: [featureWithScale(scale)] })).toThrow(
        `invalid scale ${scale}`,
      );
    }
    expect(() => createApp({ roles: ["Admin"], features: [featureWithScale(3)] })).not.toThrow();
  });

  test("accepts valid embedded field with all sub-field types", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            meta: createEmbeddedField({
              label: { type: "text", allowPlaintext: "fixture", required: true },
              count: { type: "number" },
              active: { type: "boolean" },
              created: { type: "date" },
              amount: { type: "money" },
              qty: { type: "decimal", scale: 3 },
            }),
          },
          // meta.amount is money nested in an embedded field — needs a
          // defaultCurrency the same as a top-level money field would.
          defaultCurrency: "EUR",
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).not.toThrow();
  });

  test("rejects embedded select sub-field with empty options", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            lines: createEmbeddedListField({
              status: { type: "select", options: [] },
            }),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow("has empty options");
  });

  test("rejects embedded-list minItems greater than maxItems", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            lines: createEmbeddedListField(
              { accountId: { type: "text", allowPlaintext: "fixture" } },
              { minItems: 3, maxItems: 1 },
            ),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      "greater than maxItems",
    );
  });

  test("rejects embedded-list required:true combined with minItems:0", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            lines: createEmbeddedListField(
              { accountId: { type: "text", allowPlaintext: "fixture" } },
              { required: true, minItems: 0 },
            ),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      "required:true and minItems:0",
    );
  });

  test("rejects derived cell referencing an unknown sub-field", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            lines: createEmbeddedListField(
              { qty: { type: "number" }, price: { type: "number" }, total: { type: "number" } },
              { derived: { total: { op: "multiply", from: ["qty", "unknownField"] } } },
            ),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'derived cell "total" reading unknown sub-field "unknownField"',
    );
  });

  test("rejects totals referencing a non-numeric sub-field", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            lines: createEmbeddedListField(
              { label: { type: "text", allowPlaintext: "fixture" }, amount: { type: "number" } },
              { totals: ["label"] },
            ),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'lists "label" in totals, but it is not a number/money/decimal sub-field',
    );
  });

  test("rejects a labelled totals entry with an empty from", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            lines: createEmbeddedListField(
              { amount: { type: "number" } },
              { totals: [{ label: "doc.net", from: [] }] },
            ),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'totals entry "doc.net" with an empty "from"',
    );
  });

  test("rejects a labelled totals entry whose from names an unknown sub-field", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            lines: createEmbeddedListField(
              { amount: { type: "number" } },
              { totals: [{ label: "doc.gross", from: ["amount", "vatAmount"] }] },
            ),
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'lists "vatAmount" in totals, but it is not a number/money/decimal sub-field',
    );
  });

  test("rejects totalsMatch entry whose sub-field is not a money sub-field", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: {
            total: createMoneyField({ required: true }),
            lines: createEmbeddedListField(
              { qty: { type: "number" } },
              { totalsMatch: { qty: "total" } },
            ),
          },
          defaultCurrency: "EUR",
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'has a totalsMatch entry for "qty", which is not a money sub-field',
    );
  });

  test("rejects totalsMatch entry whose sibling field is not a money field on the entity", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: {
            title: createTextField({ personal: false, reason: "test_fixture" }),
            lines: createEmbeddedListField(
              { amount: { type: "money" } },
              { totalsMatch: { amount: "title" } },
            ),
          },
          defaultCurrency: "EUR",
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'mapping "amount" to sibling field "title", which is not a money field on entity "invoice"',
    );
  });

  test("rejects totalsMatch entry whose sibling field does not exist on the entity", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: {
            lines: createEmbeddedListField(
              { amount: { type: "money" } },
              { totalsMatch: { amount: "ghostTotal" } },
            ),
          },
          defaultCurrency: "EUR",
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'mapping "amount" to sibling field "ghostTotal", which is not a money field on entity "invoice"',
    );
  });

  test("accepts a valid totalsMatch entry", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: {
            total: createMoneyField({ required: true }),
            lines: createEmbeddedListField(
              { amount: { type: "money" } },
              { totalsMatch: { amount: "total" } },
            ),
          },
          defaultCurrency: "EUR",
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).not.toThrow();
  });

  test("rejects totalsMatch on a plain (non-list) embedded field", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: {
            total: createMoneyField({ required: true }),
            meta: createEmbeddedField(
              { amount: { type: "money" } },
              { totalsMatch: { amount: "total" } },
            ),
          },
          defaultCurrency: "EUR",
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      "which is only valid on an embedded LIST field (multiple: true)",
    );
  });

  test("rejects transitions on non-select field", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: { title: createTextField({ personal: false, reason: "test_fixture" }) },
          transitions: {
            title: { a: ["b"] },
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'type is "text" (must be "select")',
    );
  });

  test("rejects transitions with unknown state", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: {
            status: createSelectField({ options: ["draft", "sent", "paid"] as const }),
          },
          transitions: {
            status: {
              draft: ["sent"],
              sent: ["paid"],
              paid: ["unknown_state"],
            },
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow('"unknown_state"');
  });

  test("rejects transitions for unknown field", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: { title: createTextField({ personal: false, reason: "test_fixture" }) },
          transitions: {
            nonExistent: { a: ["b"] },
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).toThrow(
      'unknown field "nonExistent"',
    );
  });

  test("accepts valid transitions matching select options", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "invoice",
          table: "Invoices",
          fields: {
            status: createSelectField({
              options: ["draft", "sent", "paid", "cancelled"] as const,
            }),
          },
          transitions: {
            status: {
              draft: ["sent"],
              sent: ["paid", "cancelled"],
              paid: [],
              cancelled: [],
            },
          },
        }),
      );
    });
    expect(() => createApp({ roles: ["Admin"], features: [feature] })).not.toThrow();
  });
});

// --- r.requires() ---

describe("r.requires()", () => {
  test("feature with satisfied dependency boots fine", () => {
    const config = defineFeature("config", () => {});
    const invoicing = defineFeature("invoicing", (r) => {
      r.requires({ features: ["config"] });
    });

    expect(() => createRegistry([config, invoicing])).not.toThrow();
  });

  test("feature with missing dependency fails at boot", () => {
    const invoicing = defineFeature("invoicing", (r) => {
      r.requires({ features: ["config"] });
    });

    expect(() => createRegistry([invoicing])).toThrow(
      /feature "invoicing" requires feature "config" which is not registered/i,
    );
  });

  test("multiple requires all validated", () => {
    const invoicing = defineFeature("invoicing", (r) => {
      r.requires({ features: ["config", "files"] });
    });
    const config = defineFeature("config", () => {});

    expect(() => createRegistry([config, invoicing])).toThrow(
      /feature "invoicing" requires feature "files" which is not registered/i,
    );
  });

  test("requires stores dependency names on feature", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.requires({ features: ["config", "files"] });
    });

    expect(feature.requires).toEqual(["config", "files"]);
  });

  test("optionalRequires stores optional dependency names", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.requires({ features: ["config"] });
      r.optionalRequires({ features: ["tags", "customFields"] });
    });

    expect(feature.requires).toEqual(["config"]);
    expect(feature.optionalRequires).toEqual(["tags", "customFields"]);
  });

  test("missing optionalRequires does not throw in registry", () => {
    const f1 = defineFeature("a", (r) => {
      r.optionalRequires({ features: ["nonexistent"] });
    });

    // No error — optional dependency is not enforced
    expect(() => createRegistry([f1])).not.toThrow();
  });

  test("missing required feature still throws in registry", () => {
    const f1 = defineFeature("a", (r) => {
      r.requires({ features: ["nonexistent"] });
    });

    expect(() => createRegistry([f1])).toThrow(/requires.*nonexistent/i);
  });
});

// --- r.config() ---

describe("r.config()", () => {
  test("registers config keys on feature", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.config({
        keys: {
          defaultVat: {
            type: "number",
            default: 19,
            scope: "tenant",
            access: { write: ["Admin"], read: ["all"] },
          },
        },
      });
    });

    expect(feature.configKeys["defaultVat"]).toBeDefined();
    expect(feature.configKeys["defaultVat"]?.type).toBe("number");
    expect(feature.configKeys["defaultVat"]?.scope).toBe("tenant");
  });

  test("registry stores config keys with feature prefix", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.config({
        keys: {
          defaultVat: {
            type: "number",
            default: 19,
            scope: "tenant",
            access: { write: ["Admin"], read: ["all"] },
          },
          showNetPrices: {
            type: "boolean",
            default: true,
            scope: "user",
            access: { write: ["all"], read: ["all"] },
          },
        },
      });
    });

    const registry = createRegistry([feature]);
    expect(registry.getConfigKey("invoicing:config:default-vat")).toBeDefined();
    expect(registry.getConfigKey("invoicing:config:default-vat")?.type).toBe("number");
    expect(registry.getConfigKey("invoicing:config:show-net-prices")?.scope).toBe("user");
    expect(registry.getConfigKey("nonexistent:config:key")).toBeUndefined();
  });

  test("getAllConfigKeys returns all keys across features", () => {
    const f1 = defineFeature("invoicing", (r) => {
      r.config({
        keys: {
          vat: {
            type: "number",
            default: 19,
            scope: "tenant",
            access: { write: ["Admin"], read: ["all"] },
          },
        },
      });
    });
    const f2 = defineFeature("notifications", (r) => {
      r.config({
        keys: {
          push: {
            type: "boolean",
            default: true,
            scope: "user",
            access: { write: ["all"], read: ["all"] },
          },
        },
      });
    });

    const registry = createRegistry([f1, f2]);
    const all = registry.getAllConfigKeys();
    expect(all.size).toBe(2);
    expect(all.has("invoicing:config:vat")).toBe(true);
    expect(all.has("notifications:config:push")).toBe(true);
  });

  test("throws on duplicate config key across features", () => {
    const f1 = defineFeature("a", (r) => {
      r.config({
        keys: {
          key1: { type: "text", scope: "system", access: { write: ["Admin"], read: ["all"] } },
        },
      });
    });
    // Same feature name = duplicate feature error (already tested)
    // Different feature name but same qualified key is impossible since prefix differs
    // So this test verifies the same feature can't register twice
    const f2 = defineFeature("a", (r) => {
      r.config({
        keys: {
          key1: { type: "text", scope: "system", access: { write: ["Admin"], read: ["all"] } },
        },
      });
    });

    expect(() => createRegistry([f1, f2])).toThrow(/duplicate feature/i);
  });

  test("encrypted config key is stored", () => {
    const feature = defineFeature("integration", (r) => {
      r.config({
        keys: {
          apiSecret: {
            type: "text",
            scope: "tenant",
            encrypted: true,
            access: { write: ["SystemAdmin"], read: ["SystemAdmin"] },
          },
        },
      });
    });

    const registry = createRegistry([feature]);
    expect(registry.getConfigKey("integration:config:api-secret")?.encrypted).toBe(true);
  });

  test("returns typed handles with qualified names", () => {
    // Capture in the setup closure — that's where the generic resolves
    // to the literal key shape.
    let handles!: {
      readonly defaultVat: { readonly name: string; readonly type: "number" };
      readonly showNetPrices: { readonly name: string; readonly type: "boolean" };
    };
    defineFeature("invoicing", (r) => {
      handles = r.config({
        keys: {
          defaultVat: createTenantConfig("number", { default: 19 }),
          showNetPrices: createUserConfig("boolean", { default: true }),
        },
      });
    });

    expect(handles.defaultVat.name).toBe("invoicing:config:default-vat");
    expect(handles.defaultVat.type).toBe("number");
    expect(handles.showNetPrices.name).toBe("invoicing:config:show-net-prices");
    expect(handles.showNetPrices.type).toBe("boolean");
  });

  test("camelCase feature + key are kebab-cased in the handle name", () => {
    let handles!: { readonly monthlyTotalCents: { readonly name: string } };
    defineFeature("billingCore", (r) => {
      handles = r.config({
        keys: {
          monthlyTotalCents: createSystemConfig("number", { default: 0 }),
        },
      });
    });
    expect(handles.monthlyTotalCents.name).toBe("billing-core:config:monthly-total-cents");
  });

  test("createApp validates config key roles", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.config({
        keys: {
          vat: {
            type: "number",
            default: 19,
            scope: "tenant",
            access: { write: ["FakeRole"], read: ["all"] },
          },
        },
      });
    });

    expect(() => createApp({ roles: ["Admin"] as const, features: [feature] })).toThrow(
      /unknown role.*FakeRole/i,
    );
  });

  test("createApp allows 'all' and 'system' as special roles", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.config({
        keys: {
          vat: {
            type: "number",
            default: 19,
            scope: "tenant",
            access: { write: ["system"], read: ["all"] },
          },
        },
      });
    });

    expect(() => createApp({ roles: ["Admin"] as const, features: [feature] })).not.toThrow();
  });
});

// --- r.config() single-key overload ---

describe("r.config() single-key overload", () => {
  test("returns a bare handle with the same qualified name the multi-key form would produce", () => {
    let viaSingleKey!: { readonly name: string; readonly type: "boolean" };
    let viaMultiKey!: { readonly defaultVat: { readonly name: string; readonly type: "number" } };
    defineFeature("invoicing", (r) => {
      viaSingleKey = r.config({
        keys: { enabled: createTenantConfig("boolean", { default: false }) },
      }).enabled;
    });
    defineFeature("invoicing2", (r) => {
      viaMultiKey = r.config({
        keys: { defaultVat: createTenantConfig("number", { default: 19 }) },
      });
    });

    expect(viaSingleKey.name).toBe("invoicing:config:enabled");
    expect(viaSingleKey.type).toBe("boolean");
    // Structural check: the single-key form's handle is exactly what
    // {keys:{one}} would have produced for that single key — same shape,
    // same qualification scheme.
    expect(viaMultiKey.defaultVat.name).toBe("invoicing2:config:default-vat");
  });

  test("registers the key on the feature exactly like the multi-key form would", () => {
    const feature = defineFeature("shop", (r) => {
      r.config({ keys: { maxItems: createTenantConfig("number", { default: 10 }) } }).maxItems;
    });
    expect(feature.configKeys["maxItems"]).toBeDefined();
    expect(feature.configKeys["maxItems"]?.type).toBe("number");
    expect(feature.configKeys["maxItems"]?.scope).toBe("tenant");

    const registry = createRegistry([feature]);
    expect(registry.getConfigKey("shop:config:max-items")).toBeDefined();
  });

  test("camelCase feature + key are kebab-cased in the handle name", () => {
    let handle!: { readonly name: string };
    defineFeature("billingCore", (r) => {
      handle = r.config({
        keys: { monthlyTotalCents: createSystemConfig("number", { default: 0 }) },
      }).monthlyTotalCents;
    });
    expect(handle.name).toBe("billing-core:config:monthly-total-cents");
  });
});

// --- Relations ---

describe("r.relation()", () => {
  test("registers belongsTo relation", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "user",
          table: "Users",
          fields: { departmentId: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.entity(
        createEntity({
          name: "department",
          table: "Departments",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.relation({
        entity: "user",
        name: "department",
        type: "belongsTo",
        target: "department",
        foreignKey: "departmentId",
      });
    });

    expect(feature.relations["user"]).toBeDefined();
    expect(feature.relations["user"]?.["department"]?.type).toBe("belongsTo");
  });

  test("registers manyToMany relation", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
      r.entity(
        createEntity({
          name: "role",
          table: "Roles",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.relation({
        entity: "user",
        name: "roles",
        type: "manyToMany",
        target: "role",
        through: { table: "UserRoles", sourceKey: "userId", targetKey: "roleId" },
      });
    });

    const rel = feature.relations["user"]?.["roles"];
    expect(rel?.type).toBe("manyToMany");
    if (rel?.type === "manyToMany") {
      expect(rel.through.table).toBe("UserRoles");
    }
  });

  test("registers hasMany relation", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(createEntity({ name: "department", table: "Departments", fields: {} }));
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
      r.relation({
        entity: "department",
        name: "users",
        type: "hasMany",
        target: "user",
        foreignKey: "departmentId",
      });
    });

    expect(feature.relations["department"]?.["users"]?.type).toBe("hasMany");
  });
});

describe("registry relations", () => {
  test("getRelations returns relations within same feature", () => {
    const f1 = defineFeature("users", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
      r.entity(
        createEntity({
          name: "role",
          table: "Roles",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.relation({
        entity: "user",
        name: "roles",
        type: "manyToMany",
        target: "role",
        through: { table: "UserRoles", sourceKey: "userId", targetKey: "roleId" },
      });
    });

    const registry = createRegistry([f1]);
    const rels = registry.getRelations("user");
    expect(rels["roles"]).toMatchObject({ type: "manyToMany", target: "role" });
  });

  test("throws on relation to non-existent entity", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
      r.relation({
        entity: "user",
        name: "ghost",
        type: "belongsTo",
        target: "nonexistent",
        foreignKey: "ghostId",
      });
    });

    expect(() => createRegistry([feature])).toThrow(/nonexistent.*does not exist/i);
  });

  test("second relation with same name on same entity overwrites in feature definition", () => {
    // Within a single feature, the second r.relation() call overwrites the first
    const f1 = defineFeature("a", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
      r.entity(createEntity({ name: "role", table: "Roles", fields: {} }));
      r.relation({
        entity: "user",
        name: "roles",
        type: "manyToMany",
        target: "role",
        through: { table: "UR1", sourceKey: "userId", targetKey: "roleId" },
      });
      r.relation({
        entity: "user",
        name: "roles",
        type: "manyToMany",
        target: "role",
        through: { table: "UR2", sourceKey: "userId", targetKey: "roleId" },
      });
    });

    const registry = createRegistry([f1]);
    const rels = registry.getRelations("user");
    // Last write wins
    expect((rels["roles"] as { through: { table: string } }).through.table).toBe("UR2");
  });

  test("getRelations aggregates relations on the same entity from two different features", () => {
    const core = defineFeature("core", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
      r.entity(createEntity({ name: "role", table: "Roles", fields: {} }));
      r.relation({
        entity: "user",
        name: "roles",
        type: "manyToMany",
        target: "role",
        through: { table: "UserRoles", sourceKey: "userId", targetKey: "roleId" },
      });
    });
    const billing = defineFeature("billing", (r) => {
      r.entity(createEntity({ name: "invoice", table: "Invoices", fields: {} }));
      r.relation({
        entity: "user",
        name: "invoices",
        type: "hasMany",
        target: "invoice",
        foreignKey: "userId",
      });
    });

    const registry = createRegistry([core, billing]);
    const rels = registry.getRelations("user");
    expect(Object.keys(rels).sort()).toEqual(["invoices", "roles"]);
  });
});

// --- Global Search (new tenant-based API) ---

describe("global search", () => {
  test("searches across entity types in same tenant", async () => {
    const { createInMemorySearchAdapter } = await import("../../search/index.ts");
    const adapter = createInMemorySearchAdapter();
    await adapter.configure("00000000-0000-4000-8000-000000000001", {
      searchableFields: ["email", "name", "title"],
    });

    await adapter.index("00000000-0000-4000-8000-000000000001", {
      entityType: "user",
      entityId: 1,
      weight: 10,
      fields: { email: "marc@test.de", name: "Marc" },
    });
    await adapter.index("00000000-0000-4000-8000-000000000001", {
      entityType: "project",
      entityId: 10,
      weight: 5,
      fields: { title: "Marc's Project" },
    });

    const results = await adapter.search("00000000-0000-4000-8000-000000000001", "marc");
    expect(results).toHaveLength(2);
    expect(results[0]?.entityType).toBe("user"); // higher weight
    expect(results[1]?.entityType).toBe("project");
  });

  test("no filter = all types, filterType = one type", async () => {
    const { createInMemorySearchAdapter } = await import("../../search/index.ts");
    const adapter = createInMemorySearchAdapter();
    await adapter.configure("00000000-0000-4000-8000-000000000001", { searchableFields: ["name"] });

    await adapter.index("00000000-0000-4000-8000-000000000001", {
      entityType: "user",
      entityId: 1,
      weight: 1,
      fields: { name: "Marc" },
    });
    await adapter.index("00000000-0000-4000-8000-000000000001", {
      entityType: "project",
      entityId: 10,
      weight: 1,
      fields: { name: "Kumiko" },
    });

    const all = await adapter.search("00000000-0000-4000-8000-000000000001", "marc");
    expect(all).toHaveLength(1);
    expect(all[0]?.entityType).toBe("user");

    const projects = await adapter.search("00000000-0000-4000-8000-000000000001", "kumiko", {
      filterType: "project",
    });
    expect(projects).toHaveLength(1);
    expect(projects[0]?.entityType).toBe("project");
  });
});

// --- Boot Validation: dangling references ---

describe("registry boot validation", () => {
  test("throws for lifecycle hook targeting non-existent handler", () => {
    const feature = defineFeature("test", (r) => {
      r.hook({ type: "postSave", target: "nonexistent.handler", handler: async () => {} });
    });

    expect(() => createRegistry([feature])).toThrow(/postSave.*nonexistent.*never fire/i);
  });

  test("throws for job event trigger targeting non-existent handler", () => {
    const feature = defineFeature("test", (r) => {
      r.job({ name: "myJob", trigger: { on: "ghost-handler" }, handler: async () => {} });
    });

    expect(() => createRegistry([feature])).toThrow(/my-job.*ghost-handler.*no event/i);
  });

  test("multi-trigger: r.job accepts an array of trigger refs", () => {
    const feature = defineFeature("shop", (r) => {
      r.entity(createEntity({ name: "order", table: "Orders", fields: {} }));
      r.writeHandler({
        name: "order:create",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.writeHandler({
        name: "order:cancel",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      // One job body, two triggers — a DRY pattern for fan-out cases.
      r.job({
        name: "fanout",
        trigger: { on: ["order.created", "order.deleted"] },
        handler: async () => {},
      });
    });
    const registry = createRegistry([feature]);
    const job = registry.getJob("shop:job:fanout");
    expect(job).toBeDefined();
    if (job && "on" in job.trigger) {
      expect(job.trigger.on).toEqual(["order.created", "order.deleted"]);
    }
  });

  test("multi-trigger: one of the targets is missing → boot rejection", () => {
    const feature = defineFeature("shop", (r) => {
      r.entity(createEntity({ name: "order", table: "Orders", fields: {} }));
      r.writeHandler({
        name: "order:create",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      // order.created is an entity event, ghost.created names no entity — the second trigger is dangling
      r.job({
        name: "fanout",
        trigger: { on: ["order.created", "ghost.created"] },
        handler: async () => {},
      });
    });
    expect(() => createRegistry([feature])).toThrow(/fanout.*ghost.*no event/i);
  });

  test("throws for extension usage referencing non-existent extension", () => {
    const feature = defineFeature("test", (r) => {
      r.applyExtension({ name: "nonexistent", entity: "user" });
    });

    expect(() => createRegistry([feature])).toThrow(/nonexistent.*does not exist/i);
  });

  test("allows valid hook targets", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(createEntity({ name: "item", table: "Items", fields: {} }));
      r.writeHandler({
        name: "item.create",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true, data: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.hook({ type: "postSave", target: "item.create", handler: async () => {} });
    });

    expect(() => createRegistry([feature])).not.toThrow();
  });

  test("allows cron and manual job triggers (no handler reference)", () => {
    const feature = defineFeature("test", (r) => {
      r.job({ name: "cleanup", trigger: { cron: "0 * * * *" }, handler: async () => {} });
      r.job({ name: "sync", trigger: { manual: true }, handler: async () => {} });
    });

    expect(() => createRegistry([feature])).not.toThrow();
  });

  test("runIn flows through r.job into the registry", () => {
    const feature = defineFeature("test", (r) => {
      r.job({
        name: "cleanup-api",
        trigger: { manual: true },
        runIn: "api",
        handler: async () => {},
      });
      r.job({
        name: "cleanup-worker",
        trigger: { manual: true },
        runIn: "worker",
        handler: async () => {},
      });
      r.job({ name: "cleanup-default", trigger: { manual: true }, handler: async () => {} });
    });

    const registry = createRegistry([feature]);
    const jobs = registry.getAllJobs();
    expect(jobs.get("test:job:cleanup-api")?.runIn).toBe("api");
    expect(jobs.get("test:job:cleanup-worker")?.runIn).toBe("worker");
    // Omitted runIn stays undefined in the registry — the consumer (JobRunner)
    // resolves the default to "worker" at dispatch time, not at registration.
    expect(jobs.get("test:job:cleanup-default")?.runIn).toBeUndefined();
  });

  test("registry rejects job runIn='both' (Lane-Queue would over-dispatch)", () => {
    // TS-level JobRunIn = Exclude<RunIn, "both"> already rejects this; the
    // runtime guard exists for config-driven or cast-through paths.
    const feature = defineFeature("test", (r) => {
      r.job({
        name: "bad",
        trigger: { manual: true },
        runIn: "both" as unknown as "api" | "worker",
        handler: async () => {},
      });
    });

    expect(() => createRegistry([feature])).toThrow(
      /runIn "both".*must be pinned to a single lane/i,
    );
  });

  test("registry rejects MSP runIn with an unknown literal", () => {
    const feature = defineFeature("test", (r) => {
      r.multiStreamProjection({
        name: "msp",
        runIn: "everywhere" as unknown as "api",
        // defineFeature refuses an empty apply-map, so declare a dummy event
        // handler — the test is about the runIn-literal guard in registry.ts,
        // not about MSP-empty-apply.
        apply: { "some:event": async () => {} },
      });
    });

    expect(() => createRegistry([feature])).toThrow(/invalid runIn "everywhere"/i);
  });
});
