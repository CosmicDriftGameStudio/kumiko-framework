// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A provider that accepts the connection and never answers is cut by config.timeoutMs.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { classifyProviderFailure } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createOpenAICompatProvider } from "../openai-compat.ts";
import { type FetchMock, installFetchMock, minimalChatRequest } from "./mock-fetch.ts";

let server: ReturnType<typeof Bun.serve>;

useLoopbackEndpointOptIn();

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Promise<Response>(() => {}),
  });
});

afterAll(() => {
  server.stop(true);
});

let fetchMock: FetchMock | undefined;
afterEach(() => fetchMock?.restore());

describe("openai-compat chat deadline", () => {
  test("a tarpit endpoint is classified as timeout after timeoutMs", async () => {
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: `http://127.0.0.1:${server.port}/v1`,
      timeoutMs: 200,
    });
    const error = await provider.chat(minimalChatRequest).then(
      () => {
        throw new Error("expected chat() to reject");
      },
      (e: unknown) => e,
    );
    expect(classifyProviderFailure(error).failureClass).toBe("timeout");
  });

  test("a deadline in the middle of an SSE line is classified as timeout, not as a bad event", async () => {
    // A fetch whose body ignores the abort signal, so only the stream reader's own cancel ends the read.
    fetchMock = installFetchMock(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hal'),
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    );
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: "https://203.0.113.10/v1",
      timeoutMs: 200,
    });
    const { chatStream } = provider;
    if (!chatStream) throw new Error("openai-compat must stream");
    const drain = async () => {
      for await (const _event of chatStream(minimalChatRequest)) {
        // events are irrelevant, the stream has to end in the deadline error
      }
    };

    const error = await drain().then(
      () => {
        throw new Error("expected chatStream() to reject");
      },
      (e: unknown) => e,
    );

    expect(classifyProviderFailure(error).failureClass).toBe("timeout");
  });
});
