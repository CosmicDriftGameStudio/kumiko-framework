import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  InternalError,
  RateLimitError,
  UnprocessableError,
  ValidationError,
} from "@cosmicdrift/kumiko-framework/errors";
import type { ToolCallRequest, ToolCallResult, ToolDispatcher } from "../tool-dispatch.ts";
import { dispatchToolCall, TOOL_CALL_ERROR_CODES } from "../tool-dispatch.ts";
import type { ToolDispatchDescriptor } from "../types.ts";

const CALLER: SessionUser = { id: "user-1", tenantId: "tenant-1", roles: ["member"] };

const DISPATCH_TABLE = new Map<string, ToolDispatchDescriptor>([
  [
    "search_vendor",
    { kind: "search", entityName: "vendor", qn: "vendor-feature:query:vendor:list", risk: "low" },
  ],
  [
    "find_vendor_by_iban",
    {
      kind: "findBy",
      entityName: "vendor",
      fieldName: "iban",
      qn: "vendor-feature:query:vendor:list",
      risk: "low",
    },
  ],
  [
    "get_vendor",
    {
      kind: "server",
      op: "query",
      qn: "vendor-feature:query:vendor:detail",
      risk: "low",
      entity: "vendor",
      detail: true,
    },
  ],
  [
    "list_vendor",
    {
      kind: "server",
      op: "query",
      qn: "vendor-feature:query:vendor:list",
      risk: "low",
      entity: "vendor",
      list: { searchableFields: ["name"], filterableFields: ["status"] },
    },
  ],
  [
    "vendor_feature_vendor_approve",
    {
      kind: "server",
      op: "write",
      qn: "vendor-feature:write:vendor:approve",
      risk: "mid",
      entity: "vendor",
      detailQn: "vendor-feature:query:vendor:detail",
    },
  ],
  [
    "vendor_feature_vendor_ping",
    {
      kind: "server",
      op: "write",
      qn: "vendor-feature:write:vendor:ping",
      risk: "mid",
    },
  ],
  [
    "navigate",
    {
      kind: "client",
      op: "navigate",
      entityScreens: new Map([["vendor", "vendor-detail"]]),
      screenIds: new Set(["vendor-list", "vendor-detail"]),
    },
  ],
  [
    "open_form",
    {
      kind: "client",
      op: "open_form",
      formScreens: new Map([["vendor-feature:write:vendor:approve", "vendor-approve-form"]]),
    },
  ],
  ["ask_user", { kind: "client", op: "ask_user" }],
]);

type Call = { type: string; payload: unknown; user: SessionUser; requestId?: string };

function recordingDispatcher(
  overrides: Partial<ToolDispatcher> = {},
): ToolDispatcher & { queryCalls: Call[]; writeCalls: Call[] } {
  const queryCalls: Call[] = [];
  const writeCalls: Call[] = [];
  return {
    queryCalls,
    writeCalls,
    query: async (type, payload, user) => {
      queryCalls.push({ type, payload, user });
      return { rows: [{ id: "vendor-1" }] };
    },
    write: async (type, payload, user, requestId) => {
      writeCalls.push({ type, payload, user, requestId });
      return { isSuccess: true, data: { id: "vendor-1", version: 2 } };
    },
    ...overrides,
  };
}

function request(overrides: Partial<ToolCallRequest>): ToolCallRequest {
  return {
    dispatcher: recordingDispatcher(),
    user: CALLER,
    toolName: "search_vendor",
    input: {},
    dispatchTable: DISPATCH_TABLE,
    runId: "run-1",
    toolCallId: "call-1",
    ...overrides,
  };
}

function call(toolName: string, input: ToolCallRequest["input"], dispatcher?: ToolDispatcher) {
  return dispatchToolCall(
    request({ toolName, input, ...(dispatcher !== undefined && { dispatcher }) }),
  );
}

const ROWS = { ok: true, data: { rows: [{ id: "vendor-1" }] } } as const;
const GENERIC_FAILURE = {
  ok: false,
  error: "Tool failed unexpectedly",
  code: "internal_error",
} as const;
const LIST_QN = "vendor-feature:query:vendor:list";
const DETAIL_QN = "vendor-feature:query:vendor:detail";
const APPROVE_QN = "vendor-feature:write:vendor:approve";

describe("dispatchToolCall — search/findBy (unchanged behaviour)", () => {
  test("unknown tool name returns an error result without calling the dispatcher", async () => {
    const dispatcher = recordingDispatcher();

    expect(await call("search_ghost", {}, dispatcher)).toEqual({
      ok: false,
      error: 'Unknown tool "search_ghost"',
      code: TOOL_CALL_ERROR_CODES.unknownTool,
    });
    expect(dispatcher.queryCalls).toHaveLength(0);
  });

  test.each<[string, string, Record<string, unknown>, Record<string, unknown>]>([
    [
      "search tool dispatches to <entity>:list with a search payload",
      "search_vendor",
      { query: "Müller GmbH" },
      { search: "Müller GmbH", limit: 10 },
    ],
    [
      "findBy tool dispatches to <entity>:list with an exact filter payload",
      "find_vendor_by_iban",
      { iban: "DE89370400440532013000" },
      { filter: { field: "iban", op: "eq", value: "DE89370400440532013000" }, limit: 10 },
    ],
    [
      "list_<entity> builds the entityListSchema payload with totalCount + clamped limit",
      "list_vendor",
      { search: "acme", filters: [{ field: "status", op: "eq", value: "active" }], limit: 999 },
      {
        totalCount: true,
        search: "acme",
        filters: [{ field: "status", op: "eq", value: "active" }],
        limit: 200,
      },
    ],
  ])("%s, using the caller's identity", async (_name, toolName, input, payload) => {
    const dispatcher = recordingDispatcher();

    expect(await call(toolName, input, dispatcher)).toEqual(ROWS);
    expect(dispatcher.queryCalls).toEqual([{ type: LIST_QN, payload, user: CALLER }]);
  });

  test.each<[string, Error, ToolCallResult]>([
    [
      "a cap-check rejection keeps its message and code in the error result",
      new AccessDeniedError({ message: "cap exceeded for vendor:list" }),
      { ok: false, error: "cap exceeded for vendor:list", code: "access_denied" },
    ],
    [
      "an unexpected throw (e.g. missing handler) becomes a generic error result, not a throw",
      new Error("no handler registered for qn 'vendor:list'"),
      GENERIC_FAILURE,
    ],
  ])("%s", async (_name, thrown, expected) => {
    const dispatcher = recordingDispatcher({
      query: async () => {
        throw thrown;
      },
    });

    expect(await call("search_vendor", { query: "anything" }, dispatcher)).toEqual(expected);
  });
});

describe("dispatchToolCall — get_/list_ server query tools", () => {
  test("get_<entity> requires a non-empty string id, then queries detail with { id }", async () => {
    const dispatcher = recordingDispatcher();
    expect(await call("get_vendor", {}, dispatcher)).toMatchObject({
      ok: false,
      code: TOOL_CALL_ERROR_CODES.invalidToolCall,
    });
    expect(dispatcher.queryCalls).toHaveLength(0);

    expect(await call("get_vendor", { id: "vendor-1" }, dispatcher)).toEqual(ROWS);
    expect(dispatcher.queryCalls).toEqual([
      { type: DETAIL_QN, payload: { id: "vendor-1" }, user: CALLER },
    ]);
  });

  test.each<[string, string, string]>([
    ["a filter field outside the descriptor's allowlist", "notFilterable", "eq"],
    ["an unsupported filter operator", "status", "like"],
  ])("list_<entity> rejects %s", async (_name, field, op) => {
    const dispatcher = recordingDispatcher();
    const filters = [{ field, op, value: "x" }];

    expect((await call("list_vendor", { filters }, dispatcher)).ok).toBe(false);
    expect(dispatcher.queryCalls).toHaveLength(0);
  });
});

describe("dispatchToolCall — server write tools", () => {
  test("passes the model's version untouched and re-reads via detail after the write", async () => {
    const dispatcher = recordingDispatcher({
      query: async (type, payload, user) => {
        dispatcher.queryCalls.push({ type, payload, user });
        return { id: "vendor-1", version: 6 };
      },
    });
    const input = { id: "vendor-1", note: "looks good", version: 5 };

    expect((await call("vendor_feature_vendor_approve", input, dispatcher)).ok).toBe(true);
    expect(dispatcher.writeCalls).toHaveLength(1);
    expect(dispatcher.writeCalls[0]?.payload).toEqual({
      id: "vendor-1",
      note: "looks good",
      version: 5,
    });
    // Only the post-write re-read: field-level filtered, not the raw write result.
    expect(dispatcher.queryCalls).toEqual([
      { type: DETAIL_QN, payload: { id: "vendor-1" }, user: CALLER },
    ]);
  });

  test("a write without a detail handler still dispatches and returns ok", async () => {
    const dispatcher = recordingDispatcher();
    const table = new Map<string, ToolDispatchDescriptor>([
      ["plain_approve", { kind: "server", op: "write", qn: APPROVE_QN, risk: "mid" }],
    ]);
    const result = await dispatchToolCall(
      request({
        dispatcher,
        dispatchTable: table,
        toolName: "plain_approve",
        input: { id: "vendor-1", version: 3 },
      }),
    );

    expect(result).toEqual({ ok: true, data: { id: "vendor-1", version: 2 } });
    expect(dispatcher.writeCalls).toHaveLength(1);
    expect(dispatcher.writeCalls[0]?.payload).toEqual({ id: "vendor-1", version: 3 });
    expect(dispatcher.queryCalls).toHaveLength(0);
  });

  test("a write rejection becomes an error result, never a throw or the raw payload", async () => {
    const dispatcher = recordingDispatcher({
      query: async () => ({ id: "vendor-1", version: 5 }),
      write: async () => ({
        isSuccess: false,
        error: {
          code: "access_denied",
          httpStatus: 403,
          i18nKey: "errors.access_denied",
          message: "access denied",
        },
      }),
    });

    expect(await call("vendor_feature_vendor_approve", { id: "vendor-1" }, dispatcher)).toEqual({
      ok: false,
      error: "access denied",
      code: "access_denied",
    });
  });

  // Real create/update shape is `{ id, data: <projection>, changes, previous, ... }`: the version
  // lives on the projection, not the top level.
  test.each<[string, Record<string, unknown>]>([
    ["returns only id/version scalars", { id: "vendor-9", version: 1, secret: "leak" }],
    [
      "falls back to id/version nested under the write result's `data` projection",
      {
        kind: "save",
        id: "vendor-9",
        data: { id: "vendor-9", version: 1, secret: "leak" },
        changes: { secret: "leak" },
        previous: {},
      },
    ],
  ])("no detailQn: %s, never the raw write payload", async (_name, data) => {
    const dispatcher = recordingDispatcher({ write: async () => ({ isSuccess: true, data }) });

    expect(await call("vendor_feature_vendor_ping", {}, dispatcher)).toEqual({
      ok: true,
      data: { id: "vendor-9", version: 1 },
    });
  });

  test("detailQn re-read throwing (e.g. a delete) falls back to id/version scalars", async () => {
    let queries = 0;
    const dispatcher: ToolDispatcher = {
      query: async () => {
        queries += 1;
        throw new Error("row not found");
      },
      write: async () => ({ isSuccess: true, data: { id: "vendor-1", version: 6 } }),
    };
    const input = { id: "vendor-1", version: 5 };

    expect(await call("vendor_feature_vendor_approve", input, dispatcher)).toEqual({
      ok: true,
      data: { id: "vendor-1", version: 6 },
    });
    expect(queries).toBe(1);
  });
});

describe("dispatchToolCall — client tools", () => {
  test.each<[string, string, Record<string, unknown>, Record<string, unknown>]>([
    [
      "navigate resolves { entity, id } to the entity's detail screen",
      "navigate",
      { entity: "vendor", id: "vendor-1" },
      { kind: "navigate", screenId: "vendor-detail", params: { id: "vendor-1" } },
    ],
    [
      "navigate resolves { screenId, params } when screenId is in the allowlist",
      "navigate",
      { screenId: "vendor-list", params: { tab: "open" } },
      { kind: "navigate", screenId: "vendor-list", params: { tab: "open" } },
    ],
    [
      "open_form resolves a known handler QN to its form screen",
      "open_form",
      { handlerQn: APPROVE_QN },
      { kind: "open_form", screenId: "vendor-approve-form", handlerQn: APPROVE_QN, prefill: {} },
    ],
  ])("%s", async (_name, toolName, input, data) => {
    expect(await call(toolName, input)).toEqual({ ok: true, data });
  });

  test.each<[string, string, Record<string, unknown>]>([
    ["navigate rejects an unknown entity", "navigate", { entity: "ghost", id: "1" }],
    [
      "navigate rejects a screenId outside the manifest allowlist",
      "navigate",
      { screenId: "not-a-real-screen" },
    ],
    [
      "open_form rejects an unmapped handler QN",
      "open_form",
      { handlerQn: "vendor-feature:write:vendor:ghost" },
    ],
  ])("%s", async (_name, toolName, input) => {
    expect((await call(toolName, input)).ok).toBe(false);
  });

  test("ask_user requires a non-empty question", async () => {
    expect(await call("ask_user", {})).toMatchObject({
      ok: false,
      code: TOOL_CALL_ERROR_CODES.invalidToolCall,
    });
    const options = ["A", "B"];
    expect(await call("ask_user", { question: "Which vendor?", options })).toEqual({
      ok: true,
      data: { kind: "ask_user", question: "Which vendor?", options: ["A", "B"] },
    });
  });

  test("ask_user passes { label, preview } options and rejects an option without label", async () => {
    const options = ["Maybe", { label: "Yes", preview: "It has one." }];
    expect(await call("ask_user", { question: "Hitch?", options })).toEqual({
      ok: true,
      data: { kind: "ask_user", question: "Hitch?", options },
    });

    const noLabel = await call("ask_user", { question: "Hitch?", options: [{ preview: "x" }] });
    expect(noLabel.ok).toBe(false);
  });

  test("ask_user omits options from the result data when not provided", async () => {
    const result = await call("ask_user", { question: "Which vendor?" });

    expect(result).toEqual({ ok: true, data: { kind: "ask_user", question: "Which vendor?" } });
    if (result.ok) expect(result.data).not.toHaveProperty("options");
  });

  test.each<[string, unknown]>([
    ["non-array", "A"],
    ["mixed-type", ["A", 1]],
  ])("ask_user rejects a %s options argument", async (_kind, options) => {
    const result = await call("ask_user", { question: "Which vendor?", options });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(`"options"`);
  });
});

describe("dispatchToolCall — failure classification", () => {
  function failingWrite(write: ToolDispatcher["write"]) {
    const logged: { msg: string; data: Record<string, unknown> | undefined }[] = [];
    const log = {
      error: (msg: string, data?: Record<string, unknown>) => {
        logged.push({ msg, data });
      },
    };
    const dispatcher = recordingDispatcher({ write });
    const run = () =>
      dispatchToolCall(request({ dispatcher, log, toolName: "vendor_feature_vendor_ping" }));
    return { run, logged };
  }

  const throwingWrite = (thrown: unknown) =>
    failingWrite(async () => {
      throw thrown;
    });

  test("InternalError hides its text, reports internal_error and logs the cause", async () => {
    const cause = new InternalError({ message: "pg connection to 10.0.0.5 refused" });
    const { run, logged } = throwingWrite(cause);

    expect(await run()).toEqual(GENERIC_FAILURE);
    expect(logged).toHaveLength(1);
    expect(logged[0]?.data).toMatchObject({
      toolName: "vendor_feature_vendor_ping",
      code: "internal_error",
      cause,
    });
  });

  test("a plain Error never leaks its message", async () => {
    const { run, logged } = throwingWrite(new Error("db password=hunter2"));
    const result = await run();

    expect(result).toEqual(GENERIC_FAILURE);
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(logged).toHaveLength(1);
  });

  test("a thrown string yields the generic message", async () => {
    expect(await throwingWrite("secret-token-abc").run()).toEqual(GENERIC_FAILURE);
  });

  test.each<[string, Error, string, string]>([
    [
      "unprocessable",
      new UnprocessableError("vendor_blocked", { message: "vendor is blocked" }),
      "vendor is blocked",
      "unprocessable",
    ],
    ["validation", new ValidationError({ fields: [] }), "Validation failed", "validation_error"],
  ])("a %s client error keeps its text and code", async (_kind, thrown, error, code) => {
    expect(await throwingWrite(thrown).run()).toEqual({ ok: false, error, code });
  });

  test("RateLimitError is retryable and exposes retryAfterSeconds", async () => {
    const { run, logged } = throwingWrite(
      new RateLimitError({
        bucket: "agent",
        limit: 5,
        remaining: 0,
        windowSeconds: 60,
        resetAt: "2026-01-01T00:00:00.000Z",
        retryAfterSeconds: 12,
      }),
    );

    expect(await run()).toMatchObject({
      ok: false,
      code: "rate_limited",
      retryable: true,
      retryAfterSeconds: 12,
    });
    expect(logged).toHaveLength(0);
  });

  const writeFailure = (httpStatus: number, code: string, message: string) =>
    failingWrite(async () => ({
      isSuccess: false,
      error: { code, httpStatus, i18nKey: `errors.${code}`, message },
    }));

  test("a 5xx WriteFailure is generic and logged", async () => {
    const { run, logged } = writeFailure(500, "internal_error", "relation vendor_x does not exist");

    expect(await run()).toEqual(GENERIC_FAILURE);
    expect(logged).toHaveLength(1);
  });

  test("a 4xx WriteFailure keeps text and code", async () => {
    const { run, logged } = writeFailure(403, "access_denied", "access denied");

    expect(await run()).toEqual({ ok: false, error: "access denied", code: "access_denied" });
    expect(logged).toHaveLength(0);
  });
});
