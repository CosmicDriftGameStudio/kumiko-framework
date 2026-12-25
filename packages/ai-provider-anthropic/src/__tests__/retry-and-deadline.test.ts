// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Streaming turns never retry; chat() retries only 529/5xx/connection drops, never a timeout or 429,
// with a capped wait.
// Real local server, real Anthropic SDK.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { classifyProviderFailure } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createAnthropicProvider } from "../anthropic.ts";

const CHAT_REQUEST = { cacheable: [], messages: [{ role: "user" as const, content: "hi" }] };

type Behavior =
  | {
      readonly kind: "status";
      readonly status: number;
      readonly retryAfter?: string;
      readonly succeedFromRequest?: number;
    }
  | { readonly kind: "hang" };

const OK_MESSAGE = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-test",
  content: [{ type: "text", text: "recovered" }],
  stop_reason: "end_turn",
  usage: { input_tokens: 1, output_tokens: 1 },
};
const CHAT_RETRIES = 2;

let behavior: Behavior = { kind: "hang" };
let requestCount = 0;
let server: ReturnType<typeof Bun.serve>;

useLoopbackEndpointOptIn();

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => {
      requestCount++;
      if (behavior.kind === "hang") return new Promise<Response>(() => {});
      if (
        behavior.succeedFromRequest !== undefined &&
        requestCount >= behavior.succeedFromRequest
      ) {
        return Response.json(OK_MESSAGE);
      }
      return Response.json(
        { type: "error", error: { type: "api_error", message: "fault" } },
        {
          status: behavior.status,
          // retry-after-ms wins in the SDK: retries run at once instead of sleeping through the test.
          headers: {
            "retry-after-ms": "0",
            ...(behavior.retryAfter !== undefined && { "retry-after": behavior.retryAfter }),
          },
        },
      );
    },
  });
});

afterAll(() => {
  server.stop(true);
});

beforeEach(() => {
  requestCount = 0;
});

function providerFor(timeoutMs?: number) {
  return createAnthropicProvider({
    apiKey: "sk-ant-test",
    baseURL: `http://127.0.0.1:${server.port}`,
    ...(timeoutMs !== undefined && { timeoutMs }),
  });
}

async function chatFailure(timeoutMs?: number): Promise<unknown> {
  return providerFor(timeoutMs)
    .chat(CHAT_REQUEST)
    .then(
      () => {
        throw new Error("expected chat() to reject");
      },
      (error: unknown) => error,
    );
}

async function streamFailure(): Promise<unknown> {
  const stream = providerFor().chatStream?.(CHAT_REQUEST);
  if (stream === undefined) throw new Error("provider has no chatStream");
  try {
    for await (const _delta of stream);
  } catch (error) {
    return error;
  }
  throw new Error("expected chatStream() to reject");
}

describe("anthropic provider retries", () => {
  test("a streaming turn is not retried and carries the 429 wait", async () => {
    behavior = { kind: "status", status: 429, retryAfter: "7" };
    const failure = classifyProviderFailure(await streamFailure());
    expect(failure).toEqual({ failureClass: "rate_limited", retryAfterSeconds: 7 });
    expect(requestCount).toBe(1);
  });

  test("a streaming turn on a 529 is not retried", async () => {
    behavior = { kind: "status", status: 529 };
    expect(classifyProviderFailure(await streamFailure()).failureClass).toBe("unavailable");
    expect(requestCount).toBe(1);
  });

  test.each([529, 503])("chat() recovers from a %p within its retry budget", async (status) => {
    behavior = { kind: "status", status, succeedFromRequest: 2 };
    const response = await providerFor().chat(CHAT_REQUEST);
    expect(response.text).toBe("recovered");
    expect(requestCount).toBe(2);
  });

  test.each([529, 500])(
    "chat() gives up on a persistent %p after its retry budget",
    async (status) => {
      behavior = { kind: "status", status };
      expect(classifyProviderFailure(await chatFailure()).failureClass).toBe("unavailable");
      expect(requestCount).toBe(1 + CHAT_RETRIES);
    },
  );

  test("a chat() response that never comes is cut by one deadline, without a retry", async () => {
    behavior = { kind: "hang" };
    expect(classifyProviderFailure(await chatFailure(200)).failureClass).toBe("timeout");
    expect(requestCount).toBe(1);
  });

  test("chat() does not retry a 429", async () => {
    behavior = { kind: "status", status: 429, retryAfter: "7" };
    expect(classifyProviderFailure(await chatFailure())).toEqual({
      failureClass: "rate_limited",
      retryAfterSeconds: 7,
    });
    expect(requestCount).toBe(1);
  });
});
