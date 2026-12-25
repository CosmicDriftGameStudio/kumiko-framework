// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// chat()-HTTP-contract tests via fetch-mock: endpoint resolution,
// Authorization handling, default max_tokens passthrough, and the
// bounded non-200 / wrapped network error paths.

import { afterEach, describe, expect, test } from "bun:test";
import type { ChatRequest } from "@cosmicdrift/kumiko-ai-foundation";
import { classifyProviderFailure, isUsageBearingError } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { withEnv, withEnvForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { UNPROFILED_MODEL_PROFILE } from "../model-profile.ts";
import {
  createOpenAICompatProvider,
  OpenAICompatMissingToolCallError,
  resolveChatCompletionsUrl,
} from "../openai-compat.ts";
import {
  type FetchMock,
  installFetchMock,
  minimalChatRequest,
  okCompletion,
} from "./mock-fetch.ts";

let fetchMock: FetchMock | null = null;
afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

async function chatError(provider: ReturnType<typeof createOpenAICompatProvider>): Promise<Error> {
  return provider.chat(minimalChatRequest).then(
    () => {
      throw new Error("expected chat() to reject");
    },
    (e: unknown) => {
      if (!(e instanceof Error)) throw new Error("expected an Error rejection");
      return e;
    },
  );
}

// 203.0.113.10 is TEST-NET-3 (RFC 5737) — reserved for documentation, never
// routable, and not in any range policy.ts blocks — so `external` egress
// accepts it as a literal IP with no DNS lookup involved.
const PUBLIC_IP_ENDPOINT = "https://203.0.113.10/v1";

useLoopbackEndpointOptIn();

describe("endpoint + policy resolution (pure)", () => {
  test("resolveChatCompletionsUrl() defaults to api.openai.com/v1", () => {
    expect(resolveChatCompletionsUrl()).toBe("https://api.openai.com/v1/chat/completions");
  });

  test("resolveChatCompletionsUrl() strips trailing slashes from a custom endpoint", () => {
    expect(resolveChatCompletionsUrl("http://localhost:11434/v1///")).toBe(
      "http://localhost:11434/v1/chat/completions",
    );
  });
});

describe("createOpenAICompatProvider — chat() HTTP contract", () => {
  test("a 200 response that cannot be mapped still carries the usage it reported", async () => {
    fetchMock = installFetchMock(() =>
      Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [{ id: "c1", function: { name: "t", arguments: "not json" } }],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 60, completion_tokens: 15 },
      }),
    );
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    const error = await chatError(provider);

    expect(error.message).toContain("non-JSON arguments");
    expect(isUsageBearingError(error) && error.usage).toEqual({
      inputTokens: 60,
      outputTokens: 15,
    });
  });

  test("sends Bearer + model + max_tokens", async () => {
    fetchMock = installFetchMock(() => okCompletion("the answer"));
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    const response = await provider.chat({ ...minimalChatRequest, maxTokens: 1234 });

    expect(response.text).toBe("the answer");
    const req = fetchMock.captured[0];
    expect(req?.url).toBe("https://203.0.113.10/v1/chat/completions");
    expect(req?.headers["authorization"]).toBe("Bearer sk-test");
    expect(req?.body).toMatchObject({ model: "gpt-4o", max_tokens: 1234 });
  });

  test("empty apiKey omits the Authorization header entirely", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    const provider = createOpenAICompatProvider({
      apiKey: "",
      model: "mistral",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    await provider.chat(minimalChatRequest);

    expect(fetchMock.captured[0]?.headers["authorization"]).toBeUndefined();
  });

  test("non-200 responses throw a bounded error carrying httpStatus + full body", async () => {
    fetchMock = installFetchMock(
      () => new Response("invalid api key", { status: 401, statusText: "Unauthorized" }),
    );
    const provider = createOpenAICompatProvider({
      apiKey: "sk-bad",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    const err = await chatError(provider);

    expect(err.message).toMatch(/HTTP 401/);
    expect(err.message).toMatch(/invalid api key/);
    expect(err).toMatchObject({ httpStatus: 401, body: "invalid api key" });
  });

  test("error bodies above 500 chars are truncated in the message but preserved on the error", async () => {
    const hugeBody = "x".repeat(600);
    fetchMock = installFetchMock(() => new Response(hugeBody, { status: 422 }));
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    const err = await chatError(provider);

    expect(err.message).toMatch(/…$/);
    expect(err.message.length).toBeLessThan(hugeBody.length);
    expect(err).toMatchObject({ httpStatus: 422, body: hugeBody });
  });

  test("a 200 response carrying an OpenRouter error envelope is reported as an error, not a TypeError", async () => {
    fetchMock = installFetchMock(
      () =>
        new Response(
          JSON.stringify({
            id: "gen-abc",
            error: {
              message: "openai/gpt-5.6-luna is temporarily rate-limited upstream",
              code: 429,
            },
          }),
          { status: 200 },
        ),
    );
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    const err = await chatError(provider);

    expect(err).not.toBeInstanceOf(TypeError);
    expect(err.message).toMatch(/rate-limited upstream/);
    expect(err).toMatchObject({ providerErrorCode: 429 });
  });

  test.each([
    { label: "an object", code: { nested: "x" } },
    { label: "an over-long string", code: "x".repeat(200) },
    { label: "a string with spaces", code: "rate limited" },
  ])("an error-envelope code that is $label is not attached to the error", async ({ code }) => {
    fetchMock = installFetchMock(() => Response.json({ error: { message: "upstream", code } }));
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    const err = await chatError(provider);

    expect(err.message).toMatch(/error envelope — upstream/);
    expect(err).not.toHaveProperty("providerErrorCode");
  });

  test("a malformed 200 response still carries the reported usage for metering", async () => {
    fetchMock = installFetchMock(() =>
      Response.json({ choices: [{}], usage: { prompt_tokens: 12, completion_tokens: 3 } }),
    );
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    const err = await chatError(provider);

    expect(err).toMatchObject({ usage: { inputTokens: 12, outputTokens: 3 } });
  });

  test("a 200 response missing choices and without an error envelope throws a clear error", async () => {
    fetchMock = installFetchMock(() => Response.json({ id: "gen-abc" }));
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    const err = await chatError(provider);

    expect(err).not.toBeInstanceOf(TypeError);
    expect(err.message).toMatch(/malformed response from .* — choices/);
  });

  test.each([{ choices: [{}] }, { choices: [null] }, { choices: [{ message: null }] }])(
    "a 200 response with a malformed choice %j throws a clear error, not a TypeError",
    async (body) => {
      fetchMock = installFetchMock(() => Response.json(body));
      const provider = createOpenAICompatProvider({
        apiKey: "sk-test",
        model: "gpt-4o",
        endpoint: PUBLIC_IP_ENDPOINT,
      });

      const err = await chatError(provider);

      expect(err).not.toBeInstanceOf(TypeError);
      expect(err.message).toMatch(/malformed response from/);
    },
  );

  test("network-level fetch failures are wrapped with the target URL + cause", async () => {
    fetchMock = installFetchMock(() => {
      throw new Error("ECONNREFUSED");
    });
    const provider = createOpenAICompatProvider({
      apiKey: "",
      model: "mistral",
      endpoint: "http://localhost:11434/v1",
    });

    const err = await chatError(provider);

    expect(err.message).toMatch(
      /request to http:\/\/localhost:11434\/v1\/chat\/completions failed/,
    );
    expect(err.cause).toBeInstanceOf(Error);
    expect((err.cause as Error).message).toMatch(/ECONNREFUSED/);
  });
});

describe("createOpenAICompatProvider — egress policy on the endpoint", () => {
  test("rejects a private-IP endpoint BEFORE any fetch is attempted", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    const provider = createOpenAICompatProvider({
      apiKey: "",
      model: "mistral",
      endpoint: "http://10.0.0.5:8080/v1",
    });

    const err = await chatError(provider);

    expect(fetchMock.captured).toHaveLength(0); // fetch must never have been called
    expect(err.cause).toBeInstanceOf(Error);
    expect((err.cause as Error).message).toMatch(/^egress: /);
  });

  test("rejects the cloud-metadata endpoint BEFORE any fetch is attempted", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: "http://169.254.169.254/latest",
    });

    const err = await chatError(provider);

    expect(fetchMock.captured).toHaveLength(0);
    expect(err.cause).toBeInstanceOf(Error);
    expect((err.cause as Error).message).toMatch(/^egress: /);
  });

  test("rejects an endpoint with embedded credentials BEFORE any fetch is attempted", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    const provider = createOpenAICompatProvider({
      apiKey: "secret",
      model: "gpt-4o",
      endpoint: "https://user:pass@203.0.113.10/v1",
    });
    const err = await chatError(provider);
    expect(fetchMock.captured).toHaveLength(0);
    expect(err.cause).toBeInstanceOf(Error);
    expect((err.cause as Error).message).toMatch(/credentials/i);
  });

  test("allows a localhost endpoint (local Ollama) through the guard", async () => {
    fetchMock = installFetchMock(() => okCompletion("local reply"));
    const provider = createOpenAICompatProvider({
      apiKey: "",
      model: "mistral",
      endpoint: "http://localhost:11434/v1",
    });

    const response = await provider.chat(minimalChatRequest);

    expect(response.text).toBe("local reply");
    expect(fetchMock.captured).toHaveLength(1);
  });

  // Pins an accepted risk documented on endpointEgressPolicy: `internal` follows
  // same-origin redirects (same scheme, host and port) and replays every
  // header (including Authorization) on each hop. A local Ollama/vLLM process redirecting to itself therefore
  // still receives the API key on the second hop — acceptable because that
  // process already holds it via the first request.
  test("same-origin redirect from a loopback endpoint replays the Authorization header", async () => {
    let hop = 0;
    fetchMock = installFetchMock(() => {
      hop += 1;
      if (hop === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: "http://localhost:11434/v1/chat/completions" },
        });
      }
      return okCompletion("redirected reply");
    });
    const provider = createOpenAICompatProvider({
      apiKey: "sk-local",
      model: "mistral",
      endpoint: "http://localhost:11434/v1",
    });

    const response = await provider.chat(minimalChatRequest);

    expect(response.text).toBe("redirected reply");
    expect(fetchMock.captured).toHaveLength(2);
    expect(fetchMock.captured[1]?.headers["authorization"]).toBe("Bearer sk-local");
  });
});

describe("createOpenAICompatProvider — forced tool_choice", () => {
  const forcedRequest: ChatRequest = {
    ...minimalChatRequest,
    tools: [{ name: "pick", description: "pick", inputSchema: { type: "object" } }],
    toolChoice: { type: "tool", name: "pick" },
  };
  const providerWith = (forcedToolChoice: boolean) =>
    createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
      capabilities: { ...UNPROFILED_MODEL_PROFILE.capabilities, forcedToolChoice },
    });

  test("a model that cannot force tool use gets tool_choice auto", async () => {
    fetchMock = installFetchMock(() =>
      Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [{ id: "c1", function: { name: "pick", arguments: "{}" } }],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );

    const response = await providerWith(false).chat(forcedRequest);

    expect(fetchMock.captured[0]?.body).toMatchObject({ tool_choice: "auto" });
    expect(response.toolCalls).toHaveLength(1);
  });

  test("a text-only answer to an emulated forced call fails with the spent usage", async () => {
    fetchMock = installFetchMock(() => okCompletion("no tool today"));

    const error = await providerWith(false)
      .chat(forcedRequest)
      .then(
        () => {
          throw new Error("expected chat() to reject");
        },
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(OpenAICompatMissingToolCallError);
    expect(isUsageBearingError(error) && error.usage).toEqual({
      inputTokens: 1,
      outputTokens: 1,
    });
  });

  test("a different tool than the picked one fails with the spent usage", async () => {
    fetchMock = installFetchMock(() =>
      Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [{ id: "c1", function: { name: "other", arguments: "{}" } }],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );

    const error = await providerWith(false)
      .chat({
        ...forcedRequest,
        tools: [
          ...(forcedRequest.tools ?? []),
          { name: "other", description: "other", inputSchema: { type: "object" } },
        ],
      })
      .then(
        () => {
          throw new Error("expected chat() to reject");
        },
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(OpenAICompatMissingToolCallError);
    expect(isUsageBearingError(error) && error.usage).toEqual({
      inputTokens: 1,
      outputTokens: 1,
    });
  });

  test("toolChoice any answered with text only fails with the spent usage", async () => {
    fetchMock = installFetchMock(() => okCompletion("no tool today"));

    const error = await providerWith(false)
      .chat({ ...forcedRequest, toolChoice: { type: "any" } })
      .then(
        () => {
          throw new Error("expected chat() to reject");
        },
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(OpenAICompatMissingToolCallError);
    expect(error instanceof OpenAICompatMissingToolCallError && error.toolChoice.type).toBe("any");
    expect(isUsageBearingError(error) && error.usage).toEqual({
      inputTokens: 1,
      outputTokens: 1,
    });
  });

  test("a model that can force tool use keeps the forced value and a text answer passes through", async () => {
    fetchMock = installFetchMock(() => okCompletion("text"));

    const response = await providerWith(true).chat(forcedRequest);

    expect(fetchMock.captured[0]?.body).toMatchObject({
      tool_choice: { type: "function", function: { name: "pick" } },
    });
    expect(response.text).toBe("text");
  });
});

// Speech and transcription bound their egress with AbortSignal.timeout; a chat call must
// too, or a provider that accepts the connection and never answers holds the turn forever.
describe("chat egress is bounded", () => {
  test("chat() hands fetch an abort signal", async () => {
    const original = globalThis.fetch;
    let sentSignal: AbortSignal | null | undefined;
    const capturing = async (_input: string | URL | Request, init?: RequestInit) => {
      sentSignal = init?.signal;
      return okCompletion();
    };
    globalThis.fetch = capturing as typeof fetch; // @cast-boundary global fetch swap for tests
    try {
      const provider = createOpenAICompatProvider({
        apiKey: "sk-test",
        model: "gpt-4o",
        endpoint: PUBLIC_IP_ENDPOINT,
      });
      await provider.chat(minimalChatRequest);
    } finally {
      globalThis.fetch = original;
    }
    expect(sentSignal).toBeInstanceOf(AbortSignal);
  });
});

describe("chat() retries transient server faults", () => {
  const provider = () =>
    createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "gpt-4o",
      endpoint: PUBLIC_IP_ENDPOINT,
    });
  const fault = (status: number, headers: Record<string, string>) =>
    new Response("fault", { status, headers });

  test("recovers from a 502 on the second attempt", async () => {
    let calls = 0;
    fetchMock = installFetchMock(() =>
      ++calls === 1 ? fault(502, { "retry-after-ms": "0" }) : okCompletion("recovered"),
    );

    const response = await provider().chat(minimalChatRequest);

    expect(response.text).toBe("recovered");
    expect(fetchMock.captured).toHaveLength(2);
  });

  test("gives up on a persistent 503 after the retry budget", async () => {
    fetchMock = installFetchMock(() => fault(503, { "retry-after-ms": "0" }));

    const err = await chatError(provider());

    expect(err).toMatchObject({ httpStatus: 503 });
    expect(fetchMock.captured).toHaveLength(3);
  });

  test("does not retry a 429 and keeps its wait", async () => {
    fetchMock = installFetchMock(() => fault(429, { "retry-after": "7" }));

    const err = await chatError(provider());

    expect(fetchMock.captured).toHaveLength(1);
    expect(classifyProviderFailure(err)).toEqual({
      failureClass: "rate_limited",
      retryAfterSeconds: 7,
    });
  });

  test("a streaming call on a 500 is not retried", async () => {
    fetchMock = installFetchMock(() => fault(500, { "retry-after-ms": "0" }));
    const stream = provider().chatStream?.(minimalChatRequest);
    if (stream === undefined) throw new Error("provider has no chatStream");

    await expect(
      (async () => {
        for await (const _delta of stream);
      })(),
    ).rejects.toMatchObject({ httpStatus: 500 });
    expect(fetchMock.captured).toHaveLength(1);
  });
});

describe("token limit field toward OpenAI", () => {
  // Allow-listing the origin skips the DNS check, so no lookup is needed here.
  withEnvForEachTest({ KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS: "https://api.openai.com:443" });

  test("an unprofiled model on the default address gets max_completion_tokens", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    const provider = createOpenAICompatProvider({ apiKey: "sk-test", model: "o3" });

    await provider.chat({ ...minimalChatRequest, maxTokens: 100 });

    expect(fetchMock.captured[0]?.body).toMatchObject({ max_completion_tokens: 100 });
    expect(fetchMock.captured[0]?.body).not.toHaveProperty("max_tokens");
  });

  test("a regional OpenAI host gets max_completion_tokens too", async () => {
    await withEnv(
      { KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS: "https://eu.api.openai.com:443" },
      async () => {
        fetchMock = installFetchMock(() => okCompletion());
        const provider = createOpenAICompatProvider({
          apiKey: "sk-test",
          model: "o3",
          endpoint: "https://eu.api.openai.com/v1",
        });

        await provider.chat({ ...minimalChatRequest, maxTokens: 100 });

        expect(fetchMock.captured[0]?.body).toMatchObject({ max_completion_tokens: 100 });
      },
    );
  });
});
