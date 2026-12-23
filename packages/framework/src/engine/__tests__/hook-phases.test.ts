import { describe, expect, test } from "bun:test";
import { createTestStoredEvent } from "@cosmicdrift/kumiko-testing/helpers";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { PostSaveHookFn, SaveContext } from "@cosmicdrift/kumiko-types/hooks";
import * as z from "zod";
import { createEntity, createRegistry, defineFeature, HookPhases } from "../index.ts";
import { stubWrite } from "./boot-fixtures.ts";
import { stubHandlerContext } from "./handler-context-stub.ts";

type HookPhase = (typeof HookPhases)[keyof typeof HookPhases];

const dummySaveContext: SaveContext = {
  kind: "save",
  event: createTestStoredEvent(),
  id: "thing-1" as SaveContext["id"],
  data: {},
  changes: {},
  previous: {},
  isNew: true,
};
const dummyHandlerContext = stubHandlerContext();
const noopSave: PostSaveHookFn = async () => undefined;
const thingEntity = createEntity({ name: "thing", table: "things", fields: {} });
const createThing = stubWrite("thing:create", { data: null });

const thingFeature = (setup: (r: FeatureRegistrar<"test">) => void) =>
  defineFeature("test", (r) => {
    r.entity(thingEntity);
    setup(r);
  });

function recordingHook() {
  const calls: SaveContext[] = [];
  const hook: PostSaveHookFn = async (result) => {
    calls.push(result);
  };
  return { calls, hook };
}

describe("HookPhases defaults", () => {
  test.each<[string, "inTransaction" | undefined, HookPhase]>([
    ["without options defaults to afterCommit", undefined, HookPhases.afterCommit],
    ["respects the explicit phase option", "inTransaction", HookPhases.inTransaction],
  ])("postSave hook %s", (_case, phase, expected) => {
    const feature = thingFeature((r) => {
      r.writeHandler(createThing);
      r.hook({
        type: "postSave",
        target: "thing:create",
        handler: noopSave,
        ...(phase && { phase }),
      });
    });

    const entry = feature.hooks?.postSave?.["thing:create"];
    expect(entry).toHaveLength(1);
    expect(entry?.[0]?.phase).toBe(expected);
  });

  test("preDelete hook is always inTransaction (no option)", () => {
    const feature = thingFeature((r) => {
      r.writeHandler(stubWrite("thing:delete", { schema: z.object({ id: z.uuid() }), data: null }));
      r.hook({ type: "preDelete", target: "thing:delete", handler: async () => undefined });
    });

    const entry = feature.hooks?.preDelete?.["thing:delete"];
    expect(entry?.[0]?.phase).toBe(HookPhases.inTransaction);
  });

  test("allOf: postSave defaults to afterCommit, preDelete is forced inTransaction", () => {
    const feature = defineFeature("test", (r) => {
      const thing = r.entity(thingEntity);
      r.hook({ type: "postSave", target: { allOf: thing }, handler: noopSave });
      r.hook({ type: "preDelete", target: { allOf: thing }, handler: async () => undefined });
    });

    expect(feature.entityHooks?.postSave?.["thing"]?.[0]?.phase).toBe(HookPhases.afterCommit);
    expect(feature.entityHooks?.preDelete?.["thing"]?.[0]?.phase).toBe(HookPhases.inTransaction);
  });
});

// Registry hooks are wrapped for the SYSTEM identity-switch gate, so the stored fn is no longer
// reference-equal to the original: calling it proves which one it is.
describe("Registry phase filtering", () => {
  test("getPostSaveHooks filters by phase when given", async () => {
    const inTx = recordingHook();
    const after = recordingHook();
    const feature = thingFeature((r) => {
      r.writeHandler(createThing);
      r.hook({
        type: "postSave",
        target: "thing:create",
        handler: inTx.hook,
        phase: HookPhases.inTransaction,
      });
      r.hook({ type: "postSave", target: "thing:create", handler: after.hook });
    });

    const registry = createRegistry([feature]);
    const handlerQn = "test:write:thing:create";
    const inTxOnly = registry.getPostSaveHooks(handlerQn, HookPhases.inTransaction);
    const afterOnly = registry.getPostSaveHooks(handlerQn, HookPhases.afterCommit);

    expect(inTxOnly).toHaveLength(1);
    await inTxOnly[0]?.(dummySaveContext, dummyHandlerContext);
    expect(inTx.calls).toEqual([dummySaveContext]);
    expect(after.calls).toEqual([]);

    expect(afterOnly).toHaveLength(1);
    await afterOnly[0]?.(dummySaveContext, dummyHandlerContext);
    expect(after.calls).toEqual([dummySaveContext]);

    expect(registry.getPostSaveHooks(handlerQn)).toHaveLength(2);
  });

  test("getPostSaveHooks returns empty array when no hooks for handler", () => {
    const registry = createRegistry([thingFeature((r) => r.writeHandler(createThing))]);
    const handlerQn = "test:write:thing:create";
    expect(registry.getPostSaveHooks(handlerQn)).toEqual([]);
    expect(registry.getPostSaveHooks(handlerQn, HookPhases.inTransaction)).toEqual([]);
  });

  test("getEntityPostSaveHooks filters by phase", async () => {
    const inTx = recordingHook();
    const after = recordingHook();
    const feature = defineFeature("test", (r) => {
      const thing = r.entity(thingEntity);
      r.hook({
        type: "postSave",
        target: { allOf: thing },
        handler: inTx.hook,
        phase: HookPhases.inTransaction,
      });
      r.hook({ type: "postSave", target: { allOf: thing }, handler: after.hook });
    });

    const registry = createRegistry([feature]);
    const inTxHooks = registry.getEntityPostSaveHooks("thing", HookPhases.inTransaction);
    const afterHooks = registry.getEntityPostSaveHooks("thing", HookPhases.afterCommit);

    expect(inTxHooks).toHaveLength(1);
    await inTxHooks[0]?.(dummySaveContext, dummyHandlerContext);
    expect(inTx.calls).toEqual([dummySaveContext]);
    expect(after.calls).toEqual([]);

    expect(afterHooks).toHaveLength(1);
    await afterHooks[0]?.(dummySaveContext, dummyHandlerContext);
    expect(after.calls).toEqual([dummySaveContext]);

    expect(registry.getEntityPostSaveHooks("thing")).toHaveLength(2);
  });
});
