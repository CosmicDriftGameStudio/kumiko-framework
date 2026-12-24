import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { createTenantConfig, createUserConfig } from "../config-helpers.ts";
import { createEntity, createRegistry, defineFeature } from "../index.ts";
import type { FeatureDefinition } from "../types/feature.ts";
import { ANY_USER } from "./_schema-fixtures.ts";
import { stubQuery, stubWrite, textEntity } from "./boot-fixtures.ts";

type Setup = (r: FeatureRegistrar) => void;

const empty: Setup = () => {};
const noop = async () => {};
const bare = (name: string, table = `${name}s`) => createEntity({ name, table, fields: {} });
const registryOf = (features: Record<string, Setup>) =>
  createRegistry(Object.entries(features).map(([name, setup]) => defineFeature(name, setup)));

// Bypasses defineFeature(), which fills every slot. A definition cast at a system boundary can
// leave slots undefined, which the type forbids but createRegistry must survive.
function handBuilt(overrides: Record<string, unknown> = {}): FeatureDefinition {
  const base = { name: "probe", requires: [], optionalRequires: [] };
  return { ...base, ...overrides } as unknown as FeatureDefinition;
}

const chat = {
  name: "chat:complete",
  schema: z.object({ prompt: z.string() }),
  handler: async function* () {},
  access: ANY_USER,
  rateLimit: { per: "ip+handler", limit: 5, windowSeconds: 60 },
} as const;
const chatting: Setup = (r) => {
  r.streamHandler(chat);
};

describe("lookup across features", () => {
  const registry = registryOf({
    admin: (r) => {
      r.entity(bare("user", "Users"));
      r.writeHandler(stubWrite("user:invite", { data: null }));
      r.queryHandler(stubQuery("user:list", { result: [] }));
      r.streamHandler(chat);
      r.defineEvent("user:invited", z.object({}), { piiFields: "none" });
      r.translations({ keys: { "nav.title": { de: "Admin", en: "Admin" } } });
    },
    blog: (r) => {
      r.entity(bare("post", "Posts"));
      r.writeHandler(stubWrite("user:invite", { data: null }));
      r.queryHandler(stubQuery("user:list", { result: [] }));
      r.streamHandler(chat);
      r.translations({ keys: { "nav.title": { de: "Profil", en: "Profile" } } });
    },
  });

  test("features and entities are found by their bare name", () => {
    expect(registry.getFeature("admin")?.name).toBe("admin");
    expect(registry.getEntity("user")?.table).toBe("Users");
    expect(registry.getEntity("post")?.table).toBe("Posts");
    expect(registry.getEntity("nonexistent")).toBeUndefined();
  });

  test("equal short names stay apart under their feature prefix", () => {
    for (const feature of ["admin", "blog"]) {
      const write = `${feature}:write:user:invite`;
      expect(registry.getWriteHandler(write)?.name).toBe(write);
      const query = `${feature}:query:user:list`;
      expect(registry.getQueryHandler(query)?.name).toBe(query);
      // The map getQueryHandler and getStreamHandler read from, not a copy that can drift.
      expect(registry.getAllQueryHandlers().get(query)).toBe(registry.getQueryHandler(query));
      const stream = `${feature}:stream:chat:complete`;
      expect(registry.getStreamHandler(stream)).toMatchObject({ ...chat, name: stream });
      expect(registry.getAllStreamHandlers().get(stream)).toBe(registry.getStreamHandler(stream));
    }
    expect(registry.getAllTranslations()).toEqual({
      "admin:nav.title": { de: "Admin", en: "Admin" },
      "blog:nav.title": { de: "Profil", en: "Profile" },
    });
  });

  test("events are only found by their qualified name", () => {
    expect(registry.getEvent("admin:event:user:invited")).toBeDefined();
    expect(registry.getEvent("user:invited")).toBeUndefined();
  });

  test("an empty registry returns empty handler maps", () => {
    expect(createRegistry([]).getAllQueryHandlers().size).toBe(0);
    expect(createRegistry([]).getAllStreamHandlers().size).toBe(0);
  });
});

// Nav labels may already carry "featureName:"; the server's t() cannot resolve a double prefix.
test("translation keys that carry their feature's namespace are not prefixed again", () => {
  const registry = registryOf({
    "cap-counter": (r) => {
      r.translations({ keys: { "cap-counter:nav.cap-list": { de: "Limits", en: "Caps" } } });
    },
    channelTexts: (r) => {
      r.translations({
        keys: {
          "channel-texts:write:generate:title": { en: "Generate" },
          "write:generate:field:vehicleId": { en: "Vehicle" },
        },
      });
    },
  });
  expect(registry.getAllTranslations()).toEqual({
    "cap-counter:nav.cap-list": { de: "Limits", en: "Caps" },
    "channel-texts:write:generate:title": { en: "Generate" },
    "channelTexts:write:generate:field:vehicleId": { en: "Vehicle" },
  });
});

test("config keys of all features are found by their kebab-cased qualified name", () => {
  const { keys } = {
    keys: {
      defaultVat: createTenantConfig("number", { default: 19 }),
      apiSecret: createTenantConfig("text", { encrypted: true }),
    },
  };
  const registry = registryOf({
    invoicing: (r) => {
      r.config({ keys });
    },
    notifications: (r) => {
      r.config({ keys: { push: createUserConfig("boolean", { default: true }) } });
    },
  });

  expect(registry.getConfigKey("invoicing:config:default-vat")?.type).toBe("number");
  expect(registry.getConfigKey("invoicing:config:api-secret")?.encrypted).toBe(true);
  expect(registry.getConfigKey("notifications:config:push")?.scope).toBe("user");
  expect(registry.getConfigKey("nonexistent:config:key")).toBeUndefined();
  expect([...registry.getAllConfigKeys().keys()].sort()).toEqual([
    "invoicing:config:api-secret",
    "invoicing:config:default-vat",
    "notifications:config:push",
  ]);
});

describe("relations", () => {
  const roles = (table: string) =>
    ({
      type: "manyToMany",
      target: "role",
      through: { table, sourceKey: "userId", targetKey: "roleId" },
    }) as const;
  const invoices = { type: "hasMany", target: "invoice", foreignKey: "userId" } as const;

  test("are aggregated per entity across features, a repeated name wins", () => {
    const registry = registryOf({
      core: (r) => {
        r.entity(bare("user"));
        r.entity(bare("role"));
        r.relation({ entity: "user", name: "roles", ...roles("UR1") });
        r.relation({ entity: "user", name: "roles", ...roles("UR2") });
      },
      billing: (r) => {
        r.entity(bare("invoice"));
        r.relation({ entity: "user", name: "invoices", ...invoices });
      },
    });
    expect(registry.getRelations("user")).toEqual({ roles: roles("UR2"), invoices });
  });
});

describe("extension selectors", () => {
  const selecting =
    (extension: string): Setup =>
    (r) => {
      const { provider } = r.config({
        keys: { provider: createTenantConfig("text", { default: "" }) },
      });
      r.extensionSelector(extension, provider);
    };
  const foundation: Setup = (r) => {
    r.extendsRegistrar("probeTransport", { onRegister: () => undefined });
    selecting("probeTransport")(r);
  };

  test("a valid selector is registered, usages carry the owning feature", () => {
    const registry = registryOf({
      "probe-foundation": foundation,
      "probe-smtp": (r) => r.applyExtension({ name: "probeTransport", entity: "smtp" }),
    });
    expect(registry.getAllExtensionSelectors().get("probeTransport")).toBe(
      "probe-foundation:config:provider",
    );
    expect(registry.getExtensionUsages("probeTransport")[0]?.featureName).toBe("probe-smtp");
  });

  test.each<[string, Record<string, Setup>, RegExp]>([
    [
      "a duplicate across features",
      { foundation, rival: selecting("probeTransport") },
      /Duplicate extension selector/,
    ],
    [
      "an undeclared extension",
      { orphan: selecting("ghostTransport") },
      /no feature registers that extension/,
    ],
    [
      "an unknown config key",
      {
        typo: (r) => {
          r.extendsRegistrar("probeTransport", { onRegister: () => undefined });
          r.extensionSelector("probeTransport", "typo:config:does-not-exist");
        },
      },
      /unknown config key/,
    ],
    [
      "a second declaration in the same feature",
      {
        double: (r) => {
          selecting("probeTransport")(r);
          r.extensionSelector("probeTransport", "double:config:provider");
        },
      },
      /declared twice/,
    ],
  ])("%s throws", (_case, features, message) => {
    expect(() => registryOf(features)).toThrow(message);
  });
});

describe("secret namespaces", () => {
  const hooks = { name: "hooks", label: { en: "Hooks" }, scope: "tenant" } as const;

  test("resolve keys under their prefix and stay out of the fixed secret keys", () => {
    const registry = registryOf({ billing: (r) => r.secretNamespace(hooks) });
    expect(registry.findSecretNamespace("billing:hooks.deploy")?.shortName).toBe("hooks");
    expect(registry.findSecretNamespace("billing:other.deploy")).toBeUndefined();
    expect(registry.getAllSecretKeys().size).toBe(0);
  });

  test("the same prefix registered by two features throws", () => {
    const secretNamespaces = { hooks: { ...hooks, qualifiedPrefix: "billing:hooks." } };
    const features = ["first", "second"].map((name) => handBuilt({ name, secretNamespaces }));
    expect(() => createRegistry(features)).toThrow(
      /Secret namespace "billing:hooks\." registered multiple times/,
    );
  });
});

describe("jobs", () => {
  test("triggers and runIn reach the registry", () => {
    const registry = registryOf({
      shop: (r) => {
        r.entity(bare("order"));
        r.writeHandler(stubWrite("order:create", { data: null }));
        r.writeHandler(stubWrite("order:cancel", { data: null }));
        const on = ["order.created", "order.deleted"];
        r.job({ name: "fanout", trigger: { on }, handler: noop });
        r.job({ name: "cron", trigger: { cron: "0 * * * *" }, handler: noop, runIn: "api" });
        r.job({ name: "manual", trigger: { manual: true }, handler: noop, runIn: "worker" });
      },
    });

    expect(registry.getJob("shop:job:fanout")?.trigger).toEqual({
      on: ["order.created", "order.deleted"],
    });
    // Stays undefined here; JobRunner resolves the "worker" default at dispatch time.
    expect(registry.getJob("shop:job:fanout")?.runIn).toBeUndefined();
    expect(registry.getAllJobs().get("shop:job:cron")?.runIn).toBe("api");
    expect(registry.getAllJobs().get("shop:job:manual")?.runIn).toBe("worker");
  });
});

describe("createRegistry accepts", () => {
  const slots = { postSave: undefined, preDelete: undefined, postDelete: undefined };
  test.each<[string, Record<string, unknown>]>([
    ["entities + entityHooks omitted", {}],
    ["entities: undefined", { entities: undefined }],
    [
      "entityHooks with every slot undefined",
      { entities: {}, entityHooks: { ...slots, postQuery: undefined } },
    ],
    ["entityHooks map itself undefined", { entities: {}, entityHooks: undefined }],
  ])("a hand-built feature with %s", (_case, overrides) => {
    expect(() => createRegistry([handBuilt(overrides)])).not.toThrow();
  });

  test.each<[string, Record<string, Setup>]>([
    [
      "a satisfied dependency",
      { config: empty, invoicing: (r) => r.requires({ features: ["config"] }) },
    ],
    [
      "a missing optional dependency",
      { a: (r) => r.optionalRequires({ features: ["nonexistent"] }) },
    ],
    [
      "a hook on an existing handler",
      {
        items: (r) => {
          r.entity(bare("item"));
          r.writeHandler(stubWrite("item.create", { data: null }));
          r.hook({ type: "postSave", target: "item.create", handler: noop });
        },
      },
    ],
    [
      "a sub-structured short name whose prefix resembles the feature name",
      { invoices: (r) => r.queryHandler(stubQuery("invoice:mark-paid", { result: {} })) },
    ],
  ])("%s", (_case, features) => {
    expect(() => registryOf(features)).not.toThrow();
  });
});

describe("createRegistry rejects", () => {
  const users =
    (table: string): Setup =>
    (r) => {
      r.entity(bare("user", table));
    };

  test.each<[string, Setup, Setup, RegExp]>([
    ["with the same entity", users("Users"), users("Users2"), /duplicate feature.*shared/i],
    ["without content", empty, empty, /duplicate feature.*shared/i],
  ])("a duplicate feature %s", (_case, first, second, message) => {
    const features = [defineFeature("shared", first), defineFeature("shared", second)];
    expect(() => createRegistry(features)).toThrow(message);
  });

  test.each<[string, Record<string, Setup>, RegExp]>([
    [
      "the same entity name across features",
      { a: users("Users"), b: users("Users2") },
      /duplicate entity.*user/i,
    ],
    [
      "feature names that kebab-collide on a stream handler",
      { "kebab-dup": chatting, kebabDup: chatting },
      /Duplicate stream handler/,
    ],
    [
      "an already fully-qualified query short name",
      { orch: (r) => r.queryHandler(stubQuery("orch:query:duplicate-candidates")) },
      /double-qualification/,
    ],
    [
      "a missing dependency",
      { invoicing: (r) => r.requires({ features: ["config"] }) },
      /feature "invoicing" requires feature "config" which is not registered/i,
    ],
    [
      "one of several dependencies missing",
      { config: empty, invoicing: (r) => r.requires({ features: ["config", "files"] }) },
      /feature "invoicing" requires feature "files" which is not registered/i,
    ],
    [
      "a relation to a non-existent entity",
      {
        test: (r) => {
          r.entity(bare("user"));
          const ghost = {
            type: "belongsTo",
            target: "nonexistent",
            foreignKey: "ghostId",
          } as const;
          r.relation({ entity: "user", name: "ghost", ...ghost });
        },
      },
      /nonexistent.*does not exist/i,
    ],
    [
      "a lifecycle hook on a non-existent handler",
      { test: (r) => r.hook({ type: "postSave", target: "nonexistent.handler", handler: noop }) },
      /postSave.*nonexistent.*never fire/i,
    ],
    [
      "a job trigger on a non-existent handler",
      { test: (r) => r.job({ name: "myJob", trigger: { on: "ghost-handler" }, handler: noop }) },
      /my-job.*ghost-handler.*no event/i,
    ],
    [
      // order.created is an entity event; ghost.created names no entity.
      "a multi-trigger job with one missing target",
      {
        test: (r) => {
          r.entity(bare("order"));
          r.writeHandler(stubWrite("order:create", { data: null }));
          const on = ["order.created", "ghost.created"];
          r.job({ name: "fanout", trigger: { on }, handler: noop });
        },
      },
      /fanout.*ghost.*no event/i,
    ],
    [
      "a usage of a non-existent extension",
      { test: (r) => r.applyExtension({ name: "nonexistent", entity: "user" }) },
      /nonexistent.*does not exist/i,
    ],
    // TS excludes "both" already; the runtime guard covers config-driven or cast-through paths.
    [
      "a job with runIn 'both' (the lane queue would over-dispatch)",
      {
        test: (r) => {
          const runIn = "both" as unknown as "api" | "worker";
          r.job({ name: "bad", trigger: { manual: true }, runIn, handler: noop });
        },
      },
      /runIn "both".*must be pinned to a single lane/i,
    ],
    [
      "a multi-stream projection with an unknown runIn",
      {
        test: (r) => {
          r.multiStreamProjection({
            name: "msp",
            runIn: "everywhere" as unknown as "api",
            // defineFeature refuses an empty apply-map.
            apply: { "some:event": noop },
          });
        },
      },
      /invalid runIn "everywhere"/i,
    ],
    // createRegistry delegates to validateExtensionPreSaveWiring, which validateBoot shares.
    [
      "an extension preSave on an entity without mapped write handlers",
      {
        "cap-ext": (r) => {
          r.extendsRegistrar("credit-cap", { hooks: { preSave: async (changes) => changes } });
        },
        "money-horse": (r) => {
          r.requires({ features: ["cap-ext"] });
          r.entity(textEntity("credit", ["name"], "Credits"));
          r.writeHandler(stubWrite("doSomething"));
          r.applyExtension({ name: "credit-cap", entity: "credit" });
        },
      },
      /no write handler is entity-mapped to "credit"/i,
    ],
  ])("%s", (_case, features, message) => {
    expect(() => registryOf(features)).toThrow(message);
  });
});
