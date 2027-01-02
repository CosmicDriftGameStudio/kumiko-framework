// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// chatStream() against a stubbed SSE endpoint: parity with chat(), keepalive
// comments, errors after HTTP 200, abort, and the OpenRouter-only cache marker.

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as dns from "node:dns/promises";
import {
  type ChatRequest,
  type ChatResponse,
  type ChatStreamDelta,
  classifyProviderFailure,
  isCallAbortError,
  isUsageBearingError,
} from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { buildBody, createOpenAICompatProvider } from "../openai-compat.ts";
import { type FetchMock, installFetchMock, minimalChatRequest } from "./mock-fetch.ts";

useLoopbackEndpointOptIn();

const PUBLIC_IP_ENDPOINT = "https://203.0.113.10/v1";

let fetchMock: FetchMock | null = null;
afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

const USAGE = {
  prompt_tokens: 100,
  completion_tokens: 20,
  prompt_tokens_details: { cached_tokens: 40 },
  cost: 0.0042,
};

function streamOf(provider: ReturnType<typeof createOpenAICompatProvider>, request: ChatRequest) {
  if (!provider.chatStream) throw new Error("provider has no chatStream");
  return provider.chatStream(request);
}

function newProvider() {
  return createOpenAICompatProvider({
    apiKey: "sk-test",
    model: "gpt-4o",
    endpoint: PUBLIC_IP_ENDPOINT,
  });
}

async function collect(stream: AsyncIterable<ChatStreamDelta>): Promise<ChatStreamDelta[]> {
  const deltas: ChatStreamDelta[] = [];
  for await (const delta of stream) deltas.push(delta);
  return deltas;
}

async function failureOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the stream to fail");
}

function doneOf(deltas: readonly ChatStreamDelta[]): ChatResponse {
  const last = deltas.at(-1);
  if (last?.kind !== "done") throw new Error("stream did not end with done");
  return last.response;
}

function sse(...lines: readonly string[]): Response {
  return new Response(`${lines.join("\n")}\n`, {
    headers: { "Content-Type": "text/event-stream" },
  });
}

function event(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n`;
}

describe("chatStream — parity with chat()", () => {
  test("the same answer yields the same ChatResponse as chat()", async () => {
    const nonStreamed = {
      id: "gen-1",
      model: "gpt-4o-2024",
      provider: "OpenAI",
      choices: [
        {
          message: {
            content: "Checking both.",
            tool_calls: [
              { id: "c1", function: { name: "weather", arguments: '{"city":"Berlin"}' } },
              { id: "c2", function: { name: "time", arguments: '{"zone":"CET"}' } },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: USAGE,
    };
    fetchMock = installFetchMock(() => Response.json(nonStreamed));
    const expected = await newProvider().chat(minimalChatRequest);
    fetchMock.restore();

    const head = { id: "gen-1", model: "gpt-4o-2024", provider: "OpenAI" };
    const toolFragment = (
      index: number,
      fragment: { id?: string; name?: string; arguments: string },
    ) =>
      event({
        ...head,
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index,
                  ...(fragment.id !== undefined && { id: fragment.id }),
                  function: {
                    ...(fragment.name !== undefined && { name: fragment.name }),
                    arguments: fragment.arguments,
                  },
                },
              ],
            },
          },
        ],
      });
    // Parallel calls interleave: call 1 starts before call 0 has its arguments complete.
    fetchMock = installFetchMock(() =>
      sse(
        ": OPENROUTER PROCESSING",
        "",
        event({ ...head, choices: [{ delta: { content: "Checking " } }] }),
        event({ ...head, choices: [{ delta: { content: "both." } }] }),
        toolFragment(0, { id: "c1", name: "weather", arguments: '{"city"' }),
        toolFragment(1, { id: "c2", name: "time", arguments: '{"zone":' }),
        toolFragment(0, { arguments: ':"Berlin"}' }),
        toolFragment(1, { arguments: '"CET"}' }),
        event({ ...head, choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
        event({ ...head, choices: [], usage: USAGE }),
        "data: [DONE]",
      ),
    );

    const deltas = await collect(streamOf(newProvider(), minimalChatRequest));

    expect(doneOf(deltas)).toEqual(expected);
    expect(deltas.flatMap((d) => (d.kind === "text" ? [d.text] : []))).toEqual([
      "Checking ",
      "both.",
    ]);
    expect(deltas.flatMap((d) => (d.kind === "tool-call-start" ? [d.name] : []))).toEqual([
      "weather",
      "time",
    ]);
    expect(deltas.filter((d) => d.kind === "tool-call-end")).toHaveLength(2);
    expect(expected.toolCalls).toHaveLength(2);
    expect(expected.usage).toMatchObject({ inputTokens: 60, cacheReadInputTokens: 40 });
    expect(expected.reportedCostUsd).toBe(0.0042);
  });

  test("asks for a stream with usage", async () => {
    fetchMock = installFetchMock(() =>
      sse(event({ choices: [{ delta: { content: "hi" }, finish_reason: "stop" }] })),
    );
    await collect(streamOf(newProvider(), minimalChatRequest));
    expect(fetchMock.captured[0]?.body).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
    });
  });
});

describe("chatStream — failures", () => {
  test("an error object after HTTP 200 keeps its code and the usage seen so far", async () => {
    fetchMock = installFetchMock(() =>
      sse(
        event({
          choices: [{ delta: { content: "par" } }],
          usage: { prompt_tokens: 7, completion_tokens: 1 },
        }),
        event({ error: { message: "upstream overloaded", code: 503 } }),
      ),
    );
    const received: ChatStreamDelta[] = [];
    const error = await failureOf(async () => {
      for await (const delta of streamOf(newProvider(), minimalChatRequest)) received.push(delta);
    });

    expect(received.some((d) => d.kind === "text")).toBe(true);
    expect(classifyProviderFailure(error).failureClass).toBe("unavailable");
    expect(isUsageBearingError(error) && error.usage).toEqual({ inputTokens: 7, outputTokens: 1 });
  });

  test("a non-200 answer fails like chat()", async () => {
    fetchMock = installFetchMock(() => new Response("slow down", { status: 429 }));
    const error = await failureOf(() => collect(streamOf(newProvider(), minimalChatRequest)));
    expect(classifyProviderFailure(error).failureClass).toBe("rate_limited");
  });

  test("a body that ends without a finish reason or [DONE] is a cut connection with its usage", async () => {
    fetchMock = installFetchMock(() =>
      sse(
        event({
          choices: [{ delta: { content: "half an ans" } }],
          usage: { prompt_tokens: 9, completion_tokens: 3 },
        }),
      ),
    );
    const error = await failureOf(() => collect(streamOf(newProvider(), minimalChatRequest)));

    expect(classifyProviderFailure(error).failureClass).toBe("unavailable");
    expect(isUsageBearingError(error) && error.usage).toEqual({ inputTokens: 9, outputTokens: 3 });
  });

  test("[DONE] without a finish reason still ends cleanly", async () => {
    fetchMock = installFetchMock(() =>
      sse(event({ choices: [{ delta: { content: "ok" } }] }), "data: [DONE]"),
    );
    const deltas = await collect(streamOf(newProvider(), minimalChatRequest));
    expect(doneOf(deltas).text).toBe("ok");
  });

  test("a read error mid-stream is unavailable and carries the usage seen so far", async () => {
    let sentFirstChunk = false;
    fetchMock = installFetchMock(
      () =>
        new Response(
          new ReadableStream({
            // The error must come on a later pull, or it discards the chunk still queued.
            pull(streamController) {
              if (sentFirstChunk) {
                streamController.error(new Error("connection reset"));
                return;
              }
              sentFirstChunk = true;
              streamController.enqueue(
                new TextEncoder().encode(
                  event({
                    choices: [{ delta: { content: "a" } }],
                    usage: { prompt_tokens: 5, completion_tokens: 1 },
                  }),
                ),
              );
            },
          }),
        ),
    );
    const error = await failureOf(() => collect(streamOf(newProvider(), minimalChatRequest)));

    expect(classifyProviderFailure(error).failureClass).toBe("unavailable");
    expect(isUsageBearingError(error) && error.usage).toEqual({ inputTokens: 5, outputTokens: 1 });
  });

  test("an abort keeps its abort classification and the usage seen so far", async () => {
    const controller = new AbortController();
    fetchMock = installFetchMock(
      () =>
        new Response(
          new ReadableStream({
            start(streamController) {
              streamController.enqueue(
                new TextEncoder().encode(
                  event({
                    choices: [{ delta: { content: "a" } }],
                    usage: { prompt_tokens: 6, completion_tokens: 2 },
                  }),
                ),
              );
            },
          }),
        ),
    );
    const error = await failureOf(async () => {
      for await (const _delta of streamOf(newProvider(), {
        ...minimalChatRequest,
        signal: controller.signal,
      })) {
        controller.abort();
      }
    });

    expect(isCallAbortError(error)).toBe(true);
    expect(isUsageBearingError(error) && error.usage).toEqual({ inputTokens: 6, outputTokens: 2 });
  });

  test("an aborted caller signal ends a hanging stream with an abort error", async () => {
    const controller = new AbortController();
    fetchMock = installFetchMock(
      () =>
        new Response(
          new ReadableStream({
            start(streamController) {
              streamController.enqueue(
                new TextEncoder().encode(event({ choices: [{ delta: { content: "a" } }] })),
              );
            },
          }),
        ),
    );
    const seen: ChatStreamDelta[] = [];
    const error = await failureOf(async () => {
      for await (const delta of streamOf(newProvider(), {
        ...minimalChatRequest,
        signal: controller.signal,
      })) {
        seen.push(delta);
        controller.abort();
      }
    });

    expect(seen[0]).toEqual({ kind: "text", text: "a" });
    expect(error).toBeInstanceOf(Error);
    expect(String(error instanceof Error ? error.cause : "")).toContain("Abort");
  });
});

describe("cache_control toward OpenRouter only", () => {
  const request: ChatRequest = {
    cacheable: [
      { role: "system", content: "rules one" },
      { role: "system", content: "rules two" },
    ],
    messages: [{ role: "user", content: "hi" }],
  };

  test("the last cacheable entry becomes a content part with the marker", () => {
    const body = buildBody(request, "m", false, undefined, true, true);
    expect(body.messages[0]).toEqual({ role: "system", content: "rules one" });
    expect(body.messages[1]).toEqual({
      role: "system",
      content: [{ type: "text", text: "rules two", cache_control: { type: "ephemeral" } }],
    });
    expect(body.messages[2]).toEqual({ role: "user", content: "hi" });
  });

  test("an openrouter.ai subdomain such as the EU endpoint gets the marker", async () => {
    const address = { address: "203.0.113.10", family: 4 };
    // `lookup` is overloaded and the spy takes the single-address type; the caller asks for all.
    using _ = spyOn(dns, "lookup").mockResolvedValue(Object.assign([address], address));
    fetchMock = installFetchMock(() =>
      Response.json({
        choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: "https://eu.openrouter.ai/api/v1",
    });
    await provider.chat(request);
    expect(JSON.stringify(fetchMock.captured[0]?.body)).toContain("cache_control");
  });

  test("other backends get the request unchanged", async () => {
    expect(buildBody(request, "m").messages[1]).toEqual({ role: "system", content: "rules two" });
    fetchMock = installFetchMock(() =>
      Response.json({
        choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );
    await newProvider().chat(request);
    expect(JSON.stringify(fetchMock.captured[0]?.body)).not.toContain("cache_control");
  });
});

describe("chatStream — backend that ignores stream: true", () => {
  test("a plain JSON completion still ends in the same ChatResponse as chat()", async () => {
    const completion = {
      id: "gen-9",
      model: "local-model",
      choices: [{ message: { content: "Plain answer." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 3 },
    };
    fetchMock = installFetchMock(() => Response.json(completion));
    const expected = await newProvider().chat(minimalChatRequest);

    const deltas = await collect(streamOf(newProvider(), minimalChatRequest));

    expect(doneOf(deltas)).toEqual(expected);
    expect(deltas.flatMap((d) => (d.kind === "text" ? [d.text] : []))).toEqual(["Plain answer."]);
  });
});

describe("chatStream: backends that reject streaming", () => {
  const isStreamRequest = (body: unknown) =>
    typeof body === "object" && body !== null && "stream" in body && body.stream === true;

  test("a 400 on the stream request is retried once without streaming and delivered as text plus done", async () => {
    fetchMock = installFetchMock((req) =>
      isStreamRequest(req.body)
        ? new Response("stream_options not supported", { status: 400 })
        : Response.json({
            choices: [{ message: { content: "plain answer" }, finish_reason: "stop" }],
            usage: USAGE,
          }),
    );

    const deltas = await collect(streamOf(newProvider(), minimalChatRequest));

    expect(deltas.map((delta) => delta.kind)).toEqual(["text", "done"]);
    expect(doneOf(deltas).text).toBe("plain answer");
    expect(fetchMock.captured.map((req) => isStreamRequest(req.body))).toEqual([true, false]);
  });

  test("a 400 that also answers the non-stream request propagates", async () => {
    fetchMock = installFetchMock(() => new Response("bad request", { status: 400 }));

    const error = await failureOf(() => collect(streamOf(newProvider(), minimalChatRequest)));

    expect(error).toMatchObject({ httpStatus: 400 });
    expect(fetchMock.captured).toHaveLength(2);
  });

  test("other statuses are not retried", async () => {
    fetchMock = installFetchMock(() => new Response("nope", { status: 500 }));

    const error = await failureOf(() => collect(streamOf(newProvider(), minimalChatRequest)));

    expect(error).toMatchObject({ httpStatus: 500 });
    expect(fetchMock.captured).toHaveLength(1);
  });
});

describe("openai-compat stream — servers that omit the tool call index", () => {
  const event = (delta: unknown, finishReason: string | null = null) =>
    `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finishReason }] })}\n\n`;

  test("two calls in separate chunks stay two calls, and bare fragments continue the last one", async () => {
    fetchMock = installFetchMock(
      () =>
        new Response(
          event({ tool_calls: [{ id: "a", function: { name: "first", arguments: '{"a":1}' } }] }) +
            event({ tool_calls: [{ id: "b", function: { name: "second", arguments: '{"b":' } }] }) +
            event({ tool_calls: [{ function: { arguments: "2}" } }] }, "tool_calls") +
            "data: [DONE]\n\n",
          { headers: { "content-type": "text/event-stream" } },
        ),
    );

    const deltas = await collect(streamOf(newProvider(), minimalChatRequest));

    // Provider ids are dropped on purpose: compat servers may number calls per response.
    expect(doneOf(deltas).toolCalls).toEqual([
      { name: "first", input: { a: 1 } },
      { name: "second", input: { b: 2 } },
    ]);
  });

  test("bare fragments of two calls in one chunk continue each call at its position", async () => {
    fetchMock = installFetchMock(
      () =>
        new Response(
          event({
            tool_calls: [
              { id: "a", function: { name: "first", arguments: '{"a":' } },
              { id: "b", function: { name: "second", arguments: '{"b":' } },
            ],
          }) +
            event(
              {
                tool_calls: [{ function: { arguments: "1}" } }, { function: { arguments: "2}" } }],
              },
              "tool_calls",
            ) +
            "data: [DONE]\n\n",
          { headers: { "content-type": "text/event-stream" } },
        ),
    );

    const deltas = await collect(streamOf(newProvider(), minimalChatRequest));

    expect(doneOf(deltas).toolCalls).toEqual([
      { name: "first", input: { a: 1 } },
      { name: "second", input: { b: 2 } },
    ]);
  });

  test("two calls with an empty id in one chunk stay two calls", async () => {
    fetchMock = installFetchMock(
      () =>
        new Response(
          `${event(
            {
              tool_calls: [
                { id: "", function: { name: "first", arguments: '{"a":1}' } },
                { id: "", function: { name: "second", arguments: '{"b":2}' } },
              ],
            },
            "tool_calls",
          )}data: [DONE]\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        ),
    );

    const deltas = await collect(streamOf(newProvider(), minimalChatRequest));

    expect(doneOf(deltas).toolCalls).toEqual([
      { name: "first", input: { a: 1 } },
      { name: "second", input: { b: 2 } },
    ]);
  });

  test("a fragment with an empty id continues the call that has a real one", async () => {
    fetchMock = installFetchMock(
      () =>
        new Response(
          event({ tool_calls: [{ id: "a", function: { name: "first", arguments: '{"a":' } }] }) +
            event({ tool_calls: [{ id: "", function: { arguments: "1}" } }] }, "tool_calls") +
            "data: [DONE]\n\n",
          { headers: { "content-type": "text/event-stream" } },
        ),
    );

    const deltas = await collect(streamOf(newProvider(), minimalChatRequest));

    expect(doneOf(deltas).toolCalls).toEqual([{ name: "first", input: { a: 1 } }]);
  });
});

describe("openai-compat — an endpoint cannot make the process buffer without bound", () => {
  test("an SSE line that never ends fails the stream", async () => {
    fetchMock = installFetchMock(
      () =>
        new Response(`data: ${"x".repeat(5 * 1024 * 1024)}`, {
          headers: { "content-type": "text/event-stream" },
        }),
    );

    const error = await failureOf(() => collect(streamOf(newProvider(), minimalChatRequest)));

    expect(String(error)).toContain("sent a line over");
  });

  test("an oversized completion body fails the chat call", async () => {
    fetchMock = installFetchMock(() => new Response("x".repeat(17 * 1024 * 1024)));

    const error = await failureOf(() => newProvider().chat(minimalChatRequest));

    expect(String(error)).toContain("exceeds");
  });
});
