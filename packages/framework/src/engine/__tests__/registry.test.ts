import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { createRegistry } from "../registry.ts";
import type { FeatureDefinition } from "../types/feature.ts";
import { stubQuery, stubWrite, textEntity } from "./boot-fixtures.ts";

// Hand-built FeatureDefinition that bypasses defineFeature() — the latter
// initializes every slot (entities, entityHooks, …) to an empty map. A
// FeatureDefinition assembled off that path (cast at a system boundary) can
// leave slots `undefined`, which the type forbids but createRegistry's
// entity-iteration paths must survive: `Object.entries/values(undefined)`
// throws. The double-cast is the deliberate type-violation that reproduces it.
function bareFeature(overrides: Record<string, unknown> = {}): FeatureDefinition {
  return {
    name: "probe",
    requires: [],
    optionalRequires: [],
    ...overrides,
  } as unknown as FeatureDefinition;
}

const OPEN = { openToAll: { reason: "test handler callable by any signed-in test user" } };

function streamFeature(featureName: string) {
  return defineFeature(featureName, (r) => {
    r.streamHandler({
      name: "chat:complete",
      schema: z.object({}),
      handler: async function* () {},
      access: OPEN,
    });
  });
}

function crudFeature(featureName: string, entityName: string) {
  const entity = createEntity({
    name: entityName,
    table: `registry_test_${entityName}s`,
    fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
  });
  return defineFeature(featureName, (r) => {
    r.crud(entity, { write: { access: { roles: ["Admin"] } }, read: { access: OPEN } });
  });
}

describe("createRegistry slot robustness", () => {
  // Regression (#95/#98/#210): defineFeature fills every slot, so only a hand-built partial
  // feature reaches createRegistry's `Object.{keys,values}(undefined)` paths.
  const hooks = { postSave: undefined, preDelete: undefined, postDelete: undefined };

  test.each<[string, Record<string, unknown>]>([
    ["entities + entityHooks omitted", {}],
    ["entities: undefined", { entities: undefined }],
    [
      "entityHooks with every slot undefined",
      { entities: {}, entityHooks: { ...hooks, postQuery: undefined } },
    ],
    ["entityHooks map itself undefined", { entities: {}, entityHooks: undefined }],
  ])("tolerates %s", (_case, overrides) => {
    expect(() => createRegistry([bareFeature(overrides)])).not.toThrow();
  });
});

describe("getAllQueryHandlers", () => {
  test("returns every query handler, qualified, across multiple features", () => {
    const registry = createRegistry([
      crudFeature("registry-test-task", "task"),
      crudFeature("registry-test-note", "note"),
    ]);
    const handlers = registry.getAllQueryHandlers();
    const taskList = "registry-test-task:query:task:list";

    expect(handlers.get(taskList)).toBeDefined();
    expect(handlers.get("registry-test-note:query:note:list")).toBeDefined();
    // Same Map instance getQueryHandler reads from, not a copy that can drift.
    expect(handlers.get(taskList)).toBe(registry.getQueryHandler(taskList));
  });

  test("empty registry returns an empty map, not undefined", () => {
    expect(createRegistry([]).getAllQueryHandlers().size).toBe(0);
  });
});

describe("getAllStreamHandlers", () => {
  test("returns every stream handler, qualified, across multiple features", () => {
    const registry = createRegistry([
      streamFeature("registry-test-ai"),
      streamFeature("registry-test-other"),
    ]);
    const handlers = registry.getAllStreamHandlers();
    const aiChat = "registry-test-ai:stream:chat:complete";

    expect(handlers.get(aiChat)).toBeDefined();
    expect(handlers.get("registry-test-other:stream:chat:complete")).toBeDefined();
    // Same Map instance getStreamHandler reads from, not a copy that can drift.
    expect(handlers.get(aiChat)).toBe(registry.getStreamHandler(aiChat));
  });

  test("empty registry returns an empty map, not undefined", () => {
    expect(createRegistry([]).getAllStreamHandlers().size).toBe(0);
  });

  test("same short name across features qualifies independently, no collision", () => {
    const features = [streamFeature("registry-test-dup-a"), streamFeature("registry-test-dup-b")];
    expect(() => createRegistry(features)).not.toThrow();
  });

  test("feature names that kebab-collide throw on the qualified stream-handler clash", () => {
    // Different raw names (the Duplicate-feature guard stays quiet), same toKebab() result.
    const features = [
      streamFeature("registry-test-kebab-dup"),
      streamFeature("registryTestKebabDup"),
    ];
    expect(() => createRegistry(features)).toThrow(/Duplicate stream handler/);
  });

  test("object-form streamHandler registration preserves schema/access/rateLimit", () => {
    const schema = z.object({ prompt: z.string() });
    const handler = async function* () {};
    const rateLimit = { per: "ip+handler", limit: 5, windowSeconds: 60 } as const;
    const feature = defineFeature("registry-test-object-form", (r) => {
      r.streamHandler({ name: "chat:complete", schema, handler, access: OPEN, rateLimit });
    });

    const registry = createRegistry([feature]);
    const registered = registry.getStreamHandler("registry-test-object-form:stream:chat:complete");

    expect(registered).toBeDefined();
    expect(registered?.schema).toBe(schema);
    expect(registered?.handler).toBe(handler);
    expect(registered?.access).toEqual(OPEN);
    expect(registered?.rateLimit).toEqual({ per: "ip+handler", limit: 5, windowSeconds: 60 });
  });
});

describe("double-qualified handler names", () => {
  test("an already fully-qualified query short name throws at definition", () => {
    expect(() =>
      defineFeature("registry-test-ai-orch", (r) => {
        r.queryHandler(
          stubQuery("registry-test-ai-orch:query:duplicate-candidates", { result: {} }),
        );
      }),
    ).toThrow(/double-qualification/);
  });

  test("allows a sub-structured short name whose prefix resembles the feature name", () => {
    const feature = defineFeature("registry-test-invoices", (r) => {
      r.queryHandler(stubQuery("invoice:mark-paid", { result: {} }));
    });
    expect(() => createRegistry([feature])).not.toThrow();
  });
});

const providerConfig = () => ({
  keys: { provider: createTenantConfig("text", { default: "" }) },
});

describe("extensionSelector boot-validation", () => {
  function selecting(featureName: string, extension: string, declaresExtension = false) {
    return defineFeature(featureName, (r) => {
      if (declaresExtension) r.extendsRegistrar(extension, { onRegister: () => undefined });
      const configKeys = r.config(providerConfig());
      r.extensionSelector(extension, configKeys.provider);
      return { configKeys };
    });
  }
  const foundation = () => selecting("probe-foundation", "probeTransport", true);

  test("valid declaration lands in getAllExtensionSelectors", () => {
    const registry = createRegistry([foundation()]);
    expect(registry.getAllExtensionSelectors().get("probeTransport")).toBe(
      "probe-foundation:config:provider",
    );
  });

  test("usages carry the owning featureName after merge", () => {
    const provider = defineFeature("probe-smtp", (r) => {
      r.applyExtension({ name: "probeTransport", entity: "smtp" });
    });
    const registry = createRegistry([foundation(), provider]);
    expect(registry.getExtensionUsages("probeTransport")[0]?.featureName).toBe("probe-smtp");
  });

  test("duplicate selector across features fails the boot", () => {
    const rival = selecting("probe-rival", "probeTransport");
    expect(() => createRegistry([foundation(), rival])).toThrow(/Duplicate extension selector/);
  });

  test("selector for an undeclared extension fails the boot", () => {
    const orphan = selecting("probe-orphan", "ghostTransport");
    expect(() => createRegistry([orphan])).toThrow(/no feature registers that extension/);
  });

  test("selector pointing at an unknown config key fails the boot", () => {
    const typo = defineFeature("probe-typo", (r) => {
      r.extendsRegistrar("probeTransport", { onRegister: () => undefined });
      r.extensionSelector("probeTransport", "probe-typo:config:does-not-exist");
    });
    expect(() => createRegistry([typo])).toThrow(/unknown config key/);
  });

  test("declaring the selector twice in one feature fails at define-time", () => {
    expect(() =>
      defineFeature("probe-double", (r) => {
        const configKeys = r.config(providerConfig());
        r.extensionSelector("probeTransport", configKeys.provider);
        r.extensionSelector("probeTransport", configKeys.provider);
      }),
    ).toThrow(/declared twice/);
  });

  // 437/2: createRegistry delegates to validateExtensionPreSaveWiring (shared with validateBoot);
  // this pins that createRegistry itself still enforces it.
  test("throws when extension preSave targets entity with no mapped write handlers", () => {
    const ext = defineFeature("cap-ext", (r) => {
      r.extendsRegistrar("credit-cap", { hooks: { preSave: async (changes) => changes } });
    });
    const consumer = defineFeature("money-horse", (r) => {
      r.requires({ features: ["cap-ext"] });
      r.entity(textEntity("credit", ["name"], "Credits"));
      r.writeHandler(stubWrite("doSomething"));
      r.applyExtension({ name: "credit-cap", entity: "credit" });
    });
    expect(() => createRegistry([ext, consumer])).toThrow(
      /no write handler is entity-mapped to "credit"/i,
    );
  });
});

describe("createRegistry secret namespaces", () => {
  const billing = () =>
    createRegistry([
      defineFeature("billing", (r) => {
        r.secretNamespace({ name: "hooks", label: { en: "Hooks" }, scope: "tenant" });
      }),
    ]);

  test("findSecretNamespace resolves a key under the declared prefix", () => {
    const registry = billing();
    expect(registry.findSecretNamespace("billing:hooks.deploy")?.shortName).toBe("hooks");
    expect(registry.findSecretNamespace("billing:other.deploy")).toBeUndefined();
  });

  test("namespaces stay out of the fixed secret key map", () => {
    expect(billing().getAllSecretKeys().size).toBe(0);
  });

  test("the same prefix registered by two features throws", () => {
    const secretNamespaces = {
      hooks: {
        shortName: "hooks",
        qualifiedPrefix: "billing:hooks.",
        label: { en: "Hooks" },
        scope: "tenant",
      },
    };
    expect(() =>
      createRegistry([
        bareFeature({ name: "first", secretNamespaces }),
        bareFeature({ name: "second", secretNamespaces }),
      ]),
    ).toThrow(/Secret namespace "billing:hooks\." registered multiple times/);
  });
});

describe("field rules in map form need entity-mapped handlers", () => {
  const withMapRule = (
    access: Parameters<typeof createTextField>[0]["access"],
    setup: Parameters<typeof defineFeature>[1],
  ) =>
    defineFeature("hr", (r) => {
      const salary = createTextField({ access, personal: false, reason: "test_fixture" });
      r.entity(createEntity({ name: "employee", table: "employees", fields: { salary } }));
      setup(r);
    });

  test.each(["read", "write"] as const)(
    "an unmapped write handler is rejected for a %s map",
    (kind) => {
      const feature = withMapRule({ [kind]: { Admin: "all" } }, (r) => {
        r.writeHandler(stubWrite("promote"));
      });
      expect(() => createRegistry([feature])).toThrow(/hr:write:promote.*not mapped/);
    },
  );

  test("an empty map restricts nobody and is accepted", () => {
    const feature = withMapRule({ write: {} }, (r) => {
      r.writeHandler(stubWrite("promote"));
    });
    expect(() => createRegistry([feature])).not.toThrow();
  });
});
