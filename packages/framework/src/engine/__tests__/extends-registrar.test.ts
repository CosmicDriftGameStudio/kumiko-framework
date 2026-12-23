import { describe, expect, mock, test } from "bun:test";
import { createTestStoredEvent } from "@cosmicdrift/kumiko-testing/helpers";
import type { SaveContext } from "@cosmicdrift/kumiko-types/hooks";
import * as z from "zod";
import { AccessDeniedError } from "../../errors/index.ts";
import {
  createGatedIdentitySwitch,
  type QueryAsFn,
} from "../../pipeline/system-identity-switch.ts";
import {
  createEntity,
  createRegistry,
  createSystemUser,
  createTextField,
  defineFeature,
  EXT_USER_DATA,
} from "../index.ts";
import type { TenantId } from "../types/identifiers.ts";
import { stubQuery, stubWrite, textEntity, validateBoot } from "./boot-fixtures.ts";
import { stubHandlerContext, stubHandlerContextWith } from "./handler-context-stub.ts";

const TENANT = "00000000-0000-4000-8000-00000000ee01" as TenantId;
const dummySaveContext: SaveContext = {
  kind: "save",
  event: createTestStoredEvent(),
  id: "vehicle-1" as SaveContext["id"],
  data: {},
  changes: {},
  previous: {},
  isNew: true,
};

type Setup = Parameters<typeof defineFeature>[1];
type Registrar = Parameters<Setup>[0];
type Extension = Parameters<Registrar["extendsRegistrar"]>[1];

const vehicle = createEntity({ name: "vehicle", table: "Vehicles", fields: {} });
const namedVehicle = () => textEntity("vehicle", ["name"], "Vehicles");
const extensionFeature = (feature: string, extension: string, def: Extension) =>
  defineFeature(feature, (r) => r.extendsRegistrar(extension, def));
/** Feature "fleet": the vehicle entity (unless `setup` brings its own) plus extension usages. */
const fleet = (usages: readonly string[], setup: Setup = (r) => r.entity(vehicle)) =>
  defineFeature("fleet", (r) => {
    setup(r);
    for (const name of usages) r.applyExtension({ name, entity: "vehicle" });
  });
const audited = (def: Extension) => extensionFeature("audit", "audited", def);
const passThrough = () => mock(async (changes: Record<string, unknown>) => changes);

describe("extendsRegistrar", () => {
  test("r.applyExtension records usage with name, entity, and options", () => {
    const consumer = fleet([], (r) => {
      r.entity(vehicle);
      r.applyExtension({ name: "tags", entity: "vehicle" });
      r.applyExtension({ name: "customFields", entity: "vehicle", allowTypes: ["text", "number"] });
    });

    expect(consumer.extensionUsages).toEqual([
      { extensionName: "tags", entityName: "vehicle", options: {} },
      {
        extensionName: "customFields",
        entityName: "vehicle",
        options: { allowTypes: ["text", "number"] },
      },
    ]);
  });

  test("registry calls onRegister for each extension usage", () => {
    const onRegister = mock();

    createRegistry([extensionFeature("tags", "tags", { onRegister }), fleet(["tags"])]);

    expect(onRegister).toHaveBeenCalledTimes(1);
    expect(onRegister).toHaveBeenCalledWith("vehicle", {});
  });

  test("registry throws on duplicate extension name", () => {
    const tags = (feature: string) => extensionFeature(feature, "tags", { onRegister: () => {} });

    expect(() => createRegistry([tags("a"), tags("b")])).toThrow(
      /duplicate registrar extension.*tags/i,
    );
  });

  test("getExtensionUsages returns filtered usages", () => {
    const registry = createRegistry([
      extensionFeature("tags", "tags", { onRegister: () => {} }),
      extensionFeature("comments", "commentable", { onRegister: () => {} }),
      fleet(["tags", "commentable"], (r) => {
        r.entity(vehicle);
        r.applyExtension({ name: "tags", entity: "driver" });
      }),
    ]);

    expect(registry.getExtensionUsages("tags")).toHaveLength(2);
    expect(registry.getExtensionUsages("commentable")).toHaveLength(1);
    expect(registry.getExtensionUsages("nonexistent")).toHaveLength(0);
  });

  test("extendSchema merges extra fields into entity definition", () => {
    const allowPlaintext = "test fixture value, not personal data" as const;
    const ext = extensionFeature("customFields", "customFields", {
      extendSchema: () => ({ customData: { type: "text", allowPlaintext } }),
    });
    const consumer = fleet(["customFields"], (r) => r.entity(namedVehicle()));

    const entity = createRegistry([ext, consumer]).getEntity("vehicle");
    expect(entity?.fields["name"]).toBeDefined();
    expect(entity?.fields["customData"]).toBeDefined();
    expect(entity?.fields["customData"]?.type).toBe("text");
  });

  test("a read-restricted extendSchema field makes unbound queries declare their entity", () => {
    const access = { read: ["Admin"] };
    const note = () => createTextField({ personal: false, reason: "test_fixture", access });
    const ext = extensionFeature("internalNotes", "internalNotes", {
      extendSchema: () => ({ internalNote: note() }),
    });
    const consumer = fleet(["internalNotes"], (r) => {
      r.entity(namedVehicle());
      r.queryHandler(stubQuery("fleet-overview", { result: [] }));
    });

    expect(() => createRegistry([ext, consumer])).toThrow(
      /"fleet:query:fleet-overview" returns data of feature "fleet".*declares no resultEntity/,
    );
  });

  test("extension preSave hooks fire for bare CRUD handler with smart entity map", () => {
    const consumer = defineFeature("credit", (r) => {
      r.requires({ features: ["audit"] });
      r.entity(textEntity("credit", ["name"], "Credits"));
      const schema = z.object({ name: z.string() });
      r.writeHandler(stubWrite("create", { schema, data: { id: "c1" } }));
      r.applyExtension({ name: "audited", entity: "credit" });
    });

    const registry = createRegistry([audited({ hooks: { preSave: passThrough() } }), consumer]);
    expect(registry.getPreSaveHooks("credit:write:create").length).toBeGreaterThan(0);
  });

  test("extension preSave hooks fire for entity-scoped handlers", async () => {
    const preSaveFn = passThrough();
    const consumer = fleet(["audited"], (r) => {
      const name = createTextField({ personal: false, reason: "test_fixture" });
      r.entity(
        createEntity({ name: "vehicle", table: "Vehicles", idType: "uuid", fields: { name } }),
      );
      // The "vehicle:" prefix maps explicit handlers to the entity (tryMapEntity).
      const data = { id: "v1" };
      const create = z.object({ name: z.string() });
      r.writeHandler(stubWrite("vehicle:create", { schema: create, data }));
      const update = z.object({ id: z.string() });
      r.writeHandler(stubWrite("vehicle:update", { schema: update, data }));
    });

    const registry = createRegistry([audited({ hooks: { preSave: preSaveFn } }), consumer]);
    const createHooks = registry.getPreSaveHooks("fleet:write:vehicle:create");
    expect(createHooks).toHaveLength(1);
    // Wrapped for the SYSTEM gate (system-identity-switch.ts), so not reference-equal to preSaveFn.
    const preSaveContext = { ...stubHandlerContext(), previous: {}, isNew: true };
    await createHooks[0]?.({ name: "x" }, preSaveContext);
    expect(preSaveFn).toHaveBeenCalledTimes(1);

    expect(registry.getPreSaveHooks("fleet:write:vehicle:update")).toHaveLength(1);
  });

  test("extension postSave hooks are entity hooks", async () => {
    const postSaveFn = mock(async () => {});

    const ext = audited({ hooks: { postSave: postSaveFn } });
    const hooks = createRegistry([ext, fleet(["audited"])]).getEntityPostSaveHooks("vehicle");
    expect(hooks).toHaveLength(1);
    await hooks[0]?.(dummySaveContext, stubHandlerContext());
    expect(postSaveFn).toHaveBeenCalledTimes(1);
  });

  // An extension hook has no declaration site to opt into a SYSTEM switch.
  test("extension postSave hook cannot switch identity to SYSTEM", async () => {
    const ungatedQueryAs = mock(async () => "ok");
    const ungated = {
      queryAs: ungatedQueryAs as QueryAsFn,
      writeAs: async () => ({ isSuccess: true as const, data: null }),
    };
    // The handler's own grant is allow=true (escapeHatch or systemScope);
    // the extension hook must not inherit it.
    const actor = 'handler "fleet:write:vehicle:create"';
    const handlerCtx = { dispatch: createGatedIdentitySwitch(actor, undefined, true, ungated) };

    let caught: unknown;
    const ext = audited({
      hooks: {
        postSave: async (_result, ctx) => {
          const asContext = ctx as unknown as { dispatch: { queryAs: QueryAsFn } };
          try {
            await asContext.dispatch.queryAs(createSystemUser(TENANT), "whoami", {});
          } catch (err) {
            caught = err;
          }
        },
      },
    });

    const hooks = createRegistry([ext, fleet(["audited"])]).getEntityPostSaveHooks("vehicle");
    expect(hooks).toHaveLength(1);

    await hooks[0]?.(dummySaveContext, stubHandlerContextWith(handlerCtx));

    expect(caught).toBeInstanceOf(AccessDeniedError);
    expect(ungatedQueryAs).not.toHaveBeenCalled();
  });
});

describe("framework-owned EXT_USER_DATA", () => {
  test("a feature registers hooks without requiring a provider feature", () => {
    const owner = defineFeature("owner", (r) => {
      r.entity(createEntity({ name: "item", table: "Items", fields: {} }));
      r.applyExtension({
        name: EXT_USER_DATA,
        entity: "item",
        export: async () => null,
        delete: async () => {},
      });
    });

    expect(() => validateBoot([owner])).not.toThrow();
    const registry = createRegistry([owner]);
    const usages = registry.getExtensionUsages(EXT_USER_DATA);
    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({ entityName: "item", featureName: "owner" });
    expect(registry.getExtension(EXT_USER_DATA)).toBeDefined();
  });

  test("extendsRegistrar for EXT_USER_DATA fails as duplicate", () => {
    const redefiner = extensionFeature("redefiner", EXT_USER_DATA, {});

    expect(() => createRegistry([redefiner])).toThrow(/Duplicate registrar extension/);
  });
});
