// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Anthropic provider — unit tests for the pure helpers (buildParams,
// mapResponse, mapStopReason). The factory + streaming require the
// real SDK; their integration is covered by the feature packages'
// tests which run against the live API at higher tiers.
//
// Strategy: feed each helper a hand-built input and assert on the
// shape it produces. The helpers contain all our actual logic
// (cache_control placement, role-splitting, stop-reason mapping) —
// the SDK-bound chat()/chatStream() are thin glue around them.

import { describe, expect, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";
import {
  type ChatRequest,
  type ChatResponse,
  classifyProviderFailure,
  isUsageBearingError,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  AnthropicMissingToolCallError,
  anthropicModelPrefixes,
  assertEmulatedToolCall,
  buildParams,
  createProviderForClient,
  isStrictToolSchemaCompatible,
  mapResponse,
  mapStopReason,
  resolveModelCapabilities,
} from "../anthropic.ts";

const EMPTY_USAGE = {
  input_tokens: 100,
  output_tokens: 200,
  cache_creation_input_tokens: null,
  cache_read_input_tokens: null,
  server_tool_use: null,
  service_tier: null,
} as Anthropic.Usage;

// =============================================================================
// buildParams — system field placement + cache_control
// =============================================================================

describe("buildParams — system field + cache_control", () => {
  test("places cache_control on the LAST system block, none on earlier ones", () => {
    const request: ChatRequest = {
      cacheable: [
        { role: "system", content: "block A" },
        { role: "system", content: "block B" },
        { role: "system", content: "block C (handbook)" },
      ],
      messages: [{ role: "user", content: "edit X" }],
    };

    const params = buildParams(
      { ...request, effort: "xhigh", maxTokens: 16000 },
      "claude-opus-4-7",
    );
    const system = params.system;

    expect(Array.isArray(system)).toBe(true);
    if (!Array.isArray(system)) throw new Error("expected system as array");
    expect(system).toHaveLength(3);
    expect(system[0]).not.toHaveProperty("cache_control");
    expect(system[1]).not.toHaveProperty("cache_control");
    expect(system[2]).toMatchObject({
      type: "text",
      text: "block C (handbook)",
      cache_control: { type: "ephemeral" },
    });
  });

  test("a breakpoint where the previous request ended survives more than 20 new blocks", () => {
    const history: ChatRequest["cacheable"] = [
      { role: "system", content: "rules" },
      { role: "user", content: "question" },
      { role: "assistant", content: "answer" },
    ];
    const appended: ChatRequest["cacheable"] = Array.from({ length: 12 }, (_, i) => [
      {
        role: "assistant" as const,
        content: [{ type: "tool_use" as const, id: `t${i}`, name: "search", input: {} }],
      },
      {
        role: "user" as const,
        content: [{ type: "tool_result" as const, toolUseId: `t${i}`, content: "{}" }],
      },
    ]).flat();
    const params = buildParams(
      {
        cacheable: [...history, ...appended],
        messages: [],
        previousRequestEnd: history.length - 1,
      },
      "claude-opus-4-7",
    );

    const marked = params.messages.flatMap((message, index) =>
      Array.isArray(message.content) &&
      message.content.some((block) => "cache_control" in block && block.cache_control)
        ? [index]
        : [],
    );
    expect(marked).toEqual([1, params.messages.length - 1]);
  });

  test("omits the system field entirely when no system messages are supplied", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "hi" }],
    };

    const params = buildParams({ ...request, effort: "high", maxTokens: 16000 }, "claude-opus-4-7");
    expect(params.system).toBeUndefined();
  });
});

// =============================================================================
// buildParams — message ordering: cacheable turns prepended, dynamic appended
// =============================================================================

describe("buildParams — message ordering", () => {
  test("cacheable user/assistant turns come BEFORE dynamic messages", () => {
    const request: ChatRequest = {
      cacheable: [
        { role: "user", content: "earlier example 1" },
        { role: "assistant", content: "earlier reply 1" },
      ],
      messages: [{ role: "user", content: "real prompt" }],
    };

    const params = buildParams(
      { ...request, effort: "xhigh", maxTokens: 16000 },
      "claude-opus-4-7",
    );
    expect(params.messages).toHaveLength(3);
    expect(params.messages[0]?.role).toBe("user");
    expect(params.messages[1]?.role).toBe("assistant");
    expect(params.messages[2]?.role).toBe("user");
    // Last cacheable turn (the assistant reply) carries cache_control;
    // dynamic message does not.
    expect(extractCacheControl(params.messages[1])).toEqual({
      type: "ephemeral",
    });
    expect(extractCacheControl(params.messages[2])).toBeUndefined();
  });

  test("first cacheable turn does NOT get cache_control — only the last", () => {
    const request: ChatRequest = {
      cacheable: [
        { role: "user", content: "first" },
        { role: "user", content: "second" },
      ],
      messages: [],
    };
    const params = buildParams(
      { ...request, effort: "xhigh", maxTokens: 16000 },
      "claude-opus-4-7",
    );
    expect(extractCacheControl(params.messages[0])).toBeUndefined();
    expect(extractCacheControl(params.messages[1])).toEqual({
      type: "ephemeral",
    });
  });

  test("dynamic messages never get cache_control", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        { role: "user", content: "a" },
        { role: "assistant", content: "b" },
        { role: "user", content: "c" },
      ],
    };
    const params = buildParams(
      { ...request, effort: "xhigh", maxTokens: 16000 },
      "claude-opus-4-7",
    );
    for (const msg of params.messages) {
      expect(extractCacheControl(msg)).toBeUndefined();
    }
  });
});

// =============================================================================
// buildParams — model + adaptive thinking + effort + max_tokens
// =============================================================================

describe("buildParams — model config", () => {
  test("pins adaptive thinking + effort + model + max_tokens", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "hi" }],
    };
    const params = buildParams(
      { ...request, effort: "xhigh", maxTokens: 16000 },
      "claude-opus-4-7",
    );
    expect(params.model).toBe("claude-opus-4-7");
    expect(params.thinking).toEqual({ type: "adaptive" });
    expect(params.output_config).toEqual({ effort: "xhigh" });
    expect(params.max_tokens).toBe(16000);
  });

  test("never emits temperature / top_p / top_k (would 400 on opus-4-7)", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "hi" }],
    };
    const params = buildParams(
      { ...request, effort: "high", maxTokens: 16000 },
      "claude-opus-4-7",
    ) as unknown as Record<string, unknown>;
    expect(params["temperature"]).toBeUndefined();
    expect(params["top_p"]).toBeUndefined();
    expect(params["top_k"]).toBeUndefined();
  });

  test("request.maxTokens is sent as max_tokens; without one the transport fallback applies", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "hi" }],
    };
    expect(buildParams({ ...request, maxTokens: 64000 }, "claude-opus-4-7").max_tokens).toBe(64000);
    expect(buildParams(request, "claude-opus-4-7").max_tokens).toBe(16000);
  });

  test("no request.effort → adaptive thinking without output_config", () => {
    const request: ChatRequest = { cacheable: [], messages: [{ role: "user", content: "hi" }] };
    const params = buildParams(request, "claude-opus-4-7");
    expect(params.thinking).toEqual({ type: "adaptive" });
    expect(params.output_config).toBeUndefined();
  });
});

// =============================================================================
// buildParams — tool definitions
// =============================================================================

describe("buildParams — tools", () => {
  test("maps ToolDefinition to Anthropic Tool with name/description/input_schema", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "hi" }],
      tools: [
        {
          name: "create_ticket",
          description: "Create tickets from the given document.",
          inputSchema: {
            type: "object",
            properties: {
              tickets: { type: "array" },
            },
            required: ["tickets"],
          },
        },
      ],
    };

    const params = buildParams(
      { ...request, effort: "xhigh", maxTokens: 16000 },
      "claude-opus-4-7",
    );
    expect(params.tools).toHaveLength(1);
    expect(params.tools?.[0]).toMatchObject({
      name: "create_ticket",
      description: "Create tickets from the given document.",
      input_schema: {
        type: "object",
        properties: { tickets: { type: "array" } },
      },
    });
  });

  test("omits tools field when no tools are supplied", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "hi" }],
    };
    const params = buildParams(
      { ...request, effort: "xhigh", maxTokens: 16000 },
      "claude-opus-4-7",
    );
    expect(params.tools).toBeUndefined();
  });
});

// =============================================================================
// buildParams — defensive
// =============================================================================

describe("buildParams — defensive", () => {
  test("rejects role:'system' message inside `messages` (not cacheable.system)", () => {
    const request: ChatRequest = {
      cacheable: [],
      // role:"system" only allowed in cacheable; throwing here surfaces
      // mis-uses early instead of silently flipping role to user.
      messages: [{ role: "system" as never, content: "should fail" }],
    };
    expect(() =>
      buildParams({ ...request, effort: "high", maxTokens: 16000 }, "claude-opus-4-7"),
    ).toThrow(/system messages belong in cacheable/i);
  });
});

// =============================================================================
// mapResponse — text + tool calls + usage + stop reason
// =============================================================================

describe("mapResponse", () => {
  test("concatenates text blocks in order", () => {
    const response = mapResponse({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-4-7",
      content: [
        { type: "text", text: "part one ", citations: null },
        { type: "text", text: "part two", citations: null },
      ],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: EMPTY_USAGE,
    } as Anthropic.Message);
    expect(response.text).toBe("part one part two");
    expect(response.toolCalls).toEqual([]);
  });

  test("extracts tool_use blocks into toolCalls with parsed input", () => {
    const response = mapResponse({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-4-7",
      content: [
        { type: "text", text: "I'll create that ticket for you.", citations: null },
        {
          type: "tool_use",
          id: "toolu_1",
          name: "create_ticket",
          input: {
            tickets: [{ title: "Broken printer", queue: "support" }],
          },
        },
      ],
      stop_reason: "tool_use",
      stop_sequence: null,
      usage: EMPTY_USAGE,
    } as Anthropic.Message);
    expect(response.text).toBe("I'll create that ticket for you.");
    expect(response.toolCalls).toHaveLength(1);
    expect(response.toolCalls[0]).toEqual({
      id: "toolu_1",
      name: "create_ticket",
      input: { tickets: [{ title: "Broken printer", queue: "support" }] },
    });
  });

  test("propagates usage tokens", () => {
    const response = mapResponse({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-4-7",
      content: [{ type: "text", text: "x", citations: null }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { ...EMPTY_USAGE, input_tokens: 1234, output_tokens: 567 },
    } as Anthropic.Message);
    expect(response.usage).toEqual({ inputTokens: 1234, outputTokens: 567 });
  });

  test("passes through respondedModel + providerCallId; leaves provider-unreported fields undefined", () => {
    const response = mapResponse({
      id: "msg_01XyZ",
      type: "message",
      role: "assistant",
      // Caller may have requested the alias "claude-opus-4-7"; the dated
      // model id Anthropic actually responded with must pass through as-is.
      model: "claude-opus-4-7-20260615",
      content: [{ type: "text", text: "x", citations: null }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: EMPTY_USAGE,
    } as Anthropic.Message);
    expect(response.respondedModel).toBe("claude-opus-4-7-20260615");
    expect(response.providerCallId).toBe("msg_01XyZ");
    // Anthropic never reports these — no upstream-routing or cost API.
    expect(response.respondedProvider).toBeUndefined();
    expect(response.reportedCostUsd).toBeUndefined();
    expect(response.usage.reasoningTokens).toBeUndefined();
  });

  // Mirrored in ai-provider-openai-compat/src/__tests__/openai-compat.test.ts
  // with the same numbers (1000 prompt tokens, 800 served from cache, 150
  // output tokens). Same logical usage must normalize to the identical
  // TokenUsage shape regardless of which provider reported it.
  test("normalizes cache-read usage to the same TokenUsage shape the openai-compat provider produces", () => {
    const response = mapResponse({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-4-7",
      content: [{ type: "text", text: "x", citations: null }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: {
        ...EMPTY_USAGE,
        input_tokens: 200,
        output_tokens: 150,
        cache_read_input_tokens: 800,
      },
    } as Anthropic.Message);
    expect(response.usage).toEqual({
      inputTokens: 200,
      outputTokens: 150,
      cacheReadInputTokens: 800,
    });
  });
});

// =============================================================================
// mapStopReason — enum mapping
// =============================================================================

describe("mapStopReason", () => {
  test.each([
    ["end_turn", "end_turn"],
    ["stop_sequence", "end_turn"],
    ["max_tokens", "max_tokens"],
    ["tool_use", "tool_use"],
    ["pause_turn", "tool_use"],
    ["refusal", "refusal"],
  ] as const)("maps %s → %s", (input, expected) => {
    expect(mapStopReason(input)).toBe(expected);
  });

  test("refusal is its own outcome — distinct from error so callers can stop instead of retry", () => {
    // Regression-guard: previously mapped to "error", which made
    // refusal indistinguishable from network/parse errors. A retry
    // loop would re-trigger the same refusal endlessly. The dedicated
    // outcome lets callers stop + surface to the user.
    expect(mapStopReason("refusal")).toBe("refusal");
    expect(mapStopReason("refusal")).not.toBe("error");
  });

  test("maps null (in-flight / unknown) to error", () => {
    expect(mapStopReason(null)).toBe("error");
  });
});

// =============================================================================
// Helpers
// =============================================================================

function extractCacheControl(
  message: Anthropic.MessageParam | undefined,
): { type: string } | undefined {
  if (!message || typeof message.content === "string") return undefined;
  const lastBlock = message.content[message.content.length - 1];
  if (!lastBlock || typeof lastBlock !== "object") return undefined;
  const cc = (lastBlock as { cache_control?: { type: string } }).cache_control;
  return cc;
}

// =============================================================================
// ContentBlock[]-content mapping (Multi-Turn tool_use/tool_result)
// =============================================================================
//
// These tests pin the Anthropic mapping when ChatMessage.content is a
// ContentBlock[] (instead of a string), as used by multi-turn tool loops.

describe("buildParams — ContentBlock[]-content (multi-turn tool roundtrip)", () => {
  test("assistant turn with a tool_use block maps to Anthropic tool_use", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        { role: "user", content: "create a ticket for X" },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_abc",
              name: "update_ticket",
              input: { title: "", priority: "x" },
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              toolUseId: "toolu_abc",
              content: "Validation failed: title is required",
              isError: true,
            },
          ],
        },
      ],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");

    expect(params.messages).toHaveLength(3);
    const assistantTurn = params.messages[1];
    expect(assistantTurn?.role).toBe("assistant");
    if (!assistantTurn || typeof assistantTurn.content === "string") {
      throw new Error("expected blocks");
    }
    expect(assistantTurn.content).toHaveLength(1);
    const toolUseBlock = assistantTurn.content[0] as {
      type: string;
      id: string;
      name: string;
      input: Record<string, unknown>;
    };
    expect(toolUseBlock.type).toBe("tool_use");
    expect(toolUseBlock.id).toBe("toolu_abc");
    expect(toolUseBlock.name).toBe("update_ticket");
    expect(toolUseBlock.input).toEqual({ title: "", priority: "x" });
  });

  test("user turn with a tool_result block maps to Anthropic tool_result", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              toolUseId: "toolu_abc",
              content: "Fix error on line 3",
              isError: true,
            },
          ],
        },
      ],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");

    const userTurn = params.messages[0];
    if (!userTurn || typeof userTurn.content === "string") {
      throw new Error("expected blocks");
    }
    const toolResultBlock = userTurn.content[0] as {
      type: string;
      tool_use_id: string;
      content: string;
      is_error?: boolean;
    };
    expect(toolResultBlock.type).toBe("tool_result");
    expect(toolResultBlock.tool_use_id).toBe("toolu_abc");
    expect(toolResultBlock.content).toBe("Fix error on line 3");
    expect(toolResultBlock.is_error).toBe(true);
  });

  test("tool_result without isError spreads no is_error field", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              toolUseId: "toolu_abc",
              content: "Validation passed",
            },
          ],
        },
      ],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");

    const userTurn = params.messages[0];
    if (!userTurn || typeof userTurn.content === "string") {
      throw new Error("expected blocks");
    }
    const toolResultBlock = userTurn.content[0] as {
      type: string;
      tool_use_id: string;
      content: string;
      is_error?: boolean;
    };
    expect(toolResultBlock.type).toBe("tool_result");
    // is_error must NOT be set as a field (Anthropic accepts undefined, but an
    // explicit false is noise; it is only spread when truthy)
    expect("is_error" in toolResultBlock).toBe(false);
  });

  test("text block and tool_use in the same turn are both mapped", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        { role: "user", content: "create a ticket for X" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "I'll use the update_ticket tool." },
            {
              type: "tool_use",
              id: "toolu_x",
              name: "update_ticket",
              input: {},
            },
          ],
        },
      ],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");

    const assistantTurn = params.messages[1];
    if (!assistantTurn || typeof assistantTurn.content === "string") {
      throw new Error("expected blocks");
    }
    expect(assistantTurn.content).toHaveLength(2);
    const textBlock = assistantTurn.content[0] as { type: string; text: string };
    const toolBlock = assistantTurn.content[1] as { type: string; id: string };
    expect(textBlock.type).toBe("text");
    expect(textBlock.text).toBe("I'll use the update_ticket tool.");
    expect(toolBlock.type).toBe("tool_use");
    expect(toolBlock.id).toBe("toolu_x");
  });

  test("system message with ContentBlock[] content throws (system must be a string)", () => {
    const request: ChatRequest = {
      cacheable: [
        {
          role: "system",
          content: [{ type: "text", text: "system prompt as block" }],
        },
      ],
      messages: [{ role: "user", content: "hi" }],
    };
    expect(() =>
      buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7"),
    ).toThrow(/system message content must be a string/);
  });

  test("ContentBlock[] content in cacheable turns puts cache_control on the last block only", () => {
    // Neither cacheable turn is a system turn, both carry ContentBlock[]. They are
    // mapped as normal turns — cache_control only on the last cacheable one.
    const request: ChatRequest = {
      cacheable: [
        {
          role: "user",
          content: [{ type: "text", text: "first cached block-turn" }],
        },
        {
          role: "assistant",
          content: [{ type: "text", text: "last cached block-turn" }],
        },
      ],
      messages: [],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");

    // Non-last cacheable turn → no cache_control on its block.
    expect(extractCacheControl(params.messages[0])).toBeUndefined();
    // Last cacheable turn → cache_control set on its block.
    expect(extractCacheControl(params.messages[1])).toEqual({ type: "ephemeral" });
  });
});

// =============================================================================
// buildParams — document ContentBlock (PDF input)
// =============================================================================

describe("buildParams — document ContentBlock (PDF)", () => {
  test("maps a document block to Anthropic's base64 document source", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Summarize this statement:" },
            { type: "document", data: "JVBERi0xLj...", mimeType: "application/pdf" },
          ],
        },
      ],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");

    const userTurn = params.messages[0];
    if (!userTurn || typeof userTurn.content === "string") {
      throw new Error("expected blocks");
    }
    expect(userTurn.content).toHaveLength(2);
    const docBlock = userTurn.content[1] as {
      type: string;
      source: { type: string; media_type: string; data: string };
    };
    expect(docBlock.type).toBe("document");
    expect(docBlock.source).toEqual({
      type: "base64",
      media_type: "application/pdf",
      data: "JVBERi0xLj...",
    });
  });

  test("document block as the last block of the last cacheable turn gets cache_control", () => {
    const request: ChatRequest = {
      cacheable: [
        {
          role: "user",
          content: [{ type: "document", data: "abc", mimeType: "application/pdf" }],
        },
      ],
      messages: [],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");
    expect(extractCacheControl(params.messages[0])).toEqual({ type: "ephemeral" });
  });
});

// =============================================================================
// buildParams — image ContentBlock
// =============================================================================

describe("buildParams — image ContentBlock", () => {
  test("maps an image block to Anthropic's base64 image source", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "What's in this photo?" },
            { type: "image", data: "iVBORw0KGgo...", mimeType: "image/png" },
          ],
        },
      ],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");

    const userTurn = params.messages[0];
    if (!userTurn || typeof userTurn.content === "string") {
      throw new Error("expected blocks");
    }
    expect(userTurn.content).toHaveLength(2);
    const imgBlock = userTurn.content[1] as {
      type: string;
      source: { type: string; media_type: string; data: string };
    };
    expect(imgBlock.type).toBe("image");
    expect(imgBlock.source).toEqual({
      type: "base64",
      media_type: "image/png",
      data: "iVBORw0KGgo...",
    });
  });

  test("image block as the last block of the last cacheable turn gets cache_control", () => {
    const request: ChatRequest = {
      cacheable: [
        {
          role: "user",
          content: [{ type: "image", data: "abc", mimeType: "image/jpeg" }],
        },
      ],
      messages: [],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");
    expect(extractCacheControl(params.messages[0])).toEqual({ type: "ephemeral" });
  });

  test("history with image in cacheable and empty messages: two breakpoints, last on the newest turn", () => {
    const request: ChatRequest = {
      cacheable: [
        { role: "system", content: "sys" },
        {
          role: "user",
          content: [
            { type: "text", text: "look" },
            { type: "image", data: "abc", mimeType: "image/jpeg" },
          ],
        },
        { role: "assistant", content: [{ type: "text", text: "calling" }] },
        {
          role: "user",
          content: [{ type: "tool_result", toolUseId: "t1", content: "{}" }],
        },
      ],
      messages: [],
    };
    const params = buildParams({ ...request, effort: "xhigh", maxTokens: 4096 }, "claude-opus-4-7");

    expect(params.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(extractCacheControl(params.messages[0])).toBeUndefined();
    expect(extractCacheControl(params.messages[1])).toBeUndefined();
    expect(extractCacheControl(params.messages[2])).toEqual({ type: "ephemeral" });
    const system = params.system as Anthropic.TextBlockParam[];
    expect(system.at(-1)?.cache_control).toEqual({ type: "ephemeral" });
    const breakpoints = JSON.stringify(params).match(/"cache_control"/g) ?? [];
    expect(breakpoints).toHaveLength(2);
  });
});

describe("mapResponse — tool_use with id", () => {
  test("ToolCall.id is copied from the Anthropic tool_use block", () => {
    const response = mapResponse({
      id: "msg_x",
      type: "message",
      role: "assistant",
      model: "claude-opus-4-7",
      content: [
        {
          type: "tool_use",
          id: "toolu_specific_id",
          name: "update_ticket",
          input: { title: "..." },
        },
      ],
      stop_reason: "tool_use",
      stop_sequence: null,
      usage: EMPTY_USAGE,
    } as Anthropic.Message);

    expect(response.toolCalls).toHaveLength(1);
    expect(response.toolCalls[0]?.id).toBe("toolu_specific_id");
  });
});

// =============================================================================
// buildParams — tool_choice mapping (toolChoice → tool_choice)
// =============================================================================
//
// Regression guard: callers set `request.toolChoice` whenever they need
// a tool call. If the provider doesn't map it to
// Anthropic's `tool_choice` field, weaker models (Sonnet 4.6, Haiku
// 4.5) decide they can answer in text instead. These tests
// pin that the mapping is wired.

describe("buildParams — tool_choice mapping", () => {
  const oneTool = [{ name: "x", description: "x", inputSchema: { type: "object" } }];
  const namedTools = [
    { name: "update_ticket", description: "x", inputSchema: { type: "object" } },
    { name: "ask_user", description: "x", inputSchema: { type: "object" } },
  ];
  const paramsFor = (choice: Pick<ChatRequest, "tools" | "toolChoice">) =>
    buildParams(
      {
        cacheable: [],
        messages: [{ role: "user", content: "x" }],
        ...choice,
        effort: "high",
        maxTokens: 4000,
      },
      "claude-opus-4-7",
    );

  test.each([
    { toolChoice: { type: "any" }, tools: oneTool },
    { toolChoice: { type: "auto" }, tools: oneTool },
    { toolChoice: { type: "tool", name: "update_ticket" }, tools: namedTools },
  ] as const)("toolChoice $toolChoice is passed through as tool_choice", (choice) => {
    expect(paramsFor(choice).tool_choice).toEqual(choice.toolChoice);
  });

  test.each([
    { name: "without toolChoice (Anthropic default: auto)", choice: { tools: oneTool } },
    {
      name: "toolChoice with empty tools is dropped (avoids an Anthropic 400)",
      choice: { tools: [], toolChoice: { type: "any" } },
    },
    { name: "toolChoice without tools is dropped", choice: { toolChoice: { type: "any" } } },
  ] as const)("$name: tool_choice is undefined", ({ choice }) => {
    expect(paramsFor(choice).tool_choice).toBeUndefined();
  });
});

// =============================================================================
// buildParams — model capabilities: adaptive thinking + forced tool_choice
// (native vs. emulated)
// =============================================================================
//
// Capabilities vary per model family — see `resolveModelCapabilities`.

describe("buildParams — adaptive thinking per model family", () => {
  test("opus-4-7 + toolChoice:{any} → adaptive thinking KEPT alongside forced tool_choice", () => {
    const req: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "x", description: "x", inputSchema: { type: "object" } }],
      toolChoice: { type: "any" },
    };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-opus-4-7");
    expect(params.thinking).toEqual({ type: "adaptive" });
    expect(params.output_config).toEqual({ effort: "high" });
    expect(params.tool_choice).toEqual({ type: "any" });
  });

  test("sonnet-4-6 + toolChoice:{tool,name} → adaptive thinking KEPT (native forced tool_choice)", () => {
    const req: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "x", description: "x", inputSchema: { type: "object" } }],
      toolChoice: { type: "tool", name: "x" },
    };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-sonnet-4-6");
    expect(params.thinking).toEqual({ type: "adaptive" });
    expect(params.output_config).toEqual({ effort: "high" });
    expect(params.tool_choice).toEqual({ type: "tool", name: "x" });
  });

  test("haiku-4-5 + toolChoice:{any} → no thinking/output_config, tool_choice passed through natively", () => {
    const req: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "x", description: "x", inputSchema: { type: "object" } }],
      toolChoice: { type: "any" },
    };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-haiku-4-5");
    expect(params.thinking).toBeUndefined();
    expect(params.output_config).toBeUndefined();
    expect(params.tool_choice).toEqual({ type: "any" });
    expect(params.tools?.[0]).not.toHaveProperty("strict");
  });

  test("claude-opus-4-5 (unknown to the table) → no adaptive thinking (conservative default)", () => {
    const req: ChatRequest = { cacheable: [], messages: [{ role: "user", content: "x" }] };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-opus-4-5");
    expect(params.thinking).toBeUndefined();
    expect(params.output_config).toBeUndefined();
  });
});

describe("buildParams — emulated forced tool_choice (opus-5-5, fable-5-1, mythos-5-1)", () => {
  const compatibleSchema = {
    type: "object",
    properties: { tickets: { type: "array", items: { type: "string" } } },
    required: ["tickets"],
    additionalProperties: false,
  };

  test("opus-5-5 + toolChoice:{tool,name} → tool_choice auto, only the named tool sent, strict true, steering block appended", () => {
    const req: ChatRequest = {
      cacheable: [{ role: "system", content: "handbook" }],
      messages: [{ role: "user", content: "x" }],
      tools: [
        { name: "update_ticket", description: "apply", inputSchema: compatibleSchema },
        { name: "ask_user", description: "ask", inputSchema: compatibleSchema },
      ],
      toolChoice: { type: "tool", name: "update_ticket" },
    };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-opus-5-5");

    expect(params.tool_choice).toEqual({ type: "auto" });
    expect(params.tools).toHaveLength(1);
    expect(params.tools?.[0]?.name).toBe("update_ticket");
    expect(params.tools?.[0]?.strict).toBe(true);

    const system = params.system;
    if (!Array.isArray(system)) throw new Error("expected system as array");
    expect(system).toHaveLength(2);
    expect(system[0]).toMatchObject({ text: "handbook", cache_control: { type: "ephemeral" } });
    expect(system[1]).not.toHaveProperty("cache_control");
    expect(system[1]?.text).toMatch(/update_ticket/);
  });

  test("fable-5-1 + toolChoice:{any} → tool_choice auto, all tools sent, no system supplied → system is just the steering block", () => {
    const req: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "x" }],
      tools: [
        { name: "a", description: "a", inputSchema: compatibleSchema },
        { name: "b", description: "b", inputSchema: compatibleSchema },
      ],
      toolChoice: { type: "any" },
    };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-fable-5-1");

    expect(params.tool_choice).toEqual({ type: "auto" });
    expect(params.tools).toHaveLength(2);
    const system = params.system;
    if (!Array.isArray(system)) throw new Error("expected system as array");
    expect(system).toHaveLength(1);
    expect(system[0]?.text).toMatch(/one of the provided tools/);
  });

  test("opus-5-5 + toolChoice:{auto} → no emulation: tool_choice auto passed through, no strict, no steering block", () => {
    const req: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "a", description: "a", inputSchema: compatibleSchema }],
      toolChoice: { type: "auto" },
    };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-opus-5-5");
    expect(params.tool_choice).toEqual({ type: "auto" });
    expect(params.tools?.[0]).not.toHaveProperty("strict");
    expect(params.system).toBeUndefined();
  });

  test("opus-5-5 forced with a strict-incompatible schema (minLength) → tool sent without strict", () => {
    const req: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "x" }],
      tools: [
        {
          name: "a",
          description: "a",
          inputSchema: {
            type: "object",
            properties: { name: { type: "string", minLength: 1 } },
            additionalProperties: false,
          },
        },
      ],
      toolChoice: { type: "any" },
    };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-opus-5-5");
    expect(params.tools?.[0]).not.toHaveProperty("strict");
  });

  test("tool_choice targets a tool name not in tools → throws before any API call", () => {
    const req: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "a", description: "a", inputSchema: compatibleSchema }],
      toolChoice: { type: "tool", name: "missing" },
    };
    expect(() =>
      buildParams({ ...req, effort: "high", maxTokens: 4000 }, "claude-opus-5-5"),
    ).toThrow(/missing/);
  });

  test.each([
    "claude-opus-5-5",
    "claude-fable-5-1",
    "claude-mythos-5-1",
    "claude-opus-5-6",
    "claude-sonnet-5-6",
    "claude-fable-5-2",
    "claude-mythos-5-2",
  ] as const)("%s never sends thinking.type: 'disabled'", (model) => {
    const req: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "a", description: "a", inputSchema: compatibleSchema }],
      toolChoice: { type: "any" },
    };
    const params = buildParams({ ...req, effort: "high", maxTokens: 4000 }, model);
    expect(params.thinking).not.toEqual({ type: "disabled" });
    expect(params.thinking).toEqual({ type: "adaptive" });
  });
});

// =============================================================================
// resolveModelCapabilities — longest-prefix-match with boundary
// =============================================================================

describe("resolveModelCapabilities", () => {
  test("claude-opus-5-5 resolves to the opus-5-5 row (not opus-5)", () => {
    expect(resolveModelCapabilities("claude-opus-5-5")).toMatchObject({
      forcedToolChoice: false,
      efforts: ["low", "medium", "high", "xhigh", "max"],
      streaming: true,
      toolUse: true,
    });
  });

  test.each(["claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2", "claude-mythos-5-2"])(
    "%s has its own row: forced tool choice is emulated, 1M context, 128K output",
    (model) => {
      expect(resolveModelCapabilities(model)).toMatchObject({
        forcedToolChoice: false,
        efforts: ["low", "medium", "high", "xhigh", "max"],
        contextWindowTokens: 1_000_000,
        maxOutputTokens: 128_000,
      });
    },
  );

  test("claude-haiku-5-5 accepts forced tool choice and every effort level", () => {
    expect(resolveModelCapabilities("claude-haiku-5-5")).toMatchObject({
      forcedToolChoice: true,
      efforts: ["low", "medium", "high", "xhigh", "max"],
      contextWindowTokens: 1_000_000,
      maxOutputTokens: 128_000,
    });
  });

  test("claude-fable-5-1 resolves to the fable-5-1 row (not fable-5)", () => {
    expect(resolveModelCapabilities("claude-fable-5-1")?.forcedToolChoice).toBe(false);
  });

  test("claude-sonnet-5-5 resolves to the sonnet-5-5 row (not sonnet-5) with emulated tool choice", () => {
    expect(resolveModelCapabilities("claude-sonnet-5-5")).toMatchObject({
      forcedToolChoice: false,
      efforts: ["low", "medium", "high", "xhigh", "max"],
    });
    expect(resolveModelCapabilities("claude-sonnet-5")?.forcedToolChoice).toBe(true);
  });

  test("output limits follow the model table: 128K standard, 64K for Haiku 4.5", () => {
    expect(resolveModelCapabilities("claude-opus-5")?.maxOutputTokens).toBe(128_000);
    expect(resolveModelCapabilities("claude-opus-4-6")?.maxOutputTokens).toBe(128_000);
    expect(resolveModelCapabilities("claude-haiku-4-5")?.maxOutputTokens).toBe(64_000);
  });

  test("claude-haiku-4-5-20251001 (dated variant) resolves to the haiku-4-5 row", () => {
    expect(resolveModelCapabilities("claude-haiku-4-5-20251001")).toMatchObject({
      forcedToolChoice: true,
      efforts: [],
    });
  });

  test.each([
    "claude-opus-4-5",
    "claude-opus-4-1",
    // A new point release inherits nothing from the rows next to it.
    "claude-opus-5-9",
    "claude-does-not-exist-9-9",
  ] as const)("%s (not in the table) is unknown, so ai-foundation rejects it", (model) => {
    expect(resolveModelCapabilities(model)).toBeUndefined();
  });

  test("opus-4-6 and sonnet-4-6 exclude xhigh from allowed efforts", () => {
    expect(resolveModelCapabilities("claude-opus-4-6")?.efforts).not.toContain("xhigh");
    expect(resolveModelCapabilities("claude-sonnet-4-6")?.efforts).not.toContain("xhigh");
  });

  test("context windows follow the model table and stay unknown without a row", () => {
    expect(resolveModelCapabilities("claude-sonnet-4-6")?.contextWindowTokens).toBe(1_000_000);
    expect(resolveModelCapabilities("claude-opus-5-5")?.contextWindowTokens).toBe(1_000_000);
    expect(resolveModelCapabilities("claude-haiku-4-5")?.contextWindowTokens).toBe(200_000);
    expect(resolveModelCapabilities("claude-sonnet-4-6-20260101")?.contextWindowTokens).toBe(
      1_000_000,
    );
    expect(resolveModelCapabilities("claude-mythos-5")?.contextWindowTokens).toBeUndefined();

    const client = {} as unknown as Anthropic;
    expect(
      createProviderForClient(client, "claude-haiku-4-5").capabilities.contextWindowTokens,
    ).toBe(200_000);
    expect(
      createProviderForClient(client, "claude-unknown-9").capabilities.contextWindowTokens,
    ).toBeUndefined();
  });

  test("every listed model streams and keeps maxNonStreaming below maxOutputTokens", () => {
    for (const prefix of anthropicModelPrefixes()) {
      const capabilities = resolveModelCapabilities(prefix);
      expect(capabilities?.streaming).toBe(true);
      expect(capabilities?.maxNonStreamingOutputTokens).toBeLessThanOrEqual(
        capabilities?.maxOutputTokens ?? 0,
      );
    }
  });
});

// =============================================================================
// isStrictToolSchemaCompatible
// =============================================================================

describe("isStrictToolSchemaCompatible", () => {
  test("nested schema with additionalProperties:false everywhere, items, enum → compatible", () => {
    expect(
      isStrictToolSchemaCompatible({
        type: "object",
        properties: {
          kind: { type: "string", enum: ["a", "b"] },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: { name: { type: "string" } },
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      }),
    ).toBe(true);
  });

  test("bare {type:'object'} without additionalProperties:false → incompatible", () => {
    expect(isStrictToolSchemaCompatible({ type: "object" })).toBe(false);
  });

  test("nested object missing additionalProperties:false → incompatible", () => {
    expect(
      isStrictToolSchemaCompatible({
        type: "object",
        properties: {
          inner: { type: "object", properties: { x: { type: "string" } } },
        },
        additionalProperties: false,
      }),
    ).toBe(false);
  });

  test.each(["minLength", "maximum", "minItems"] as const)(
    "%s keyword anywhere in the schema → incompatible",
    (keyword) => {
      expect(
        isStrictToolSchemaCompatible({
          type: "object",
          properties: { x: { type: "string", [keyword]: 1 } },
          additionalProperties: false,
        }),
      ).toBe(false);
    },
  );

  test("oneOf → incompatible (not on the allowlist)", () => {
    expect(
      isStrictToolSchemaCompatible({
        type: "object",
        properties: { x: { oneOf: [{ type: "string" }, { type: "number" }] } },
        additionalProperties: false,
      }),
    ).toBe(false);
  });

  test.each(["default", "not"] as const)(
    "unknown keyword %s anywhere in the schema → incompatible",
    (keyword) => {
      expect(
        isStrictToolSchemaCompatible({
          type: "object",
          properties: { x: { type: "string", [keyword]: "x" } },
          additionalProperties: false,
        }),
      ).toBe(false);
    },
  );

  test("$defs → incompatible (not on the allowlist)", () => {
    expect(
      isStrictToolSchemaCompatible({
        type: "object",
        properties: { x: { type: "string" } },
        additionalProperties: false,
        $defs: { shared: { type: "string" } },
      }),
    ).toBe(false);
  });

  test("format: 'date' (allowlisted) → compatible", () => {
    expect(
      isStrictToolSchemaCompatible({
        type: "object",
        properties: { x: { type: "string", format: "date" } },
        additionalProperties: false,
      }),
    ).toBe(true);
  });

  test("format: 'regex-foo' (not allowlisted) → incompatible", () => {
    expect(
      isStrictToolSchemaCompatible({
        type: "object",
        properties: { x: { type: "string", format: "regex-foo" } },
        additionalProperties: false,
      }),
    ).toBe(false);
  });

  test("pattern (allowlisted) → compatible", () => {
    expect(
      isStrictToolSchemaCompatible({
        type: "object",
        properties: { x: { type: "string", pattern: "^[a-z]+$" } },
        additionalProperties: false,
      }),
    ).toBe(true);
  });

  test("items: true (boolean JSON-Schema, means 'any') → incompatible", () => {
    expect(
      isStrictToolSchemaCompatible({
        type: "object",
        properties: { xs: { type: "array", items: true } },
        additionalProperties: false,
      }),
    ).toBe(false);
  });
});

// =============================================================================
// assertEmulatedToolCall / AnthropicMissingToolCallError
// =============================================================================

describe("assertEmulatedToolCall", () => {
  // Emulation depends on the model, not the request shape — this same
  // request is "emulated" against opus-5-5 and "natively forced" against
  // opus-4-7 in the tests below.
  const request: ChatRequest = {
    cacheable: [],
    messages: [{ role: "user", content: "x" }],
    tools: [{ name: "a", description: "a", inputSchema: { type: "object" } }],
    toolChoice: { type: "any" },
  };

  function response(overrides: Partial<ChatResponse>): ChatResponse {
    return {
      text: "",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
      ...overrides,
    };
  }

  test("the thrown error carries the turn's usage so metering can still book it", () => {
    const usage = { inputTokens: 90, outputTokens: 12, cacheReadInputTokens: 4 };
    let caught: unknown;
    try {
      assertEmulatedToolCall(response({ usage }), request, "claude-opus-5-5");
    } catch (err) {
      caught = err;
    }
    if (!(caught instanceof AnthropicMissingToolCallError)) {
      throw new Error("expected AnthropicMissingToolCallError");
    }
    expect(caught.usage).toEqual(usage);
    expect(isUsageBearingError(caught)).toBe(true);
  });

  test("emulated + no toolCalls + end_turn → throws AnthropicMissingToolCallError with model/toolChoice/stopReason", () => {
    let caught: unknown;
    try {
      assertEmulatedToolCall(response({}), request, "claude-opus-5-5");
    } catch (err) {
      caught = err;
    }
    if (!(caught instanceof AnthropicMissingToolCallError)) {
      throw new Error("expected AnthropicMissingToolCallError");
    }
    expect(caught.model).toBe("claude-opus-5-5");
    expect(caught.toolChoice).toEqual({ type: "any" });
    expect(caught.stopReason).toBe("end_turn");
  });

  test("emulated + max_tokens stop → does not throw", () => {
    expect(() =>
      assertEmulatedToolCall(response({ stopReason: "max_tokens" }), request, "claude-opus-5-5"),
    ).not.toThrow();
  });

  test("emulated + refusal stop → does not throw", () => {
    expect(() =>
      assertEmulatedToolCall(response({ stopReason: "refusal" }), request, "claude-opus-5-5"),
    ).not.toThrow();
  });

  test("emulated + toolCall present → does not throw", () => {
    expect(() =>
      assertEmulatedToolCall(
        response({ toolCalls: [{ name: "a", input: {} }], stopReason: "tool_use" }),
        request,
        "claude-opus-5-5",
      ),
    ).not.toThrow();
  });

  test("not emulated (opus-4-7 forces natively) + no toolCalls + end_turn → does not throw", () => {
    expect(() => assertEmulatedToolCall(response({}), request, "claude-opus-4-7")).not.toThrow();
  });
});

// =============================================================================
// Strict tool use — per-request budget (emulated forced tool_choice)
// =============================================================================

describe("buildParams — strict request budget under emulated tool_choice", () => {
  function strictTool(
    name: string,
    optionalProps = 0,
  ): ChatRequest["tools"] extends readonly (infer T)[] | undefined ? T : never {
    const properties: Record<string, unknown> = { id: { type: "string" } };
    for (let i = 0; i < optionalProps; i++) properties[`opt${i}`] = { type: "string" };
    return {
      name,
      description: name,
      inputSchema: {
        type: "object",
        properties,
        required: ["id"],
        additionalProperties: false,
      },
    };
  }

  function paramsFor(tools: ReturnType<typeof strictTool>[]) {
    return buildParams(
      {
        cacheable: [],
        messages: [{ role: "user", content: "x" }],
        tools,
        toolChoice: { type: "any" },
      },
      "claude-opus-5-5",
    );
  }

  test("20 compatible tools keep strict", () => {
    const params = paramsFor(Array.from({ length: 20 }, (_, i) => strictTool(`t${i}`)));
    expect(params.tools?.every((tool) => tool.strict === true)).toBe(true);
  });

  test("21 compatible tools drop strict for all of them", () => {
    const params = paramsFor(Array.from({ length: 21 }, (_, i) => strictTool(`t${i}`)));
    expect(params.tools).toHaveLength(21);
    expect(params.tools?.some((tool) => "strict" in tool)).toBe(false);
  });

  test("more than 24 optional properties across tools drop strict", () => {
    const params = paramsFor([strictTool("a", 13), strictTool("b", 12)]);
    expect(params.tools?.some((tool) => "strict" in tool)).toBe(false);
  });

  test("exactly 24 optional properties across tools keep strict", () => {
    const params = paramsFor([strictTool("a", 12), strictTool("b", 12)]);
    expect(params.tools?.every((tool) => tool.strict === true)).toBe(true);
  });

  test("more than 16 union-typed properties drop strict", () => {
    const properties: Record<string, unknown> = {};
    for (let i = 0; i < 17; i++) {
      properties[`u${i}`] = { anyOf: [{ type: "string" }, { type: "number" }] };
    }
    const params = paramsFor([
      {
        name: "wide",
        description: "wide",
        inputSchema: {
          type: "object",
          properties,
          required: Object.keys(properties),
          additionalProperties: false,
        },
      },
    ]);
    expect(params.tools?.[0]).not.toHaveProperty("strict");
  });
});

// =============================================================================
// Provider wiring — chat / chatStream verify the emulated tool call
// =============================================================================

describe("createProviderForClient — emulated forced tool_choice is verified", () => {
  const request: ChatRequest = {
    cacheable: [],
    messages: [{ role: "user", content: "x" }],
    tools: [{ name: "a", description: "a", inputSchema: { type: "object" } }],
    toolChoice: { type: "any" },
  };
  const textOnlyMessage = {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text: "no tool today" }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: EMPTY_USAGE,
  } as Anthropic.Message;

  test("chat throws AnthropicMissingToolCallError when the model answers in text", async () => {
    const client = {
      messages: { create: async () => textOnlyMessage },
    } as unknown as Anthropic;
    const provider = createProviderForClient(client, "claude-opus-5-5");
    await expect(provider.chat(request)).rejects.toBeInstanceOf(AnthropicMissingToolCallError);
  });

  test("chatStream throws AnthropicMissingToolCallError instead of yielding done", async () => {
    const stream = {
      async *[Symbol.asyncIterator]() {},
      finalMessage: async () => textOnlyMessage,
      abort: () => {},
    };
    const client = { messages: { stream: () => stream } } as unknown as Anthropic;
    const provider = createProviderForClient(client, "claude-opus-5-5");
    const chatStream = provider.chatStream;
    if (!chatStream) throw new Error("expected chatStream");
    const consume = async () => {
      for await (const _delta of chatStream(request)) {
        // drain
      }
    };
    await expect(consume()).rejects.toBeInstanceOf(AnthropicMissingToolCallError);
  });

  test("a native-forcing model (opus-4-7) passes a text answer through", async () => {
    const client = {
      messages: { create: async () => textOnlyMessage },
    } as unknown as Anthropic;
    const provider = createProviderForClient(client, "claude-opus-4-7");
    const response = await provider.chat(request);
    expect(response.text).toBe("no tool today");
  });
});

describe("createProviderForClient — deadline vs. caller abort", () => {
  const request = { cacheable: [], messages: [{ role: "user", content: "x" }] } as ChatRequest;
  const providerFailing = (signal: AbortSignal) => {
    const client = {
      messages: {
        create: async () => {
          throw new Anthropic.APIUserAbortError();
        },
      },
    } as unknown as Anthropic;
    return createProviderForClient(client, "claude-opus-4-7").chat({ ...request, signal });
  };

  test("an abort caused by the deadline classifies as a timeout", async () => {
    const signal = AbortSignal.abort(new DOMException("deadline", "TimeoutError"));
    const error = await providerFailing(signal).catch((e: unknown) => e);
    expect(classifyProviderFailure(error).failureClass).toBe("timeout");
  });

  test("an abort by the caller is not reported as a timeout", async () => {
    const error = await providerFailing(AbortSignal.abort()).catch((e: unknown) => e);
    expect(classifyProviderFailure(error).failureClass).not.toBe("timeout");
  });
});
