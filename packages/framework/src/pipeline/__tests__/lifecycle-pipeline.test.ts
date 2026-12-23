import { describe, expect, type Mock, spyOn, test } from "bun:test";
import { createTestStoredEvent } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { stubHandlerContext } from "../../engine/__tests__/handler-context-stub.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  type DeleteContext,
  defineFeature,
  type FeatureRegistrar,
  type PreSaveHookFn,
  type SaveContext,
} from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import { buildEventId, createLifecycleHooks, type SystemHooks } from "../lifecycle-pipeline.ts";

const access = { openToAll: { reason: "test handler callable by any signed-in test user" } };

// The "user" handler only exists so that hook targets pass boot validation.
function userRegistry(registerHooks: (r: FeatureRegistrar<"test">) => void = () => {}) {
  const feature = defineFeature("test", (r) => {
    r.entity(
      createEntity({
        name: "user",
        table: "Users",
        fields: { email: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    r.writeHandler({
      name: "user",
      schema: z.object({}),
      handler: async () => ({ isSuccess: true as const, data: null }),
      access,
    });
    registerHooks(r);
  });
  return createRegistry([feature]);
}

const record = (calls: string[], label: string) => async () => {
  calls.push(label);
};

const recordPreSave =
  (calls: string[], label: string): PreSaveHookFn =>
  async (changes) => {
    calls.push(label);
    return changes;
  };

const fails = (message: string) => async (): Promise<never> => {
  throw new Error(message);
};

function systemHook<Fn>(
  name: string,
  priority: number,
  fn: Fn,
  options: { phase?: "inTransaction" | "afterCommit" } = {},
) {
  return { name, priority, fn, ...options };
}

async function withMutedConsoleError(run: (errorSpy: Mock<typeof console.error>) => Promise<void>) {
  const errorSpy = spyOn(console, "error").mockImplementation(() => {});
  try {
    await run(errorSpy);
  } finally {
    errorSpy.mockRestore();
  }
}

const savectx: SaveContext = {
  kind: "save",
  event: createTestStoredEvent(),
  id: 1,
  data: { email: "test@test.de", tenantId: "00000000-0000-4000-8000-000000000001" },
  changes: { email: "test@test.de" },
  previous: {},
  isNew: true,
};

const deletectx: DeleteContext = {
  kind: "delete",
  event: createTestStoredEvent(),
  id: 1,
  data: { email: "test@test.de" },
  entityName: "user",
};

describe("runPreSave", () => {
  test.each([
    ["feature hooks run in registration order", ["a", "b"], [], ["a", "b"]],
    [
      "system hooks run after feature hooks",
      ["feature"],
      [["system", 1000]],
      ["feature", "system"],
    ],
    [
      "system hooks are sorted by priority",
      [],
      [
        ["b", 2000],
        ["a", 1000],
      ],
      ["a", "b"],
    ],
  ] satisfies [string, string[], [string, number][], string[]][])(
    "%s",
    async (_title, featureHooks, systemPreSave, expected) => {
      const calls: string[] = [];
      const registry = userRegistry((r) => {
        for (const label of featureHooks) {
          r.hook({ type: "preSave", target: "user", handler: recordPreSave(calls, label) });
        }
      });
      const pipeline = createLifecycleHooks(registry, {
        preSave: systemPreSave.map(([label, priority]) =>
          systemHook(label, priority, recordPreSave(calls, label)),
        ),
      });
      await pipeline.runPreSave("test:write:user", {}, {}, true, stubHandlerContext());
      expect(calls).toEqual(expected);
    },
  );

  test("feature hooks can modify changes", async () => {
    const registry = userRegistry((r) => {
      r.hook({
        type: "preSave",
        target: "user",
        handler: async (changes) => ({
          ...changes,
          email: (changes["email"] as string).toLowerCase(),
        }),
      });
    });
    const result = await createLifecycleHooks(registry).runPreSave(
      "test:write:user",
      { email: "MARC@TEST.DE" },
      {},
      true,
      stubHandlerContext(),
    );
    expect(result["email"]).toBe("marc@test.de");
  });

  test("preSave abort stops pipeline", async () => {
    const registry = userRegistry((r) => {
      r.hook({ type: "preSave", target: "user", handler: fails("blocked") });
    });
    await expect(
      createLifecycleHooks(registry).runPreSave(
        "test:write:user",
        {},
        {},
        true,
        stubHandlerContext(),
      ),
    ).rejects.toThrow("blocked");
  });
});

describe("runPostSave", () => {
  test("runs feature hooks then system hooks", async () => {
    const calls: string[] = [];
    const registry = userRegistry((r) => {
      r.hook({ type: "postSave", target: "user", handler: record(calls, "feature") });
    });
    const pipeline = createLifecycleHooks(registry, {
      postSave: [
        systemHook("search", 1000, record(calls, "search")),
        systemHook("sse", 1001, record(calls, "sse")),
        systemHook("audit", 1002, record(calls, "audit")),
      ],
    });
    await pipeline.runPostSave("test:write:user", savectx, stubHandlerContext());
    expect(calls).toEqual(["feature", "search", "sse", "audit"]);
  });

  test("postSave errors don't throw — logged and continued", async () => {
    await withMutedConsoleError(async (errorSpy) => {
      const calls: string[] = [];
      const registry = userRegistry((r) => {
        r.hook({ type: "postSave", target: "user", handler: fails("feature-fail") });
      });
      const pipeline = createLifecycleHooks(registry, {
        postSave: [systemHook("search", 1000, record(calls, "search-ran"))],
      });
      await pipeline.runPostSave("test:write:user", savectx, stubHandlerContext());

      expect(calls).toContain("search-ran");
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  test("system hook failure doesn't block other system hooks", async () => {
    await withMutedConsoleError(async () => {
      const calls: string[] = [];
      const pipeline = createLifecycleHooks(userRegistry(), {
        postSave: [
          systemHook("search", 1000, fails("meili-down")),
          systemHook("sse", 1001, record(calls, "sse-ran")),
          systemHook("audit", 1002, record(calls, "audit-ran")),
        ],
      });
      await pipeline.runPostSave("test:write:user", savectx, stubHandlerContext());
      expect(calls).toEqual(["sse-ran", "audit-ran"]);
    });
  });
});

// inTransaction hooks throw on error (to roll the transaction back); afterCommit
// hooks are best-effort: errors are logged, never thrown.
describe("runPostSave phase routing", () => {
  test("runs only hooks matching the given phase", async () => {
    const calls: string[] = [];
    const registry = userRegistry((r) => {
      r.hook({
        type: "postSave",
        target: "user",
        handler: record(calls, "inTx"),
        phase: "inTransaction",
      });
      // No phase: defaults to afterCommit.
      r.hook({ type: "postSave", target: "user", handler: record(calls, "afterCommit") });
    });
    const pipeline = createLifecycleHooks(registry);

    await pipeline.runPostSave("test:write:user", savectx, stubHandlerContext(), "inTransaction");
    expect(calls).toEqual(["inTx"]);

    calls.length = 0;
    await pipeline.runPostSave("test:write:user", savectx, stubHandlerContext(), "afterCommit");
    expect(calls).toEqual(["afterCommit"]);
  });

  test("inTransaction phase: hook errors throw (to roll back)", async () => {
    const registry = userRegistry((r) => {
      r.hook({
        type: "postSave",
        target: "user",
        handler: fails("inTx-hook-boom"),
        phase: "inTransaction",
      });
    });
    await expect(
      createLifecycleHooks(registry).runPostSave(
        "test:write:user",
        savectx,
        stubHandlerContext(),
        "inTransaction",
      ),
    ).rejects.toThrow("inTx-hook-boom");
  });

  test("afterCommit phase: a failing hook is logged and the next one still fires", async () => {
    await withMutedConsoleError(async (errorSpy) => {
      const calls: string[] = [];
      const registry = userRegistry((r) => {
        r.hook({ type: "postSave", target: "user", handler: fails("afterCommit-boom") });
        r.hook({ type: "postSave", target: "user", handler: record(calls, "second") });
      });
      await createLifecycleHooks(registry).runPostSave(
        "test:write:user",
        savectx,
        stubHandlerContext(),
        "afterCommit",
      );

      expect(calls).toEqual(["second"]);
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  test("system hooks respect their phase setting", async () => {
    const calls: string[] = [];
    const pipeline = createLifecycleHooks(userRegistry(), {
      postSave: [
        systemHook("audit", 1002, record(calls, "audit"), { phase: "inTransaction" }),
        systemHook("sse", 1001, record(calls, "sse"), { phase: "afterCommit" }),
      ],
    });

    await pipeline.runPostSave("test:write:user", savectx, stubHandlerContext(), "inTransaction");
    expect(calls).toEqual(["audit"]);

    calls.length = 0;
    await pipeline.runPostSave("test:write:user", savectx, stubHandlerContext(), "afterCommit");
    expect(calls).toEqual(["sse"]);
  });
});

// Feature A owns the entity, feature B hooks it from outside; B's hook must be
// filtered by the active tenant's effectiveFeatures set.
describe("per-tenant entity-hook filter", () => {
  const tenantA = "00000000-0000-4000-8000-0000000000a1" as TenantId;
  const tenantB = "00000000-0000-4000-8000-0000000000b2" as TenantId;

  const widgetSaveCtx: SaveContext = {
    kind: "save",
    event: createTestStoredEvent(),
    id: 1,
    data: { name: "x", tenantId: tenantA },
    changes: { name: "x" },
    previous: {},
    isNew: true,
    entityName: "widget",
  };

  function setupTwoFeatures() {
    const calls: Array<{ tenant: string }> = [];
    const featureA = defineFeature("feat-a", (r) => {
      r.entity(
        createEntity({
          name: "widget",
          table: "Widgets",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.writeHandler({
        name: "widget:create",
        schema: z.object({ name: z.string() }),
        handler: async () => ({ isSuccess: true as const, data: null }),
        access,
      });
    });
    const featureB = defineFeature("feat-b", (r) => {
      r.hook({
        type: "postSave",
        target: { allOf: "widget" },
        handler: async (_result, ctx) => {
          calls.push({ tenant: ctx.user.tenantId });
        },
      });
    });
    const pipeline = createLifecycleHooks(createRegistry([featureA, featureB]));
    const createWidget = (ctx: Parameters<typeof stubHandlerContext>[0]) =>
      pipeline.runPostSave("feat-a:write:widget:create", widgetSaveCtx, stubHandlerContext(ctx));
    return { calls, createWidget };
  }

  test("Tenant A (feat-b enabled) → hook fires; Tenant B (feat-b disabled) → skipped", async () => {
    const { calls, createWidget } = setupTwoFeatures();
    const effectiveFeatures = (tenantId: TenantId) =>
      tenantId === tenantA ? new Set(["feat-a", "feat-b"]) : new Set(["feat-a"]);

    await createWidget({ tenantId: tenantA, effectiveFeatures });
    await createWidget({ tenantId: tenantB, effectiveFeatures });

    expect(calls).toEqual([{ tenant: tenantA }]);
  });

  // Apps and boot-time pipeline calls without toggles wire no resolver; the
  // registry treats undefined as "skip filter".
  test("ctx without an effectiveFeatures resolver → hook fires", async () => {
    const { calls, createWidget } = setupTwoFeatures();

    await createWidget(undefined);

    expect(calls).toHaveLength(1);
  });

  // The pipeline must not memoize the set: toggle changes take effect without a restart.
  test("effectiveFeatures is consulted on every call (no stale cache)", async () => {
    const { calls, createWidget } = setupTwoFeatures();
    const enabled = new Set<string>(["feat-a", "feat-b"]);
    const effectiveFeatures = () => enabled;

    await createWidget({ tenantId: tenantA, effectiveFeatures });
    enabled.delete("feat-b");
    await createWidget({ tenantId: tenantA, effectiveFeatures });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.tenant).toBe(tenantA);
  });
});

describe("buildEventId — dedup key construction", () => {
  test("includes handler, id, version and phase when payload is complete", () => {
    const payload = { id: 42, data: { version: 3 } };
    expect(buildEventId("users:write:user:create", payload, "postSave:afterCommit")).toBe(
      "users:write:user:create:42:3:postSave:afterCommit",
    );
  });

  test("falls back to version 0 when payload has no data.version", () => {
    expect(buildEventId("handler", { id: 42 }, "phase")).toBe("handler:42:0:phase");
  });

  // Without an id, runHookSet takes its warn-log path. id=0 counts as absent:
  // serial PKs start at 1, so skipping dedup beats colliding on a sentinel.
  test.each([
    ["null payload", null],
    ["undefined payload", undefined],
    ["string payload", "string"],
    ["number payload", 123],
    ["payload without id", {}],
    ["payload with version but no id", { data: { version: 5 } }],
    ["payload with id 0", { id: 0 }],
  ])("returns null for %s", (_title, payload) => {
    expect(buildEventId("handler", payload, "phase")).toBeNull();
  });
});

describe("runPreDelete", () => {
  test("runs feature, entity and system hooks in that order", async () => {
    const calls: string[] = [];
    const registry = userRegistry((r) => {
      r.hook({ type: "preDelete", target: "user", handler: record(calls, "handler") });
      r.hook({ type: "preDelete", target: { allOf: "user" }, handler: record(calls, "entity") });
    });
    const pipeline = createLifecycleHooks(registry, {
      preDelete: [systemHook("sys", 1000, record(calls, "system"))],
    });
    await pipeline.runPreDelete("test:write:user", deletectx, stubHandlerContext());
    expect(calls).toEqual(["handler", "entity", "system"]);
  });

  test("a hook throwing aborts the delete (rejects, not swallowed)", async () => {
    const registry = userRegistry((r) => {
      r.hook({ type: "preDelete", target: "user", handler: fails("blocked-delete") });
    });
    await expect(
      createLifecycleHooks(registry).runPreDelete(
        "test:write:user",
        deletectx,
        stubHandlerContext(),
      ),
    ).rejects.toThrow("blocked-delete");
  });

  test("system hook with a non-inTransaction phase is skipped", async () => {
    const calls: string[] = [];
    const pipeline = createLifecycleHooks(userRegistry(), {
      preDelete: [systemHook("sys", 1000, record(calls, "system"), { phase: "afterCommit" })],
    });
    await pipeline.runPreDelete("test:write:user", deletectx, stubHandlerContext());
    expect(calls).toEqual([]);
  });
});

describe("runPostDelete", () => {
  test("runs feature then system hooks (best-effort by default phase)", async () => {
    const calls: string[] = [];
    const registry = userRegistry((r) => {
      r.hook({ type: "postDelete", target: "user", handler: record(calls, "feature") });
    });
    const pipeline = createLifecycleHooks(registry, {
      postDelete: [systemHook("sys", 1000, record(calls, "system"))],
    });
    await pipeline.runPostDelete("test:write:user", deletectx, stubHandlerContext());
    expect(calls).toEqual(["feature", "system"]);
  });

  test("inTransaction phase: hook errors throw", async () => {
    const registry = userRegistry((r) => {
      r.hook({
        type: "postDelete",
        target: "user",
        handler: fails("postDelete-inTx-boom"),
        phase: "inTransaction",
      });
    });
    await expect(
      createLifecycleHooks(registry).runPostDelete(
        "test:write:user",
        deletectx,
        stubHandlerContext(),
        "inTransaction",
      ),
    ).rejects.toThrow("postDelete-inTx-boom");
  });
});

describe("runPostSaveBatch / runPostDeleteBatch", () => {
  test("no batch hooks registered → resolves without throwing", async () => {
    const pipeline = createLifecycleHooks(userRegistry());
    await expect(
      pipeline.runPostSaveBatch([savectx], stubHandlerContext()),
    ).resolves.toBeUndefined();
    await expect(
      pipeline.runPostDeleteBatch([deletectx], stubHandlerContext()),
    ).resolves.toBeUndefined();
  });

  test("runPostSaveBatch runs system hooks with the batch payload", async () => {
    const seen: (readonly SaveContext[])[] = [];
    const collect = async (results: readonly SaveContext[]) => {
      seen.push(results);
    };
    const pipeline = createLifecycleHooks(userRegistry(), {
      postSaveBatch: [systemHook("a", 1000, collect)],
    });
    await pipeline.runPostSaveBatch([savectx], stubHandlerContext());
    expect(seen).toEqual([[savectx]]);
  });

  test("runPostDeleteBatch runs system hooks with the batch payload", async () => {
    const seen: (readonly DeleteContext[])[] = [];
    const collect = async (payloads: readonly DeleteContext[]) => {
      seen.push(payloads);
    };
    const pipeline = createLifecycleHooks(userRegistry(), {
      postDeleteBatch: [systemHook("a", 1000, collect)],
    });
    await pipeline.runPostDeleteBatch([deletectx], stubHandlerContext());
    expect(seen).toEqual([[deletectx]]);
  });

  test.each([
    [
      "postSaveBatch",
      (pipeline: ReturnType<typeof createLifecycleHooks>) =>
        pipeline.runPostSaveBatch([savectx], stubHandlerContext()),
    ],
    [
      "postDeleteBatch",
      (pipeline: ReturnType<typeof createLifecycleHooks>) =>
        pipeline.runPostDeleteBatch([deletectx], stubHandlerContext()),
    ],
  ])("one %s hook throwing doesn't stop the others — logged, never thrown", async (_name, run) => {
    await withMutedConsoleError(async (errorSpy) => {
      const calls: string[] = [];
      const hooks = [
        systemHook("failing", 1000, fails("batch-hook-boom")),
        systemHook("ok", 1001, record(calls, "ok-ran")),
      ];
      // Both slots filled: running the wrong slot on top would record "ok-ran" twice.
      const systemHooks: SystemHooks = { postSaveBatch: hooks, postDeleteBatch: hooks };
      await run(createLifecycleHooks(userRegistry(), systemHooks));
      expect(calls).toEqual(["ok-ran"]);
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  test("a failing batch hook is logged under its own name when priority reorders the hooks", async () => {
    await withMutedConsoleError(async (errorSpy) => {
      const pipeline = createLifecycleHooks(userRegistry(), {
        postSaveBatch: [
          systemHook("late-ok", 1001, async () => {}),
          systemHook("early-failing", 1000, fails("batch-hook-boom")),
        ],
      });
      await pipeline.runPostSaveBatch([savectx], stubHandlerContext());
      const logged = JSON.stringify(errorSpy.mock.calls);
      expect(logged).toContain("early-failing: Error: batch-hook-boom");
      expect(logged).not.toContain("late-ok");
    });
  });
});
