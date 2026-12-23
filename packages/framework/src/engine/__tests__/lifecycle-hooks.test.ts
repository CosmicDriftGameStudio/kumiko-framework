import { describe, expect, test } from "bun:test";
import { createTestStoredEvent } from "@cosmicdrift/kumiko-testing/helpers";
import type {
  PostSaveHookFn,
  PreDeleteHookFn,
  PreSaveHookFn,
  SaveContext,
} from "@cosmicdrift/kumiko-types/hooks";
import { createEntity, createRegistry, defineFeature } from "../index.ts";

import { stubWrite } from "./boot-fixtures.ts";
import { stubHandlerContext } from "./handler-context-stub.ts";

const userEntity = createEntity({ name: "user", table: "Users", fields: {} });
const keep: PreSaveHookFn = async (changes) => changes;
const noop = async () => {};
const preSaveContext = (isNew: boolean, previous: Record<string, unknown> = {}) => ({
  ...stubHandlerContext(),
  previous,
  isNew,
});
const saveContext = (rest: Partial<SaveContext>): SaveContext => ({
  kind: "save",
  event: createTestStoredEvent(),
  id: 1,
  data: {},
  changes: {},
  previous: {},
  isNew: false,
  ...rest,
});

describe("lifecycle hook registration", () => {
  test("preSave hooks are registered", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(userEntity);
      r.hook({
        type: "preSave",
        target: "user",
        handler: async (changes) => {
          changes["email"] = (changes["email"] as string).toLowerCase();
          return changes;
        },
      });
    });

    expect(Object.keys(feature.hooks?.preSave ?? {})).toContain("user");
  });

  test("a removed hook type (preQuery) is a type error and throws at registration", () => {
    expect(() =>
      defineFeature("test", (r) => {
        // @ts-expect-error preQuery was never invoked and is no longer a hook type
        r.hook({ type: "preQuery", target: "user", handler: async (payload) => payload });
      }),
    ).toThrow('r.hook({ type: "preQuery", … }) is not a known hook type');
  });

  test.each<["postSave" | "preDelete" | "postDelete"]>([
    ["postSave"],
    ["preDelete"],
    ["postDelete"],
  ])("%s hooks are registered", (type) => {
    const feature = defineFeature("test", (r) => {
      r.hook({ type, target: "user", handler: noop });
    });

    expect(Object.keys(feature.hooks?.[type] ?? {})).toContain("user");
  });

  test("multiple hooks on same entity are collected in order", () => {
    const feature = defineFeature("test", (r) => {
      r.hook({ type: "preSave", target: "user", handler: keep });
      r.hook({ type: "preSave", target: "user", handler: keep });
    });

    expect(feature.hooks?.preSave?.["user"]).toHaveLength(2);
  });

  test("validation hooks still work alongside lifecycle hooks", () => {
    const feature = defineFeature("test", (r) => {
      r.hook({ type: "validation", target: "userForm", handler: () => null });
      r.hook({ type: "preSave", target: "user", handler: keep });
      r.hook({ type: "postSave", target: "user", handler: noop });
    });

    expect(feature.hooks?.validation?.["userForm"]).toBeDefined();
    expect(feature.hooks?.preSave?.["user"]).toHaveLength(1);
    expect(feature.hooks?.postSave?.["user"]).toHaveLength(1);
  });
});

describe("lifecycle hooks in registry", () => {
  test("merges preSave hooks within same feature", () => {
    const f1 = defineFeature("a", (r) => {
      r.entity(userEntity);
      r.writeHandler(stubWrite("user", { data: null }));
      r.hook({ type: "preSave", target: "user", handler: keep });
      r.hook({ type: "preSave", target: "user", handler: keep });
    });

    expect(createRegistry([f1]).getPreSaveHooks("a:write:user")).toHaveLength(2);
  });

  test("cross-feature hooks use full prefixed name", () => {
    const f1 = defineFeature("a", (r) => {
      r.entity(userEntity);
      r.writeHandler(stubWrite("user", { data: null }));
      r.hook({ type: "postSave", target: "user", handler: noop });
    });
    // Feature b hooks into a.user by using the full prefixed name
    const f2 = defineFeature("b", (r) => {
      r.writeHandler(stubWrite("a.user", { data: null }));
      r.hook({ type: "postSave", target: "a.user", handler: noop });
      r.hook({ type: "postSave", target: "a.user", handler: noop });
    });

    const registry = createRegistry([f1, f2]);
    // f1 registers as "a:write:user", f2 registers as "b:write:a-user" — different keys
    expect(registry.getPostSaveHooks("a:write:user")).toHaveLength(1);
    expect(registry.getPostSaveHooks("b:write:a-user")).toHaveLength(2);
  });

  test("returns empty array for entity without hooks", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(userEntity);
    });

    const registry = createRegistry([feature]);
    expect(registry.getPreSaveHooks("test:write:user")).toEqual([]);
    expect(registry.getPostSaveHooks("test:write:user")).toEqual([]);
    expect(registry.getPreDeleteHooks("test:write:user")).toEqual([]);
    expect(registry.getPostDeleteHooks("test:write:user")).toEqual([]);
  });
});

describe("preSave hook behavior", () => {
  test("preSave receives changes and can modify them", async () => {
    const hook: PreSaveHookFn = async (changes, ctx) => {
      expect(ctx.isNew).toBe(false);
      expect(ctx.previous["email"]).toBe("old@test.de");
      return { ...changes, email: (changes["email"] as string).toLowerCase() };
    };

    const context = preSaveContext(false, { email: "old@test.de" });
    const result = await hook({ email: "MARC@TEST.DE" }, context);
    expect(result["email"]).toBe("marc@test.de");
  });

  test("preSave knows if it is a create (isNew=true)", async () => {
    let wasNew: boolean | undefined;
    const hook: PreSaveHookFn = async (changes, ctx) => {
      wasNew = ctx.isNew;
      return changes;
    };

    await hook({}, preSaveContext(true));
    expect(wasNew).toBe(true);
  });

  test("preSave can abort by throwing", async () => {
    const hook: PreSaveHookFn = async () => {
      throw new Error("blocked_by_policy");
    };

    await expect(hook({}, preSaveContext(false))).rejects.toThrow("blocked_by_policy");
  });
});

describe("postSave hook behavior", () => {
  test("postSave receives full SaveContext with changes and previous", async () => {
    let received: SaveContext | undefined;
    const hook: PostSaveHookFn = async (result) => {
      received = result;
    };

    await hook(
      saveContext({
        id: 42,
        data: { email: "new@test.de", status: "Started" },
        changes: { status: "Started" },
        previous: { email: "new@test.de", status: "Draft" },
      }),
      stubHandlerContext(),
    );

    expect(received?.id).toBe(42);
    expect(received?.changes["status"]).toBe("Started");
    expect(received?.previous["status"]).toBe("Draft");
    expect(received?.isNew).toBe(false);
  });

  test("postSave: detect status transition for email trigger", async () => {
    let shouldSendEmail = false;
    const hook: PostSaveHookFn = async (result) => {
      if (result.changes["status"] === "Started" && result.previous["status"] !== "Started") {
        shouldSendEmail = true;
      }
    };
    const save = (previousStatus: string) =>
      hook(
        saveContext({ changes: { status: "Started" }, previous: { status: previousStatus } }),
        stubHandlerContext(),
      );

    await save("Draft");
    expect(shouldSendEmail).toBe(true);

    shouldSendEmail = false;
    await save("Started");
    expect(shouldSendEmail).toBe(false);
  });
});

describe("preDelete hook behavior", () => {
  const deletion = (data: Record<string, unknown>) => ({
    kind: "delete" as const,
    event: createTestStoredEvent(),
    id: 1,
    data,
  });

  test("preDelete receives full entity data before deletion", async () => {
    let receivedData: Record<string, unknown> | undefined;
    const hook: PreDeleteHookFn = async (payload) => {
      receivedData = payload.data;
    };

    await hook(deletion({ email: "delete-me@test.de", hasOrders: true }), stubHandlerContext());
    expect(receivedData?.["email"]).toBe("delete-me@test.de");
  });

  test("preDelete can abort by throwing", async () => {
    const hook: PreDeleteHookFn = async (payload) => {
      if (payload.data["hasOrders"]) throw new Error("has_dependencies");
    };

    await expect(hook(deletion({ hasOrders: true }), stubHandlerContext())).rejects.toThrow(
      "has_dependencies",
    );
  });
});
