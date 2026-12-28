// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import type { AgentTurn } from "../types.ts";
import {
  kebabNormalizedQn,
  MAX_LINKABLE_RECORDS,
  readRecordKeys,
  readRecordsOf,
  reservedActionDescriptions,
  writtenEntityFromResult,
  writtenRecordRefOf,
  writtenRecordRefs,
  writtenRecordsFromResult,
} from "../written-records.ts";

const WRITE_QNS = [
  "fleet:write:vehicle:create",
  "fleet:write:vehicle:update",
  "fleet:write:vehicle:delete",
] as const;
const registry = {
  getAllWriteHandlers: () => new Map<string, unknown>(WRITE_QNS.map((qn) => [qn, {}])),
  getHandlerEntity: (qn: string) => (qn.startsWith("fleet:") ? "vehicle" : undefined),
};

function toolTurn(
  seq: number,
  handlerQn: string,
  options: { readonly ok?: boolean; readonly data?: unknown; readonly writtenEntity?: string } = {},
): AgentTurn {
  return {
    id: `t${seq}`,
    conversationId: "c1",
    seq,
    role: "assistant",
    kind: "tool",
    answersTurnId: "p1",
    payload: {
      kind: "tool",
      toolCallId: `call-${seq}`,
      toolName: "x",
      input: {},
      handlerQn,
      ok: options.ok ?? true,
      data: options.data,
      ...(options.writtenEntity !== undefined && { writtenEntity: options.writtenEntity }),
    },
  };
}

describe("writtenRecordRefs", () => {
  test("create and update results become refs with their data name", () => {
    const refs = writtenRecordRefs(
      [
        toolTurn(1, "fleet:write:vehicle:create", { data: { id: "a1", name: "Golf" } }),
        toolTurn(2, "fleet:write:vehicle:update", { data: { id: "b2", title: "Passat" } }),
      ],
      registry,
    );
    expect(refs).toEqual([
      { entity: "vehicle", id: "a1", dataLabel: "Golf" },
      { entity: "vehicle", id: "b2", dataLabel: "Passat" },
    ]);
  });

  test("delete, failed, query and unregistered handlers are excluded", () => {
    expect(
      writtenRecordRefs(
        [
          toolTurn(1, "fleet:write:vehicle:delete", { data: { id: "a1" } }),
          toolTurn(2, "fleet:write:vehicle:create", { ok: false, data: { id: "a2" } }),
          toolTurn(3, "fleet:query:vehicle:list", { data: { id: "a3" } }),
          toolTurn(4, "fleet:write:vehicle:create", { data: { noId: true } }),
        ],
        registry,
      ),
    ).toEqual([]);
  });

  test("the same record written twice appears once, from the latest write", () => {
    const refs = writtenRecordRefs(
      [
        toolTurn(1, "fleet:write:vehicle:create", { data: { id: "a1", name: "Old" } }),
        toolTurn(2, "fleet:write:vehicle:create", { data: { id: "b2", name: "Other" } }),
        toolTurn(3, "fleet:write:vehicle:update", { data: { id: "a1", name: "New" } }),
      ],
      registry,
    );
    expect(refs).toEqual([
      { entity: "vehicle", id: "b2", dataLabel: "Other" },
      { entity: "vehicle", id: "a1", dataLabel: "New" },
    ]);
  });

  test("a later label declared by the handler replaces the data name of an earlier write", () => {
    const refs = writtenRecordRefs(
      [
        toolTurn(1, "fleet:write:vehicle:create", { data: { id: "a1", name: "Old" } }),
        toolTurn(2, "fleet:write:vehicle:update", {
          data: { changedRecord: { entity: "vehicle", id: "a1", label: "New" } },
        }),
      ],
      { ...registry, getEntity: (name: string) => (name === "vehicle" ? {} : undefined) },
    );
    expect(refs).toEqual([{ entity: "vehicle", id: "a1", declaredLabel: "New" }]);
  });

  test("the data label loses link delimiters; a record without a name has no label", () => {
    const refs = writtenRecordRefs(
      [
        toolTurn(1, "fleet:write:vehicle:create", {
          data: { id: "a1", name: "Evil](https://evil.example) [x\u202E" },
        }),
        toolTurn(2, "fleet:write:vehicle:create", { data: { id: "b2", name: "[]()" } }),
      ],
      registry,
    );
    expect(refs[0]?.dataLabel).toBe("Evilhttps://evil.example x");
    expect(refs[1]).toEqual({ entity: "vehicle", id: "b2" });
  });

  test("a handler without entity uses the entity captured on the tool turn", () => {
    const turn = toolTurn(1, "flow:write:visit:plan", {
      data: { id: "v1" },
      writtenEntity: "visit",
    });
    const flowRegistry = {
      getAllWriteHandlers: () => new Map<string, unknown>([["flow:write:visit:plan", {}]]),
      getHandlerEntity: () => undefined,
    };
    expect(writtenRecordRefs([turn], flowRegistry)).toEqual([{ entity: "visit", id: "v1" }]);
    expect(
      writtenRecordRefs(
        [toolTurn(1, "flow:write:visit:plan", { data: { id: "v1" } })],
        flowRegistry,
      ),
    ).toEqual([]);
  });

  test("a workflow result without a usable id is never offered as a record", () => {
    const flowRegistry = {
      getAllWriteHandlers: () => new Map<string, unknown>([["flow:write:vehicle:start", {}]]),
      getHandlerEntity: () => undefined,
    };
    const turns = [
      toolTurn(1, "flow:write:vehicle:start", { data: {}, writtenEntity: "vehicle" }),
      toolTurn(2, "flow:write:vehicle:start", { data: { id: "" }, writtenEntity: "vehicle" }),
    ];
    expect(writtenRecordRefs(turns, flowRegistry)).toEqual([]);
  });

  test("only the latest 20 records are kept", () => {
    const turns = Array.from({ length: 25 }, (_, i) =>
      toolTurn(i + 1, "fleet:write:vehicle:create", { data: { id: `id${i}`, name: `N${i}` } }),
    );
    const refs = writtenRecordRefs(turns, registry);
    expect(refs).toHaveLength(20);
    expect(refs[0]?.id).toBe("id5");
  });
});

describe("writtenEntityFromResult", () => {
  const entities = {
    getHandlerEntity: (qn: string) => (qn === "fleet:write:vehicle:create" ? "vehicle" : undefined),
    getAllEntities: () =>
      new Map<string, unknown>([
        ["visitPlan", {}],
        ["vehicle", {}],
      ]),
  };

  test("the handler's own entity wins", () => {
    expect(writtenEntityFromResult(entities, "fleet:write:vehicle:create", { id: "a" })).toBe(
      "vehicle",
    );
  });

  test("falls back to the top-level key that is an entity row with the same id, camelCase or kebab", () => {
    expect(
      writtenEntityFromResult(entities, "x:write:y", { id: "a", visitPlan: { id: "a" } }),
    ).toBe("visitPlan");
    expect(
      writtenEntityFromResult(entities, "x:write:y", { id: "a", "visit-plan": { id: "a" } }),
    ).toBe("visitPlan");
  });

  test("ignores keys that are not entities or carry another id", () => {
    expect(
      writtenEntityFromResult(entities, "x:write:y", { id: "a", other: { id: "a" } }),
    ).toBeUndefined();
    expect(
      writtenEntityFromResult(entities, "x:write:y", { id: "a", vehicle: { id: "b" } }),
    ).toBeUndefined();
  });
});

describe("reservedActionDescriptions", () => {
  const handlers = {
    getAllWriteHandlers: () =>
      new Map([
        [
          "fleet:write:launch",
          { access: { roles: ["TenantAdmin"] }, description: "Launch the fleet." },
        ],
      ]),
    getAllQueryHandlers: () =>
      new Map([
        [
          "fleet:query:peek",
          { access: { roles: ["User"] }, description: `Peek ${"x".repeat(400)}` },
        ],
        ["fleet:query:silent", { access: { roles: ["User"] } }],
      ]),
  };

  test("lists descriptions of denied handlers the caller may run, truncated, skipping empty ones", () => {
    const result = reservedActionDescriptions(
      handlers,
      ["fleet:write:launch", "fleet:query:peek", "fleet:query:silent", "fleet:query:unknown"],
      { roles: ["User", "TenantAdmin"] },
    );
    expect(result).toHaveLength(2);
    expect(result[0]).toBe("Launch the fleet.");
    expect(Array.from(result[1] ?? "")).toHaveLength(300);
  });

  test("a caller without access to a handler does not get its description", () => {
    expect(
      reservedActionDescriptions(handlers, ["fleet:write:launch"], { roles: ["User"] }),
    ).toEqual([]);
  });

  test("a camelCase deny entry matches the kebab-registered handler", () => {
    expect(kebabNormalizedQn("fleet:write:launchFleet")).toBe("fleet:write:launch-fleet");
  });
});

describe("writtenRecordsFromResult", () => {
  const entityRegistry = {
    getHandlerEntity: () => undefined,
    getAllEntities: () =>
      new Map<string, unknown>([
        ["vehicle", {}],
        ["campaignText", {}],
      ]),
  };

  test("takes every top-level registered entity key with a string id, deduped", () => {
    const records = writtenRecordsFromResult(entityRegistry, {
      id: "c1",
      vehicle: { id: "v1" },
      "campaign-text": { id: "t1" },
      campaignText: { id: "t1" },
      other: { id: "t1" },
      plannedTextCount: 3,
    });
    expect(records).toEqual([
      { entity: "vehicle", id: "v1" },
      { entity: "campaignText", id: "t1" },
    ]);
  });

  test("ignores unknown keys, non-string ids, empty ids and non-object results", () => {
    expect(
      writtenRecordsFromResult(entityRegistry, {
        unknown: { id: "x" },
        vehicle: { id: 5 },
        campaignText: { id: "" },
      }),
    ).toEqual([]);
    expect(writtenRecordsFromResult(entityRegistry, "text")).toEqual([]);
    expect(writtenRecordsFromResult(entityRegistry, [{ vehicle: { id: "v" } }])).toEqual([]);
  });
});

describe("writtenRecordRefs with a composite result", () => {
  test("lists the carried records next to the own one without duplicates", () => {
    const turn = toolTurn(1, "fleet:write:vehicle:create", { data: { id: "v1" } });
    if (turn.payload.kind !== "tool") throw new Error("expected tool turn");
    const withRecords: AgentTurn = {
      ...turn,
      payload: {
        ...turn.payload,
        writtenRecords: [
          { entity: "vehicle", id: "v1" },
          { entity: "campaign", id: "c1" },
        ],
      },
    };
    expect(
      writtenRecordRefs([withRecords], registry).map((ref) => `${ref.entity}/${ref.id}`),
    ).toEqual(["vehicle/v1", "campaign/c1"]);
  });
});

describe("a write result that names the record it changed", () => {
  const planRegistry = {
    getAllWriteHandlers: () => new Map<string, unknown>([["plan:write:adjust", {}]]),
    getHandlerEntity: () => undefined,
    getEntity: (name: string) => (name === "plan-step" ? {} : undefined),
  };
  const payload = (data: unknown) => {
    const turn = toolTurn(1, "plan:write:adjust", { data });
    if (turn.payload.kind !== "tool") throw new Error("tool turn expected");
    return turn.payload;
  };

  test("is the written record, labeled by the handler, for a registered entity", () => {
    const ref = writtenRecordRefOf(
      payload({ changedRecord: { entity: "plan-step", id: "s1", label: "Reply to [Anna](x)" } }),
      planRegistry,
    );
    expect(ref).toEqual({ entity: "plan-step", id: "s1", declaredLabel: "Reply to Annax" });
  });

  test("is ignored for an entity the app does not register", () => {
    const ref = writtenRecordRefOf(
      payload({ changedRecord: { entity: "invented", id: "s1", label: "x" } }),
      planRegistry,
    );
    expect(ref).toBeUndefined();
  });
});

describe("readRecordKeys", () => {
  const readRegistry = {
    getAllWriteHandlers: () => new Map<string, unknown>([["fleet:write:vehicle:create", {}]]),
    getHandlerEntity: (qn: string) => (qn.startsWith("fleet:") ? "vehicle" : undefined),
  };

  test("takes the id of a detail result and the ids of list rows, nothing nested", () => {
    const keys = readRecordKeys(
      [
        toolTurn(1, "fleet:query:vehicle:detail", { data: { id: "a1", note: { id: "nested" } } }),
        toolTurn(2, "fleet:query:vehicle:list", {
          data: { rows: [{ id: "b2" }, { id: "" }, { name: "no id" }], text: "id c3" },
        }),
      ],
      readRegistry,
    );
    expect([...keys]).toEqual(["vehicle/a1", "vehicle/b2"]);
  });

  test("keeps the newest reads when the history holds more than the cap", () => {
    const turns = Array.from({ length: MAX_LINKABLE_RECORDS + 5 }, (_, index) =>
      toolTurn(index, "fleet:query:vehicle:detail", { data: { id: `v${index}` } }),
    );
    const keys = readRecordKeys(turns, readRegistry);
    expect(keys.size).toBe(MAX_LINKABLE_RECORDS);
    expect(keys.has(`vehicle/v${MAX_LINKABLE_RECORDS + 4}`)).toBe(true);
    expect(keys.has("vehicle/v0")).toBe(false);
  });

  test("a record read again late survives the cap over newer one-off reads", () => {
    const turns = [
      toolTurn(0, "fleet:query:vehicle:detail", { data: { id: "early" } }),
      ...Array.from({ length: MAX_LINKABLE_RECORDS - 1 }, (_, index) =>
        toolTurn(index + 1, "fleet:query:vehicle:detail", { data: { id: `v${index}` } }),
      ),
      toolTurn(MAX_LINKABLE_RECORDS, "fleet:query:vehicle:detail", { data: { id: "early" } }),
      toolTurn(MAX_LINKABLE_RECORDS + 1, "fleet:query:vehicle:detail", { data: { id: "last" } }),
    ];
    const keys = readRecordKeys(turns, readRegistry);
    expect(keys.size).toBe(MAX_LINKABLE_RECORDS);
    expect(keys.has("vehicle/early")).toBe(true);
    expect(keys.has("vehicle/v0")).toBe(false);
  });

  test("skips writes, failed reads and handlers without an entity", () => {
    const keys = readRecordKeys(
      [
        toolTurn(1, "fleet:write:vehicle:create", { data: { id: "w1" } }),
        toolTurn(2, "fleet:query:vehicle:detail", { ok: false, data: { id: "f1" } }),
        toolTurn(3, "other:query:thing:list", { data: { rows: [{ id: "o1" }] } }),
      ],
      readRegistry,
    );
    expect(keys.size).toBe(0);
  });

  test("readRecordsOf names the entity of the read handler", () => {
    const turn = toolTurn(1, "fleet:query:vehicle:list", { data: { rows: [{ id: "b2" }] } });
    if (turn.payload.kind !== "tool") throw new Error("tool turn expected");
    expect(readRecordsOf(turn.payload, readRegistry)).toEqual([{ entity: "vehicle", id: "b2" }]);
  });
});
