import { describe, expect, test } from "bun:test";
import type { ChatMessage, ToolCall } from "@cosmicdrift/kumiko-ai-foundation";
import type {
  ToolCatalog,
  ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  ACTION_DIRECTORY_HEADER,
  actionDirectoryBlock,
  describeActionResult,
  directoryActionNames,
  providerToolsFor,
  summaryOf,
  unwrapRunActionCalls,
  wrapActionToolUses,
} from "../action-directory.ts";
import { DESCRIBE_ACTION_TOOL_NAME, RUN_ACTION_TOOL_NAME } from "../types.ts";

const LONG_DESCRIPTION = `${"x".repeat(200)}`;

const CATALOG: ToolCatalog = {
  tools: [
    { name: "navigate", description: "Open a screen.", inputSchema: { type: "object" } },
    { name: "ask_user", description: "Ask the user.", inputSchema: { type: "object" } },
    {
      name: "vehicle_get_vehicle",
      description: "Reads one vehicle. Second sentence is dropped.\nSecond line too.",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
    },
    {
      name: "vehicle_update_vehicle",
      description: "Updates a vehicle.",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
    },
    {
      name: "vehicle_dry_run",
      description: "",
      inputSchema: { type: "object" },
    },
    { name: "search_vehicle", description: LONG_DESCRIPTION, inputSchema: { type: "object" } },
    { name: "open_form", description: "Open a form.", inputSchema: { type: "object" } },
  ],
  dispatchTable: new Map<string, ToolDispatchDescriptor>([
    [
      "navigate",
      { kind: "client", op: "navigate", entityScreens: new Map(), screenIds: new Set() },
    ],
    ["ask_user", { kind: "client", op: "ask_user" }],
    [
      "vehicle_get_vehicle",
      { kind: "server", op: "query", qn: "vehicle:query:vehicle:detail", risk: "low" },
    ],
    [
      "vehicle_update_vehicle",
      { kind: "server", op: "write", qn: "vehicle:write:vehicle:update", risk: "mid" },
    ],
    ["vehicle_dry_run", { kind: "server", op: "query", qn: "vehicle:query:dry-run", risk: "mid" }],
    [
      "search_vehicle",
      { kind: "search", entityName: "vehicle", qn: "vehicle:query:vehicle:list", risk: "low" },
    ],
    ["open_form", { kind: "client", op: "open_form", formScreens: new Map() }],
  ]),
};

describe("directoryActionNames", () => {
  test("lists every dispatchable name except navigate and ask_user; open_form is an action", () => {
    expect([...directoryActionNames(CATALOG)]).toEqual([
      "vehicle_get_vehicle",
      "vehicle_update_vehicle",
      "vehicle_dry_run",
      "search_vehicle",
      "open_form",
    ]);
  });

  test("skips the reserved names describe_action and run_action", () => {
    const writeDescriptor: ToolDispatchDescriptor = {
      kind: "server",
      op: "write",
      qn: "run:write:action",
      risk: "mid",
    };
    const catalog: ToolCatalog = {
      ...CATALOG,
      dispatchTable: new Map<string, ToolDispatchDescriptor>([
        ...CATALOG.dispatchTable,
        [RUN_ACTION_TOOL_NAME, writeDescriptor],
        [DESCRIBE_ACTION_TOOL_NAME, { ...writeDescriptor, op: "query" }],
      ]),
    };

    const names = directoryActionNames(catalog);

    expect(names.has(RUN_ACTION_TOOL_NAME)).toBe(false);
    expect(names.has(DESCRIBE_ACTION_TOOL_NAME)).toBe(false);
    expect(names.has("vehicle_get_vehicle")).toBe(true);
  });
});

describe("providerToolsFor", () => {
  test("the provider gets the native client tools plus describe_action and run_action", () => {
    const tools = providerToolsFor(CATALOG);
    expect(tools.map((tool) => tool.name)).toEqual([
      "navigate",
      "ask_user",
      DESCRIBE_ACTION_TOOL_NAME,
      RUN_ACTION_TOOL_NAME,
    ]);
    expect(tools.at(-1)?.inputSchema).toMatchObject({ required: ["name", "input"] });
  });

  test("the directory tools do not depend on the other actions", () => {
    const smaller: ToolCatalog = {
      tools: CATALOG.tools.slice(0, 3),
      dispatchTable: CATALOG.dispatchTable,
    };
    expect(providerToolsFor(smaller)).toEqual(providerToolsFor(CATALOG));
  });
});

describe("actionDirectoryBlock", () => {
  test("one line per action with kind and first sentence, in catalog order", () => {
    const lines = actionDirectoryBlock(CATALOG).split("\n");
    expect(lines[0]).toStartWith(ACTION_DIRECTORY_HEADER);
    expect(lines.slice(1)).toEqual([
      "- vehicle_get_vehicle (read): Reads one vehicle.",
      "- vehicle_update_vehicle (write): Updates a vehicle.",
      "- vehicle_dry_run (read, needs approval)",
      `- search_vehicle (read): ${"x".repeat(159)}…`,
      "- open_form (app): Open a form.",
    ]);
  });
});

describe("wrapActionToolUses", () => {
  const providerNames = new Set(["navigate", "ask_user", "describe_action", "run_action"]);
  const toolUse = (name: string): ChatMessage => ({
    role: "assistant",
    content: [{ type: "tool_use", id: `id-${name}`, name, input: { a: 1 } }],
  });

  test("a catalog action becomes a run_action call", () => {
    const [wrapped] = wrapActionToolUses([toolUse("vehicle_get_vehicle")], providerNames);
    expect(wrapped?.content).toEqual([
      {
        type: "tool_use",
        id: "id-vehicle_get_vehicle",
        name: "run_action",
        input: { name: "vehicle_get_vehicle", input: { a: 1 } },
      },
    ]);
  });

  test("fixed tools, text and tool results stay as they are", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "hi" },
      toolUse("navigate"),
      toolUse("ask_user"),
      toolUse("describe_action"),
      toolUse("run_action"),
      { role: "user", content: [{ type: "tool_result", toolUseId: "x", content: "{}" }] },
    ];
    expect(wrapActionToolUses(messages, providerNames)).toEqual(messages);
  });
});

describe("unwrapRunActionCalls", () => {
  const run = (input: Record<string, unknown>, id = "c1"): ToolCall => ({
    id,
    name: "run_action",
    input,
  });

  test("a valid call becomes the named action at the same position", () => {
    const describe: ToolCall = {
      id: "a",
      name: "describe_action",
      input: { name: "vehicle_get_vehicle" },
    };
    const navigate: ToolCall = { id: "c", name: "navigate", input: {} };
    const calls = [
      describe,
      run({ name: "vehicle_update_vehicle", input: { id: "v1" } }, "b"),
      navigate,
    ];
    expect(unwrapRunActionCalls(calls, CATALOG).calls).toEqual([
      describe,
      { id: "b", name: "vehicle_update_vehicle", input: { id: "v1" } },
      navigate,
    ]);
  });

  describe("confidence and unsure beside name and input", () => {
    const metaOf = (extra: Record<string, unknown>) =>
      unwrapRunActionCalls(
        [run({ name: "vehicle_update_vehicle", input: { id: "v1" }, ...extra }, "c9")],
        CATALOG,
      );

    test("arrive keyed by tool call id; the action input stays untouched", () => {
      const { calls, meta } = metaOf({ confidence: 0.8, unsure: "Nachname fehlt" });
      expect(calls[0]).toEqual({ id: "c9", name: "vehicle_update_vehicle", input: { id: "v1" } });
      expect(meta.get("c9")).toEqual({ confidence: 0.8, unsure: "Nachname fehlt" });
    });

    test("confidence is clamped to 0..1, non-finite values are dropped", () => {
      expect(metaOf({ confidence: 7 }).meta.get("c9")).toEqual({ confidence: 1 });
      expect(metaOf({ confidence: -2 }).meta.get("c9")).toEqual({ confidence: 0 });
      expect(metaOf({ confidence: Number.NaN }).meta.has("c9")).toBe(false);
      expect(metaOf({ confidence: Number.POSITIVE_INFINITY }).meta.has("c9")).toBe(false);
      expect(metaOf({ confidence: "0.9" }).meta.has("c9")).toBe(false);
    });

    test("unsure is trimmed and cut at 120 characters, blank or non-string is dropped", () => {
      expect(metaOf({ unsure: `  ${"a".repeat(200)}  ` }).meta.get("c9")).toEqual({
        unsure: `${"a".repeat(120)}…`,
      });
      expect(metaOf({ unsure: "   " }).meta.has("c9")).toBe(false);
      expect(metaOf({ unsure: 5 }).meta.has("c9")).toBe(false);
    });

    test("unsure loses bidi and zero-width characters and is cut by code points", () => {
      expect(metaOf({ unsure: "a\u202eb​c" }).meta.get("c9")).toEqual({ unsure: "abc" });
      const emojiAtLimit = `${"a".repeat(119)}😀tail`;
      expect(metaOf({ unsure: emojiAtLimit }).meta.get("c9")).toEqual({
        unsure: `${"a".repeat(119)}😀…`,
      });
    });

    test("a call without an id gets one so the meta can be found", () => {
      const { calls, meta } = unwrapRunActionCalls(
        [{ name: "run_action", input: { name: "vehicle_get_vehicle", confidence: 0.5 } }],
        CATALOG,
      );
      const id = calls[0]?.id;
      expect(typeof id).toBe("string");
      expect(meta.get(id ?? "")).toEqual({ confidence: 0.5 });
    });
  });

  test("a missing input object becomes an empty input", () => {
    expect(unwrapRunActionCalls([run({ name: "open_form" })], CATALOG).calls[0]).toMatchObject({
      name: "open_form",
      input: {},
    });
  });

  test("an input sent as a JSON string of an object is parsed", () => {
    expect(
      unwrapRunActionCalls([run({ name: "vehicle_update_vehicle", input: '{"id":"v1"}' })], CATALOG)
        .calls[0],
    ).toEqual({ id: "c1", name: "vehicle_update_vehicle", input: { id: "v1" } });
  });

  test.each([
    ["unparsable JSON string input", { name: "vehicle_get_vehicle", input: "kaputt" }],
    ["JSON string of an array", { name: "vehicle_get_vehicle", input: "[1]" }],
  ])("%s stays a run_action call", (_label, input) => {
    const call = run(input);
    expect(unwrapRunActionCalls([call], CATALOG).calls).toEqual([call]);
  });

  test.each([
    ["unknown name", { name: "delete_universe", input: {} }],
    ["fixed tool name", { name: "navigate", input: {} }],
    ["describe_action", { name: "describe_action", input: {} }],
    ["nested run_action", { name: "run_action", input: {} }],
    ["non-string name", { name: 5, input: {} }],
    ["array input", { name: "vehicle_get_vehicle", input: [] }],
    ["null input", { name: "vehicle_get_vehicle", input: null }],
    ["string input", { name: "vehicle_get_vehicle", input: "x" }],
  ])("%s stays a run_action call", (_label, input) => {
    const call = run(input);
    expect(unwrapRunActionCalls([call], CATALOG).calls).toEqual([call]);
  });
});

describe("describeActionResult", () => {
  test("a listed action returns its description and the catalog schema", () => {
    const tool = CATALOG.tools.find((candidate) => candidate.name === "vehicle_get_vehicle");
    if (tool === undefined) throw new Error("fixture tool missing");
    expect(describeActionResult(CATALOG, { name: tool.name })).toEqual({
      ok: true,
      data: { name: tool.name, description: tool.description, inputSchema: tool.inputSchema },
    });
  });

  test("unknown, fixed and malformed names fail with the same result", () => {
    const failures = [
      describeActionResult(CATALOG, { name: "delete_universe" }),
      describeActionResult(CATALOG, { name: "navigate" }),
      describeActionResult(CATALOG, { name: 7 }),
      describeActionResult(CATALOG, {}),
      describeActionResult(CATALOG, "vehicle_get_vehicle"),
    ];
    const refusal = { ok: false, error: "No action with this name is available." } as const;
    for (const failure of failures) expect(failure).toEqual(refusal);
  });
});

describe("summaryOf", () => {
  test("ends at the first sentence, not at an abbreviation", () => {
    expect(summaryOf("Lets each tenant pick a regime (e.g. the GDPR). Second sentence.")).toBe(
      "Lets each tenant pick a regime (e.g. the GDPR).",
    );
    expect(summaryOf("Implements GDPR Art. 15 and 17. More detail.")).toBe(
      "Implements GDPR Art. 15 and 17.",
    );
  });

  test("ends before a capital letter after a full stop", () => {
    expect(summaryOf("Creates a record. Fails when it exists.")).toBe("Creates a record.");
  });

  test("keeps the whole first line when there is no sentence end", () => {
    expect(summaryOf("Reads one vehicle\nSecond line.")).toBe("Reads one vehicle");
  });

  test("cuts a long sentence at the summary limit with an ellipsis", () => {
    const summary = summaryOf("x".repeat(400));
    expect(summary).toBe(`${"x".repeat(159)}…`);
  });
});
