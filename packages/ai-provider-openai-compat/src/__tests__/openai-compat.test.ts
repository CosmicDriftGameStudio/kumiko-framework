// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// OpenAI-Compat provider — unit tests for the pure helpers (buildBody,
// mapResponse, mapStopReason). The factory's `chat` does direct fetch;
// a run against a live server is not covered here.
//
// Strategy: feed each helper a hand-built input and assert on the shape
// it produces. The helpers contain all our actual logic (message-flatten,
// tool-call JSON-parse, finish-reason mapping) — the fetch-bound chat()
// is thin glue around them.

import { describe, expect, test } from "bun:test";
import type { ChatRequest } from "@cosmicdrift/kumiko-ai-foundation";
import { buildBody, mapResponse, mapStopReason } from "../openai-compat.ts";

// =============================================================================
// buildBody — message flatten + tools
// =============================================================================

describe("buildBody — message flatten + tools", () => {
  test("concatenates cacheable + messages in order (system first, dynamic last)", () => {
    const request: ChatRequest = {
      cacheable: [
        { role: "system", content: "you are an assistant" },
        { role: "user", content: "static example" },
        { role: "assistant", content: "static reply" },
      ],
      messages: [{ role: "user", content: "real question" }],
    };

    const body = buildBody(request, "gpt-4o");

    expect(body.model).toBe("gpt-4o");
    expect(body.max_tokens).toBeUndefined();
    expect(body.messages).toEqual([
      { role: "system", content: "you are an assistant" },
      { role: "user", content: "static example" },
      { role: "assistant", content: "static reply" },
      { role: "user", content: "real question" },
    ]);
  });

  test("request.maxTokens is sent as max_tokens; without one the field is omitted", () => {
    const base: ChatRequest = { cacheable: [], messages: [{ role: "user", content: "q" }] };
    expect(buildBody({ ...base, maxTokens: 4000 }, "gpt-4o").max_tokens).toBe(4000);
    expect("max_tokens" in buildBody(base, "gpt-4o")).toBe(false);
  });

  test("reasoning-API models take max_completion_tokens + reasoning_effort, never max_tokens", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
      maxTokens: 4000,
      effort: "medium",
    };
    const body = buildBody(request, "o3", true);
    expect(body.max_completion_tokens).toBe(4000);
    expect(body.reasoning_effort).toBe("medium");
    expect("max_tokens" in body).toBe(false);
  });

  test("reasoning_effort maps xhigh/max to high; plain models never get it", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
      effort: "max",
    };
    expect(buildBody(request, "o3", true).reasoning_effort).toBe("high");
    expect("reasoning_effort" in buildBody(request, "gpt-4o")).toBe(false);
  });

  test("maps tools to OpenAI's function-tool shape", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
      tools: [
        {
          name: "create_ticket",
          description: "Create a support ticket",
          inputSchema: {
            type: "object",
            properties: { title: { type: "string" } },
          },
        },
      ],
    };
    const body = buildBody(request, "gpt-4o");

    expect(body.tools).toEqual([
      {
        type: "function",
        function: {
          name: "create_ticket",
          description: "Create a support ticket",
          parameters: {
            type: "object",
            properties: { title: { type: "string" } },
          },
        },
      },
    ]);
  });

  test("omits tools field entirely when no tools requested", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
    };
    const body = buildBody(request, "gpt-4o");
    expect(body.tools).toBeUndefined();
  });

  test("forwards tool_choice when tools are present", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
      tools: [{ name: "x", description: "x", inputSchema: { type: "object" } }],
      toolChoice: { type: "any" },
    };
    const body = buildBody(request, "gpt-4o");
    expect(body.tool_choice).toBe("required");
  });

  test("drops tool_choice when toolChoice set but tools absent (provider 400-avoidance)", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
      toolChoice: { type: "any" },
    };
    const body = buildBody(request, "gpt-4o");
    expect(body.tool_choice).toBeUndefined();
  });

  test("drops tool_choice when tools is an empty array", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
      tools: [],
      toolChoice: { type: "any" },
    };
    const body = buildBody(request, "gpt-4o");
    expect(body.tool_choice).toBeUndefined();
  });

  test("maps toolChoice 'auto' → OpenAI 'auto'", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
      tools: [{ name: "x", description: "x", inputSchema: { type: "object" } }],
      toolChoice: { type: "auto" },
    };
    const body = buildBody(request, "gpt-4o");
    expect(body.tool_choice).toBe("auto");
  });

  test("maps toolChoice 'tool' → OpenAI function-wrapper object with the tool name", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "q" }],
      tools: [{ name: "update_ticket", description: "x", inputSchema: { type: "object" } }],
      toolChoice: { type: "tool", name: "update_ticket" },
    };
    const body = buildBody(request, "gpt-4o");
    expect(body.tool_choice).toEqual({
      type: "function",
      function: { name: "update_ticket" },
    });
  });

  test("maps a full tool roundtrip to assistant tool_calls + tool messages, in order", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        { role: "user", content: "delete both" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Deleting." },
            { type: "tool_use", id: "call_1", name: "delete", input: { id: "a" } },
            { type: "tool_use", id: "call_2", name: "delete", input: { id: "b" } },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", toolUseId: "call_1", content: "done" },
            { type: "tool_result", toolUseId: "call_2", content: "not allowed", isError: true },
            { type: "text", text: "and then?" },
          ],
        },
      ],
    };
    expect(buildBody(request, "gpt-4o").messages).toEqual([
      { role: "user", content: "delete both" },
      {
        role: "assistant",
        content: "Deleting.",
        tool_calls: [
          {
            id: "call_1",
            type: "function",
            function: { name: "delete", arguments: '{"id":"a"}' },
          },
          {
            id: "call_2",
            type: "function",
            function: { name: "delete", arguments: '{"id":"b"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "call_1", content: "done" },
      { role: "tool", tool_call_id: "call_2", content: "Error: not allowed" },
      { role: "user", content: [{ type: "text", text: "and then?" }] },
    ]);
  });

  test("tool_result, text and image blocks in one user message become tool messages, then a user message with image_url parts", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "x", input: {} }] },
        {
          role: "user",
          content: [
            { type: "tool_result", toolUseId: "t1", content: "ok" },
            { type: "text", text: "Page images:" },
            { type: "image", data: "AAAA", mimeType: "image/png" },
            { type: "image", data: "BBBB", mimeType: "image/png" },
          ],
        },
      ],
    };
    expect(buildBody(request, "gpt-4o").messages.slice(1)).toEqual([
      { role: "tool", tool_call_id: "t1", content: "ok" },
      {
        role: "user",
        content: [
          { type: "text", text: "Page images:" },
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
          { type: "image_url", image_url: { url: "data:image/png;base64,BBBB" } },
        ],
      },
    ]);
  });

  test("a tool_use without text yields content null; tool_results alone add no user message", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "t1", name: "x", input: {} }],
        },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "ok" }] },
      ],
    };
    expect(buildBody(request, "gpt-4o").messages).toEqual([
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "t1", type: "function", function: { name: "x", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "t1", content: "ok" },
    ]);
  });

  test("a trailing tool message carries the cache breakpoint", () => {
    const request: ChatRequest = {
      cacheable: [
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "t1", name: "x", input: {} }],
        },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "ok" }] },
      ],
      messages: [],
    };
    const messages = buildBody(request, "m", false, undefined, true, true).messages;
    expect(messages.at(-1)).toEqual({
      role: "tool",
      tool_call_id: "t1",
      content: [{ type: "text", text: "ok", cache_control: { type: "ephemeral" } }],
    });
    expect(JSON.stringify(messages[0])).not.toContain("cache_control");
  });

  test("the breakpoint lands on the tool message, never on a null-content assistant", () => {
    const request: ChatRequest = {
      cacheable: [
        { role: "system", content: "rules" },
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "t1", name: "x", input: {} }],
        },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "ok" }] },
      ],
      messages: [],
    };
    const messages = buildBody(request, "m", false, undefined, true, true).messages;
    expect(JSON.stringify(messages[0])).not.toContain("cache_control");
    expect(JSON.stringify(messages[1])).not.toContain("cache_control");
    expect(messages[2]).toEqual({
      role: "tool",
      tool_call_id: "t1",
      content: [{ type: "text", text: "ok", cache_control: { type: "ephemeral" } }],
    });
  });

  describe("previousRequestEnd", () => {
    const toolTurns: ChatRequest["cacheable"] = [
      { role: "system", content: "rules" },
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "t1", name: "x", input: {} },
          { type: "tool_use", id: "t2", name: "x", input: {} },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", toolUseId: "t1", content: "r1" },
          { type: "tool_result", toolUseId: "t2", content: "r2" },
        ],
      },
      { role: "assistant", content: [{ type: "tool_use", id: "t3", name: "x", input: {} }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "t3", content: "r3" }] },
    ];

    const markedToolCallIds = (request: ChatRequest, markCacheBreakpoint: boolean) =>
      buildBody(request, "m", false, undefined, true, markCacheBreakpoint)
        .messages.filter((message) => JSON.stringify(message).includes("cache_control"))
        .map((message) => (message.role === "tool" ? message.tool_call_id : message.role));

    test("adds a second breakpoint at the flattened end of that turn", () => {
      const request: ChatRequest = { cacheable: toolTurns, previousRequestEnd: 3, messages: [] };
      expect(markedToolCallIds(request, true)).toEqual(["t2", "t3"]);
    });

    test("the last index is the tail itself: one breakpoint", () => {
      const request: ChatRequest = { cacheable: toolTurns, previousRequestEnd: 5, messages: [] };
      expect(markedToolCallIds(request, true)).toEqual(["t3"]);
    });

    test("an index outside the history is ignored", () => {
      const request: ChatRequest = { cacheable: toolTurns, previousRequestEnd: 99, messages: [] };
      expect(markedToolCallIds(request, true)).toEqual(["t3"]);
    });

    test("without markCacheBreakpoint nothing is marked", () => {
      const request: ChatRequest = { cacheable: toolTurns, previousRequestEnd: 3, messages: [] };
      expect(markedToolCallIds(request, false)).toEqual([]);
    });
  });

  test("throws on a document block next to tool_use in an assistant message", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "t1", name: "x", input: {} },
            { type: "document", data: "abc", mimeType: "application/pdf" },
          ],
        },
      ],
    };
    expect(() => buildBody(request, "gpt-4o")).toThrow(/does not support "document"/);
  });

  test("a text document in a user message becomes a text part", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [{ type: "document", text: "a,b", mimeType: "text/csv" }],
        },
      ],
    };
    expect(buildBody(request, "gpt-4o").messages).toEqual([
      { role: "user", content: [{ type: "text", text: "a,b" }] },
    ]);
  });

  test("a PDF in cacheable toward OpenRouter keeps the plugin and the cache marker on the text part", () => {
    const request: ChatRequest = {
      cacheable: [
        {
          role: "user",
          content: [
            { type: "document", data: "abc", mimeType: "application/pdf" },
            { type: "text", text: "extract" },
          ],
        },
      ],
      messages: [],
    };
    const body = buildBody(request, "openai/gpt-6-luna", false, undefined, true, true);
    expect(body.plugins).toEqual([{ id: "file-parser", pdf: { engine: "native" } }]);
    expect(body.messages).toEqual([
      {
        role: "user",
        content: [
          {
            type: "file",
            file: { filename: "document.pdf", file_data: "data:application/pdf;base64,abc" },
          },
          { type: "text", text: "extract", cache_control: { type: "ephemeral" } },
        ],
      },
    ]);
  });

  test("a document block in an assistant message still throws", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "assistant",
          content: [{ type: "document", data: "abc", mimeType: "application/pdf" }],
        },
      ],
    };
    expect(() => buildBody(request, "gpt-4o")).toThrow(/does not support "document"/);
  });

  describe("document block in a user message", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [{ type: "document", data: "abc", mimeType: "application/pdf" }],
        },
      ],
    };
    const filePart = {
      type: "file" as const,
      file: { filename: "document.pdf", file_data: "data:application/pdf;base64,abc" },
    };

    test("maps to a file part and pins the native PDF engine toward OpenRouter", () => {
      const body = buildBody(request, "openai/gpt-6-luna", false, undefined, true, true);
      expect(body.messages).toEqual([{ role: "user", content: [filePart] }]);
      expect(body.plugins).toEqual([{ id: "file-parser", pdf: { engine: "native" } }]);
    });

    test("sends no plugins toward a non-OpenRouter endpoint", () => {
      const body = buildBody(request, "gpt-4o");
      expect(body.messages).toEqual([{ role: "user", content: [filePart] }]);
      expect("plugins" in body).toBe(false);
    });
  });

  test("a PDF with a title is sent under that file name", () => {
    const titled = (title: string): ChatRequest => ({
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [{ type: "document", data: "abc", mimeType: "application/pdf", title }],
        },
      ],
    });
    const userContentOf = (request: ChatRequest): unknown =>
      buildBody(request, "gpt-4o").messages[0]?.content;
    expect(userContentOf(titled("contract"))).toEqual([
      {
        type: "file",
        file: { filename: "contract.pdf", file_data: "data:application/pdf;base64,abc" },
      },
    ]);
    expect(userContentOf(titled("annex.PDF"))).toEqual([
      {
        type: "file",
        file: { filename: "annex.PDF", file_data: "data:application/pdf;base64,abc" },
      },
    ]);
  });

  test("a text document with a title starts with that title", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [{ type: "document", text: "a,b", mimeType: "text/csv", title: "prices" }],
        },
      ],
    };
    expect(buildBody(request, "gpt-4o").messages).toEqual([
      { role: "user", content: [{ type: "text", text: "prices\n\na,b" }] },
    ]);
  });

  test("maps text + image ContentBlocks to OpenAI's multi-part content array", () => {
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
    const body = buildBody(request, "gpt-4o");
    expect(body.messages[0]?.content).toEqual([
      { type: "text", text: "What's in this photo?" },
      { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo..." } },
    ]);
  });
});

// =============================================================================
// mapResponse — text + tool-call extraction
// =============================================================================

describe("mapResponse — text + tool-calls", () => {
  test("extracts plain-text response", () => {
    const apiResponse = {
      choices: [
        {
          message: { content: "the answer is 42", tool_calls: undefined },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 5 },
    };
    const result = mapResponse(apiResponse);

    expect(result.text).toBe("the answer is 42");
    expect(result.toolCalls).toEqual([]);
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 5 });
    expect(result.stopReason).toBe("end_turn");
  });

  test("parses tool-call arguments from JSON-string into object", () => {
    const apiResponse = {
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function" as const,
                function: {
                  name: "create_ticket",
                  arguments: '{"title":"Broken printer"}',
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 50, completion_tokens: 30 },
    };
    const result = mapResponse(apiResponse);

    expect(result.text).toBe("");
    expect(result.toolCalls).toEqual([
      {
        name: "create_ticket",
        input: { title: "Broken printer" },
      },
    ]);
    expect(result.stopReason).toBe("tool_use");
  });

  test("throws with helpful message when tool-call args are non-JSON", () => {
    const apiResponse = {
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function" as const,
                function: {
                  name: "create_ticket",
                  arguments: "not-json-at-all",
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 50, completion_tokens: 30 },
    };
    expect(() => mapResponse(apiResponse)).toThrow(/non-JSON arguments/);
  });

  test("falls back to empty string when content is null + no tool-calls", () => {
    const apiResponse = {
      choices: [
        {
          message: { content: null },
          finish_reason: "stop",
        },
      ],
    };
    const result = mapResponse(apiResponse);

    expect(result.text).toBe("");
    expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  test("throws on missing choices[0]", () => {
    expect(() => mapResponse({ choices: [] })).toThrow(/missing choices\[0\]/);
  });

  test("subtracts cached_tokens from prompt_tokens (OpenRouter reports prompt_tokens as the FULL total, cached_tokens as a subset)", () => {
    const apiResponse = {
      choices: [{ message: { content: "x" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 1000,
        completion_tokens: 50,
        prompt_tokens_details: { cached_tokens: 800 },
      },
    };
    const result = mapResponse(apiResponse);
    // Without the subtraction, the 800 cached tokens would be billed
    // twice: once at full input-rate, once at cache-rate.
    expect(result.usage.inputTokens).toBe(200);
    expect(result.usage.cacheReadInputTokens).toBe(800);
  });

  test("reports OpenRouter's cache_write_tokens as cache creation, also a subset of prompt_tokens", () => {
    const apiResponse = {
      choices: [{ message: { content: "x" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 1000,
        completion_tokens: 50,
        prompt_tokens_details: { cached_tokens: 300, cache_write_tokens: 600 },
      },
    };
    const result = mapResponse(apiResponse);
    expect(result.usage.inputTokens).toBe(100);
    expect(result.usage.cacheReadInputTokens).toBe(300);
    expect(result.usage.cacheCreationInputTokens).toBe(600);
  });

  test("clamps inputTokens to 0 when a backend reports cached_tokens > prompt_tokens", () => {
    const apiResponse = {
      choices: [{ message: { content: "x" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 50,
        prompt_tokens_details: { cached_tokens: 150 },
      },
    };
    const result = mapResponse(apiResponse);
    // A broken/differently-interpreting backend must not produce a negative
    // token count that silently corrupts downstream cost sums.
    expect(result.usage.inputTokens).toBe(0);
  });

  test("maps completion_tokens_details.reasoning_tokens to TokenUsage.reasoningTokens", () => {
    const apiResponse = {
      choices: [{ message: { content: "x" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 300,
        completion_tokens_details: { reasoning_tokens: 220 },
      },
    };
    const result = mapResponse(apiResponse);
    expect(result.usage.reasoningTokens).toBe(220);
    // reasoningTokens is a SUBSET of outputTokens, not additional.
    expect(result.usage.outputTokens).toBe(300);
  });

  test("passes through respondedModel + providerCallId + respondedProvider + reportedCostUsd (OpenRouter extensions)", () => {
    const apiResponse = {
      id: "gen-abc123",
      // Caller may have requested a routing alias; the model that
      // actually answered must pass through as-is.
      model: "anthropic/claude-opus-4.7",
      provider: "Anthropic",
      choices: [{ message: { content: "x" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 50, cost: 0.0042 },
    };
    const result = mapResponse(apiResponse);
    expect(result.respondedModel).toBe("anthropic/claude-opus-4.7");
    expect(result.providerCallId).toBe("gen-abc123");
    expect(result.respondedProvider).toBe("Anthropic");
    expect(result.reportedCostUsd).toBe(0.0042);
  });

  test("leaves respondedModel/providerCallId/respondedProvider/reportedCostUsd undefined when the backend doesn't report them (plain OpenAI/local Ollama)", () => {
    const apiResponse = {
      choices: [{ message: { content: "x" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 50 },
    };
    const result = mapResponse(apiResponse);
    expect(result.respondedModel).toBeUndefined();
    expect(result.providerCallId).toBeUndefined();
    expect(result.respondedProvider).toBeUndefined();
    expect(result.reportedCostUsd).toBeUndefined();
  });

  // Mirrored in ai-provider-anthropic/src/__tests__/anthropic.test.ts with the
  // same numbers (1000 prompt tokens, 800 served from cache, 150 output
  // tokens). Same logical usage must normalize to the identical TokenUsage
  // shape regardless of which provider reported it.
  test("normalizes cache-read usage to the same TokenUsage shape the anthropic provider produces", () => {
    const apiResponse = {
      choices: [{ message: { content: "x" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 1000,
        completion_tokens: 150,
        prompt_tokens_details: { cached_tokens: 800 },
      },
    };
    const result = mapResponse(apiResponse);
    expect(result.usage).toEqual({
      inputTokens: 200,
      outputTokens: 150,
      cacheReadInputTokens: 800,
    });
  });
});

// =============================================================================
// mapStopReason — finish_reason → ChatResponse.stopReason
// =============================================================================

describe("mapStopReason", () => {
  test("maps OpenAI finish_reason values to ChatResponse stop-reasons", () => {
    expect(mapStopReason("stop")).toBe("end_turn");
    expect(mapStopReason("length")).toBe("max_tokens");
    expect(mapStopReason("tool_calls")).toBe("tool_use");
    expect(mapStopReason("content_filter")).toBe("refusal");
    expect(mapStopReason(null)).toBe("error");
    expect(mapStopReason(undefined)).toBe("error");
    expect(mapStopReason("unknown_future_value")).toBe("error");
  });
});

describe("mapResponse — tool-call arguments", () => {
  const answer = (args: string, finishReason: string) => ({
    choices: [
      {
        message: {
          content: null,
          tool_calls: [
            { id: "t1", type: "function" as const, function: { name: "x", arguments: args } },
          ],
        },
        finish_reason: finishReason,
      },
    ],
  });

  test("an empty string is a call without arguments", () => {
    expect(mapResponse(answer("", "tool_calls")).toolCalls[0]?.input).toEqual({});
  });

  test.each(["[]", "null", '"text"'])("arguments %s are refused", (args) => {
    expect(() => mapResponse(answer(args, "tool_calls"))).toThrow(/non-JSON arguments/);
  });

  test.each(['{"title":"Bro', ""])("a call cut off by the token limit is dropped: '%s'", (args) => {
    const result = mapResponse(answer(args, "length"));
    expect(result.toolCalls).toEqual([]);
    expect(result.stopReason).toBe("max_tokens");
  });
});
