import { describe, expect, test } from "bun:test";
import { createTestStoredEvent } from "@cosmicdrift/kumiko-testing/helpers";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type {
  PostQueryHookFn,
  PostSaveHookFn,
  PreSaveHookFn,
  SaveContext,
} from "@cosmicdrift/kumiko-types/hooks";
import { createEntity, createRegistry, defineFeature, HookPhases } from "../index.ts";
import { runValidation, type ValidationError } from "../validation.ts";
import { stubQuery, stubWrite } from "./boot-fixtures.ts";
import { stubHandlerContext } from "./handler-context-stub.ts";

const { inTransaction, afterCommit } = HookPhases;
const thingEntity = createEntity({ name: "thing", table: "things", fields: {} });
const context = stubHandlerContext();
const saved: SaveContext = {
  kind: "save",
  event: createTestStoredEvent(),
  id: "thing-1",
  data: {},
  changes: {},
  previous: {},
  isNew: true,
};
const keep: PreSaveHookFn = async (changes) => changes;
const noop = async () => undefined;
const pass: PostQueryHookFn = async ({ rows }) => ({ rows });

const thingFeature = (setup: (r: FeatureRegistrar<"test">) => void = () => {}) =>
  defineFeature("test", (r) => {
    r.entity(thingEntity);
    r.writeHandler(stubWrite("thing", { data: null }));
    r.queryHandler(stubQuery("thing:list", { result: [] }));
    setup(r);
  });
const thingRegistry = (setup?: (r: FeatureRegistrar<"test">) => void) =>
  createRegistry([thingFeature(setup)]);

describe("registration", () => {
  test("hooks land under their type and target, in order, tagged with feature and phase", () => {
    const { hooks } = thingFeature((r) => {
      r.hook({ type: "validation", target: "userForm", handler: () => null });
      r.hook({ type: "preSave", target: "thing", handler: keep });
      r.hook({ type: "preSave", target: "thing", handler: keep });
      r.hook({ type: "postSave", target: "thing", handler: noop });
      r.hook({ type: "postSave", target: "thing", handler: noop, phase: inTransaction });
      r.hook({ type: "preDelete", target: "thing", handler: noop });
      r.hook({ type: "postDelete", target: "thing", handler: noop });
      r.hook({ type: "postQuery", target: "thing:list", handler: pass });
    });
    const owned = { fn: expect.any(Function), featureName: "test" };

    expect(hooks).toEqual({
      validation: { userForm: expect.any(Function) },
      preSave: { thing: [owned, owned] },
      postSave: {
        thing: [
          { ...owned, phase: afterCommit },
          { ...owned, phase: inTransaction },
        ],
      },
      preDelete: { thing: [{ ...owned, phase: inTransaction }] },
      postDelete: { thing: [{ ...owned, phase: afterCommit }] },
      postQuery: { "thing:list": [owned] },
    });
  });

  test("an { allOf } target lands under the entity, preDelete is forced inTransaction", () => {
    const { entityHooks } = defineFeature("test", (r) => {
      const thing = r.entity(thingEntity);
      r.hook({ type: "postSave", target: { allOf: thing }, handler: noop });
      r.hook({ type: "preDelete", target: { allOf: thing }, handler: noop });
      r.hook({ type: "postQuery", target: { allOf: thing }, handler: pass });
      r.hook({ type: "postQuery", target: { allOf: thing }, handler: pass });
    });

    expect(entityHooks?.postSave?.["thing"]?.[0]?.phase).toBe(afterCommit);
    expect(entityHooks?.preDelete?.["thing"]?.[0]?.phase).toBe(inTransaction);
    const owned = { fn: expect.any(Function), featureName: "test" };
    expect(entityHooks?.postQuery?.["thing"]).toEqual([owned, owned]);
  });

  test("a removed hook type (preQuery) is a type error and throws at registration", () => {
    expect(() =>
      defineFeature("test", (r) => {
        // @ts-expect-error preQuery was never invoked and is no longer a hook type
        r.hook({ type: "preQuery", target: "user", handler: async (payload) => payload });
      }),
    ).toThrow('r.hook({ type: "preQuery", … }) is not a known hook type');
  });
});

describe("registry getters", () => {
  test("preSave hooks of one feature are merged under the qualified handler name", () => {
    const registry = thingRegistry((r) => {
      r.hook({ type: "preSave", target: "thing", handler: keep });
      r.hook({ type: "preSave", target: "thing", handler: keep });
    });
    expect(registry.getPreSaveHooks("test:write:thing")).toHaveLength(2);
  });

  test("a hook on another feature's name stays under the registering feature", () => {
    const other = defineFeature("b", (r) => {
      r.writeHandler(stubWrite("test.thing", { data: null }));
      r.hook({ type: "postSave", target: "test.thing", handler: noop });
      r.hook({ type: "postSave", target: "test.thing", handler: noop });
    });
    const own = thingFeature((r) => {
      r.hook({ type: "postSave", target: "thing", handler: noop });
    });

    const registry = createRegistry([own, other]);
    expect(registry.getPostSaveHooks("test:write:thing")).toHaveLength(1);
    expect(registry.getPostSaveHooks("b:write:test-thing")).toHaveLength(2);
  });

  test("targets without hooks yield empty lists", () => {
    const registry = thingRegistry();
    const handler = "test:write:thing";
    expect(registry.getPreSaveHooks(handler)).toEqual([]);
    expect(registry.getPostSaveHooks(handler)).toEqual([]);
    expect(registry.getPostSaveHooks(handler, inTransaction)).toEqual([]);
    expect(registry.getPreDeleteHooks(handler)).toEqual([]);
    expect(registry.getPostDeleteHooks(handler)).toEqual([]);
    expect(registry.getPostQueryHooks("unknown:query:list")).toEqual([]);
    expect(registry.getEntityPostQueryHooks("unknown-entity")).toEqual([]);
  });

  // Registered functions are wrapped for the SYSTEM identity-switch gate, so reference equality
  // does not hold: calling them proves which one was returned.
  test.each([
    ["getPostSaveHooks", "thing", "test:write:thing"],
    ["getEntityPostSaveHooks", { allOf: "thing" }, "thing"],
  ] as const)("%s filters by phase", async (getter, target, key) => {
    const calls: [string, SaveContext][] = [];
    const recording =
      (phase: string): PostSaveHookFn =>
      async (result) => {
        calls.push([phase, result]);
      };
    const registry = thingRegistry((r) => {
      const inTx = recording(inTransaction);
      r.hook({ type: "postSave", target, handler: inTx, phase: inTransaction });
      r.hook({ type: "postSave", target, handler: recording(afterCommit) });
    });

    expect(registry[getter](key)).toHaveLength(2);
    for (const phase of [inTransaction, afterCommit]) {
      calls.length = 0;
      for (const hook of registry[getter](key, phase)) await hook(saved, context);
      expect(calls).toEqual([[phase, saved]]);
    }
  });

  test.each([
    ["getPostQueryHooks", "thing:list", "test:query:thing:list"],
    ["getEntityPostQueryHooks", { allOf: "thing" }, "thing"],
  ] as const)(
    "%s returns a hook that receives and rewrites the rows",
    async (getter, target, key) => {
      const enrich: PostQueryHookFn = async ({ rows }) => ({
        rows: rows.map((row) => ({ ...row, enriched: true })),
      });
      const registry = thingRegistry((r) => {
        r.hook({ type: "postQuery", target, handler: enrich });
      });

      const hooks = registry[getter](key);
      expect(hooks).toHaveLength(1);
      const result = await hooks[0]?.(
        { entityName: "thing", rows: [{ id: "1" }, { id: "2" }] },
        context,
      );
      expect(result?.rows).toEqual([
        { id: "1", enriched: true },
        { id: "2", enriched: true },
      ]);
    },
  );
});

describe("runValidation", () => {
  type Handler = (data: Record<string, unknown>) => ValidationError[] | null;
  const required =
    (field: string): Handler =>
    (data) =>
      data[field] ? null : [{ field, error: "required" }];
  const rejecting =
    (field: string): Handler =>
    (data) =>
      data[field] ? [{ field, error: `bad_${field}` }] : null;
  const validating = (name: string, ...handlers: Handler[]) =>
    defineFeature(name, (r) => {
      for (const handler of handlers)
        r.hook({ type: "validation", target: "task:create", handler });
    });
  const registry = createRegistry([
    validating("a", required("name")),
    validating("b", required("age")),
    validating("both", rejecting("x"), rejecting("y")),
  ]);

  test.each<[string, string, Record<string, unknown>, ValidationError[] | null]>([
    ["valid data", "a:write:task:create", { name: "n" }, null],
    ["invalid data", "a:write:task:create", {}, [{ field: "name", error: "required" }]],
    ["the other feature's hook", "b:write:task:create", {}, [{ field: "age", error: "required" }]],
    ["first of two hooks", "both:write:task:create", { x: 1 }, [{ field: "x", error: "bad_x" }]],
    ["second of two hooks", "both:write:task:create", { y: 1 }, [{ field: "y", error: "bad_y" }]],
    ["two hooks, valid data", "both:write:task:create", {}, null],
    ["a handler without hook", "a:write:nonexistent", {}, null],
  ])("%s", (_case, handler, data, expected) => {
    expect(runValidation(registry, handler, data)).toEqual(expected);
  });
});
