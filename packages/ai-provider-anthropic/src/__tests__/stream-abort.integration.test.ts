// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A consumer that walks away mid-stream must cut the HTTP request to the
// provider (or it keeps generating tokens nobody reads) and the tokens spent
// so far are booked. Real dispatch through the ai-foundation chokepoint, with
// the Anthropic SDK talking to a real local SSE server.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  type ChatStreamDelta,
  createAiFoundationFeature,
  createLLMProviderForTenant,
  currentIsoWeekStartIso,
  PLATFORM_TOKENS_CAP_NAME,
} from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import {
  CapCounterQueries,
  createCapCounterFeature,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAnthropicProvider } from "../anthropic.ts";
import { aiProviderAnthropicFeature } from "../feature.ts";

const CHAT_REQUEST = { cacheable: [], messages: [{ role: "user" as const, content: "hi" }] };
const PLATFORM_KEY = "sk-ant-platform-key";
const FORTY_CHARS = "0123456789012345678901234567890123456789";

const probeFeature = defineFeature("test-anthropic-stream-probe", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "stream-collect",
    schema: z.object({ breakAfterFirstText: z.boolean().optional() }),
    handler: async (event, ctx) => {
      const provider = await createLLMProviderForTenant(ctx, ctx.user.tenantId);
      const kinds: string[] = [];
      for await (const delta of provider.chatStream?.(CHAT_REQUEST) ?? []) {
        kinds.push(delta.kind);
        if (event.payload.breakAfterFirstText && delta.kind === "text") break;
      }
      return { isSuccess: true as const, data: { kinds } };
    },
    access: { roles: ["User"] },
  });
});

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const messageStart = sse("message_start", {
  type: "message_start",
  message: {
    id: "msg-stream",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: {
      input_tokens: 40,
      output_tokens: 1,
      cache_creation_input_tokens: 3,
      cache_read_input_tokens: 5,
    },
  },
});
const blockStart = sse("content_block_start", {
  type: "content_block_start",
  index: 0,
  content_block: { type: "text", text: "" },
});
const textDelta = (text: string) =>
  sse("content_block_delta", {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text },
  });
const tail = [
  sse("content_block_stop", { type: "content_block_stop", index: 0 }),
  sse("message_delta", {
    type: "message_delta",
    delta: { stop_reason: "end_turn", stop_sequence: null },
    usage: { output_tokens: 25 },
  }),
  sse("message_stop", { type: "message_stop" }),
];

// "hang" sends the first text and then keeps the response open until the
// client goes away; "complete" sends a whole message.
function startSseServer(mode: { current: "hang" | "complete" }) {
  let onAbort: () => void = () => {};
  const state = {
    aborted: new Promise<void>((resolve) => {
      onAbort = resolve;
    }),
    abortCount: 0,
  };
  const encoder = new TextEncoder();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(messageStart + blockStart + textDelta(FORTY_CHARS)));
          if (mode.current === "complete") {
            controller.enqueue(encoder.encode(tail.join("")));
            controller.close();
          }
        },
        cancel() {
          state.abortCount++;
          onAbort();
        },
      });
      request.signal.addEventListener("abort", () => {
        if (mode.current === "hang") onAbort();
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { state, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

const mode: { current: "hang" | "complete" } = { current: "hang" };
let server: ReturnType<typeof startSseServer>;
let stack: TestStack;
const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

async function bookedTokens(n: number): Promise<number | null> {
  const row = await stack.http.queryOk<{ value: number } | null>(
    CapCounterQueries.getCounter,
    { capName: PLATFORM_TOKENS_CAP_NAME, periodStartIso: currentIsoWeekStartIso() },
    adminOf(n),
  );
  return row === null ? null : row.value;
}

useLoopbackEndpointOptIn();

beforeAll(async () => {
  server = startSseServer(mode);
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature({
        resolvePlatformTokenBudget: () => ({
          limit: 50_000,
          periodStartIso: currentIsoWeekStartIso(),
          profile: "burstable",
        }),
      }),
      aiProviderAnthropicFeature,
      probeFeature,
    ],
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
  const setSystem = (key: string, value: string) =>
    stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, TestUsers.systemAdmin);
  await setSystem("ai-foundation:config:text-connection", "platform:anthropic");
  await setSystem("ai-foundation:config:platform-anthropic-api-key", PLATFORM_KEY);
  await setSystem("ai-foundation:config:platform-anthropic-endpoint", server.url);
});

afterAll(async () => {
  server.stop();
  await stack.cleanup();
});

afterEach(() => {
  mode.current = "hang";
});

describe("anthropic streaming — abandoned stream", () => {
  test("breaking after the first text cuts the request and books the reported input plus estimated output", async () => {
    mode.current = "hang";
    const data = await stack.http.writeOk<{ kinds: string[] }>(
      "test-anthropic-stream-probe:write:stream-collect",
      { breakAfterFirstText: true },
      userOf(1),
    );
    expect(data.kinds).toEqual(["text"]);
    await server.state.aborted;
    // input 40 + cache creation 3 (billable) + output max(reported 1, 40 chars / 4 = 10)
    expect(await bookedTokens(1)).toBe(53);
  });
});

describe("anthropic streaming — completed stream", () => {
  test("emits cumulative usage deltas with the message_start fields kept, and is not aborted", async () => {
    mode.current = "complete";
    const before = server.state.abortCount;
    const provider = createAnthropicProvider({ apiKey: PLATFORM_KEY, baseURL: server.url });
    const deltas: ChatStreamDelta[] = [];
    for await (const delta of provider.chatStream?.(CHAT_REQUEST) ?? []) deltas.push(delta);

    expect(deltas.filter((d) => d.kind === "usage")).toEqual([
      {
        kind: "usage",
        usage: {
          inputTokens: 40,
          outputTokens: 1,
          cacheCreationInputTokens: 3,
          cacheReadInputTokens: 5,
        },
      },
      {
        kind: "usage",
        usage: {
          inputTokens: 40,
          outputTokens: 25,
          cacheCreationInputTokens: 3,
          cacheReadInputTokens: 5,
        },
      },
    ]);
    expect(deltas.at(-1)?.kind).toBe("done");
    expect(server.state.abortCount).toBe(before);
  });

  test("through the chokepoint the consumer sees no usage delta and the final usage is booked", async () => {
    mode.current = "complete";
    const data = await stack.http.writeOk<{ kinds: string[] }>(
      "test-anthropic-stream-probe:write:stream-collect",
      {},
      userOf(2),
    );
    expect(data.kinds).toEqual(["text", "done"]);
    // input 40 + cache creation 3 + output 25
    expect(await bookedTokens(2)).toBe(68);
  });
});
