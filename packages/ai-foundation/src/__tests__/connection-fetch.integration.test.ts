// A fetch bound to the standard-model connection: it reaches the connection's endpoint with the
// connection's key, keeps the key out of the returned object, carries the connection's provider
// routing and refuses metered platform connections. Real HTTP stack plus a local server standing in
// for the provider.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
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
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createConnectionFetchForTenant } from "../connections/connection-fetch.ts";
import { type AiFoundationFeatureOptions, createAiFoundationFeature } from "../feature.ts";
import type { AiCallsQueryResult } from "../providers/query-ai-calls.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { useLoopbackEndpointOptIn } from "../testing.ts";
import { AI_CAPABILITIES } from "../web.ts";
import {
  adminOf,
  CREATE,
  platformEndpointQn,
  platformKeyQn,
  setSystem,
  TEXT_CONNECTION_QN,
} from "./wiring-test-stack.ts";

const TENANT_KEY = "sk-tenant-secret";
const PLATFORM_KEY = "sk-platform-secret";
const BODY = JSON.stringify({ model: "some-model", hello: "world" });
const FETCH = "test-connection-fetch:write:fetch";
const IMAGE_CONNECTION_QN = "ai-foundation:config:image-connection";

const USAGE_JSON = {
  model: "responded-model",
  usage: {
    prompt_tokens: 100,
    completion_tokens: 20,
    prompt_tokens_details: { cached_tokens: 40 },
    cost: 0.0123,
  },
};
const BAD_USAGE_JSON = {
  model: "responded-model",
  usage: { prompt_tokens: 10, completion_tokens: -5, cost: -1 },
};
const FIRST_SSE_CHUNK = `data: ${JSON.stringify({
  model: "stream-model",
  choices: [{ delta: { content: "a" } }],
  usage: { prompt_tokens: 4, completion_tokens: 1 },
})}\n\n`;
const SSE_BODY = [
  `data: ${JSON.stringify({ model: "stream-model", choices: [{ delta: { content: "a" } }] })}\n\n`,
  `data: ${JSON.stringify({ choices: [{ delta: { content: "b" } }] })}\r\n\r\n`,
  `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 3, cost: 0.5 } })}\n\n`,
  "data: [DONE]\n\n",
].join("");
const NDJSON_BODY = `${JSON.stringify({ response: "a" })}\n${JSON.stringify({ response: "b", done: true })}\n`;
const AI_CALLS_QN = "ai-foundation:query:ai-calls";
const AI_CALLS_PROJECTION_CONSUMER = "ai-foundation:projection:ai-calls";

type Seen = { url: string; authorization: string | null; body: string };
const seen: Seen[] = [];
const seenRequests: { method: string; contentLength: string | null }[] = [];

const capabilityEnum = z.enum(AI_CAPABILITIES);

// Reads the body to its end, or cancels after the first chunk; a body that breaks on the way
// is reported instead of thrown.
async function readBodyOf(response: Response, cancelAfterFirstChunk: boolean) {
  const reader = response.body?.getReader();
  if (reader === undefined) return { text: "", streamFailed: false };
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (cancelAfterFirstChunk) {
        await reader.cancel();
        break;
      }
    }
  } catch {
    // skip: the probe reports that the stream broke
    return { text, streamFailed: true };
  }
  return { text, streamFailed: false };
}

const fetchProbeFeature = defineFeature("test-connection-fetch", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "fetch",
    schema: z.object({
      capability: capabilityEnum,
      body: z.string().default(BODY),
      path: z.string().default("/chat/completions"),
      method: z.enum(["POST", "GET"]).default("POST"),
      headers: z.record(z.string(), z.string()).default({}),
      cancelAfterFirstChunk: z.boolean().default(false),
      abortBeforeResponse: z.boolean().default(false),
    }),
    handler: async (event, ctx) => {
      const bound = await createConnectionFetchForTenant(
        ctx,
        ctx.user.tenantId,
        event.payload.capability,
      );
      const response = await bound.fetch(event.payload.path, {
        method: event.payload.method,
        headers: { "content-type": "application/json", ...event.payload.headers },
        ...(event.payload.method === "POST" && { body: event.payload.body }),
        ...(event.payload.abortBeforeResponse && { signal: AbortSignal.abort() }),
      });
      const { text, streamFailed } = await readBodyOf(
        response,
        event.payload.cancelAfterFirstChunk,
      );
      return {
        isSuccess: true as const,
        data: {
          connectionId: bound.connectionId,
          model: bound.model ?? null,
          status: response.status,
          text,
          streamFailed,
          serialized: JSON.stringify(bound),
          values: Object.values(bound).filter((value) => typeof value === "string"),
        },
      };
    },
    access: { roles: ["User", "TenantAdmin"] },
  });
});

type FetchResult = {
  connectionId: string;
  model: string | null;
  status: number;
  text: string;
  streamFailed: boolean;
  serialized: string;
  values: string[];
};

let stack: TestStack;
let euStack: TestStack;
let server: ReturnType<typeof Bun.serve>;
let endpoint: string;

const reasonOf = (details: unknown) => z.looseObject({ reason: z.string() }).parse(details).reason;
const callAs = (tenantN: number, capability: z.infer<typeof capabilityEnum>) =>
  stack.http.writeOk<FetchResult>(FETCH, { capability }, adminOf(tenantN));

async function ownConnection(
  on: TestStack,
  tenantN: number,
  extra: {
    readonly requireEuZdr?: boolean;
    readonly endpoint?: string | undefined;
    readonly kind?: "openai" | "openai-compatible";
    readonly apiKey?: string | undefined;
  } = {},
): Promise<string> {
  const created = await on.http.writeOk<{ id: string }>(
    CREATE,
    { name: "Own", kind: "openai-compatible", endpoint, apiKey: TENANT_KEY, ...extra },
    adminOf(tenantN),
  );
  return created.id;
}

const setTenantConfig = (on: TestStack, tenantN: number, key: string, value: string) =>
  on.http.writeOk(ConfigHandlers.set, { key, value }, adminOf(tenantN));

async function setUpTextConnection(on: TestStack, tenantN: number): Promise<string> {
  const id = await ownConnection(on, tenantN);
  await setTenantConfig(on, tenantN, TEXT_CONNECTION_QN, id);
  return id;
}

useLoopbackEndpointOptIn();

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      seen.push({
        url: new URL(request.url).pathname,
        authorization: request.headers.get("authorization"),
        body: await request.text(),
      });
      seenRequests.push({
        method: request.method,
        contentLength: request.headers.get("content-length"),
      });
      const path = new URL(request.url).pathname;
      if (path.endsWith("/usage-json")) return Response.json(USAGE_JSON);
      if (path.endsWith("/bad-usage-json")) return Response.json(BAD_USAGE_JSON);
      if (path.endsWith("/sse")) {
        return new Response(SSE_BODY, { headers: { "content-type": "text/event-stream" } });
      }
      if (path.endsWith("/done-then-hanging-sse")) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(SSE_BODY));
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (path.endsWith("/hanging-sse")) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(FIRST_SSE_CHUNK));
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (path.endsWith("/broken-sse")) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(FIRST_SSE_CHUNK));
            },
            async pull(controller) {
              // lets the response head and the first chunk leave before the connection breaks
              await Bun.sleep(30);
              controller.error(new Error("connection lost"));
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (path.endsWith("/ndjson")) {
        return new Response(NDJSON_BODY, { headers: { "content-type": "application/x-ndjson" } });
      }
      if (path.endsWith("/images")) {
        return Response.json({ data: [{ b64_json: "AAAA" }], usage: { cost: 0.04 } });
      }
      if (path.endsWith("/rate-limited"))
        return Response.json({ error: "slow down" }, { status: 429 });
      return Response.json({ ok: true });
    },
  });
  endpoint = `http://127.0.0.1:${server.port}/v1`;
  const euZdrEndpoints = [new URL(endpoint).origin];
  stack = await buildStack({ euZdrEndpoints });
  euStack = await buildStack({ enforceEuZdr: true, euZdrEndpoints });
});

afterAll(async () => {
  await server.stop(true);
  await stack.cleanup();
  await euStack.cleanup();
});

function buildStack(foundation: AiFoundationFeatureOptions): Promise<TestStack> {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  return setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature(foundation),
      fetchProbeFeature,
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
}

const sentProvider = () =>
  z.looseObject({ provider: z.unknown() }).parse(JSON.parse(seen[0]?.body ?? "null")).provider;

describe("createConnectionFetchForTenant", () => {
  test("a tenant's standard connection receives the call with its key and the body", async () => {
    const id = await ownConnection(stack, 1);
    await setTenantConfig(stack, 1, TEXT_CONNECTION_QN, id);
    seen.length = 0;

    const result = await callAs(1, "text");

    expect(result.status).toBe(200);
    expect(result.connectionId).toBe(id);
    expect(seen).toEqual([
      { url: "/v1/chat/completions", authorization: `Bearer ${TENANT_KEY}`, body: BODY },
    ]);
  });

  test("the returned object carries no key", async () => {
    await setUpTextConnection(stack, 15);
    const result = await callAs(15, "text");
    expect(result.serialized).not.toContain(TENANT_KEY);
    expect(result.values.join("|")).not.toContain(TENANT_KEY);
  });

  test("image without its own connection runs on the text connection", async () => {
    const textId = await setUpTextConnection(stack, 16);
    seen.length = 0;
    const result = await callAs(16, "image");
    expect(result.connectionId).toBe(textId);
    expect(seen[0]?.authorization).toBe(`Bearer ${TENANT_KEY}`);
  });

  test("an own image connection wins over the text one", async () => {
    const id = await ownConnection(stack, 3);
    await setTenantConfig(stack, 3, IMAGE_CONNECTION_QN, id);
    seen.length = 0;
    const result = await callAs(3, "image");
    expect(result.connectionId).toBe(id);
    expect(seen[0]?.authorization).toBe(`Bearer ${TENANT_KEY}`);
  });

  test("without a standard connection the call is refused as not configured", async () => {
    seen.length = 0;
    const err = await stack.http.writeErr(FETCH, { capability: "text" }, adminOf(5));
    expect(err.i18nKey).toContain("unconfigured");
    expect(seen).toEqual([]);
  });

  test("an OpenAI connection is refused before any call", async () => {
    const id = await ownConnection(stack, 13, {
      kind: "openai",
      endpoint: undefined,
    });
    await setTenantConfig(stack, 13, TEXT_CONNECTION_QN, id);
    seen.length = 0;

    const err = await stack.http.writeErr(FETCH, { capability: "text" }, adminOf(13));

    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(
      AiFoundationReasons.connectionFetchNeedsCompatibleConnection,
    );
    expect(seen).toEqual([]);
  });

  test("a compatible connection without a key is called without an Authorization header", async () => {
    const id = await ownConnection(stack, 14, { apiKey: undefined });
    await setTenantConfig(stack, 14, TEXT_CONNECTION_QN, id);
    seen.length = 0;

    const result = await callAs(14, "text");

    expect(result.status).toBe(200);
    expect(seen).toEqual([{ url: "/v1/chat/completions", authorization: null, body: BODY }]);
  });

  test("a platform slot as standard connection is refused before any call", async () => {
    await setSystem(stack, platformKeyQn("openrouter"), PLATFORM_KEY);
    await setSystem(stack, platformEndpointQn("openrouter"), endpoint);
    await setSystem(stack, TEXT_CONNECTION_QN, "platform:openrouter");
    seen.length = 0;

    try {
      const err = await stack.http.writeErr(FETCH, { capability: "text" }, adminOf(6));

      expect(err.httpStatus).toBe(422);
      expect(reasonOf(err.details)).toBe(AiFoundationReasons.connectionFetchNeedsTenantConnection);
      expect(JSON.stringify(err)).not.toContain(PLATFORM_KEY);
      expect(seen).toEqual([]);
    } finally {
      await stack.http.writeOk(
        ConfigHandlers.reset,
        { key: TEXT_CONNECTION_QN, scope: "system" },
        TestUsers.systemAdmin,
      );
    }
  });
});

describe("every call is recorded as an ai-call", () => {
  const requestBody = JSON.stringify({
    model: "asked-model",
    messages: [{ content: "secret prompt" }],
  });

  async function recordedCalls(tenantN: number) {
    await drainEventConsumers(stack, [AI_CALLS_PROJECTION_CONSUMER]);
    const from = new Date(Date.now() - 5 * 60_000).toISOString();
    const to = new Date(Date.now() + 5 * 60_000).toISOString();
    return stack.http.queryOk<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, adminOf(tenantN));
  }

  async function callRecorded(
    tenantN: number,
    path: string,
    extra: { cancelAfterFirstChunk?: boolean } = {},
  ) {
    const id = await setUpTextConnection(stack, tenantN);
    const result = await stack.http.writeOk<FetchResult>(
      FETCH,
      { capability: "text", path, body: requestBody, ...extra },
      adminOf(tenantN),
    );
    return { id, result, calls: await recordedCalls(tenantN) };
  }

  test("a JSON answer with usage and cost lands with model, tokens and reported cost", async () => {
    const { id, calls } = await callRecorded(20, "/chat/usage-json");
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({
      handlerName: "ai-foundation:connection-fetch",
      providerId: id,
      requestedModel: "asked-model",
      respondedModel: "responded-model",
      stopReason: "end_turn",
      usage: { inputTokens: 60, outputTokens: 20, cacheReadInputTokens: 40 },
      reportedCostUsd: 0.0123,
      costUsd: 0.0123,
    });
    expect(JSON.stringify(calls)).not.toContain("secret prompt");
  });

  test("an ndjson answer reaches the caller unchanged and is recorded without usage", async () => {
    const { result, calls } = await callRecorded(24, "/chat/ndjson");
    expect(result.text).toBe(NDJSON_BODY);
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]?.usage).toBeUndefined();
    expect(calls.rows[0]).toMatchObject({ requestedModel: "asked-model", stopReason: "end_turn" });
  });

  test("an image answer with a cost but no tokens is a priced row, not a malformed payload", async () => {
    const { calls } = await callRecorded(23, "/images");
    expect(calls.aggregate.malformedPayloadCount).toBe(0);
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]?.usage).toBeUndefined();
    expect(calls.rows[0]).toMatchObject({ reportedCostUsd: 0.04, costUsd: 0.04 });
  });

  test("an event stream reaches the caller byte for byte and records the last usage", async () => {
    const { result, calls } = await callRecorded(21, "/chat/sse");
    expect(result.text).toBe(SSE_BODY);
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({
      requestedModel: "asked-model",
      respondedModel: "stream-model",
      stopReason: "end_turn",
      streamed: true,
      usage: { inputTokens: 7, outputTokens: 3 },
      reportedCostUsd: 0.5,
    });
  });

  test("an invalid usage field is dropped on its own, the rest of the report stays", async () => {
    const { calls } = await callRecorded(30, "/chat/bad-usage-json");
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({
      respondedModel: "responded-model",
      stopReason: "end_turn",
      usage: { inputTokens: 10, outputTokens: 0 },
    });
    expect(calls.rows[0]?.reportedCostUsd).toBeUndefined();
  });

  test("an event stream the caller cancels after the first chunk is recorded once as aborted", async () => {
    const { result, calls } = await callRecorded(31, "/chat/hanging-sse", {
      cancelAfterFirstChunk: true,
    });
    expect(result.streamFailed).toBe(false);
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({
      stopReason: "aborted",
      streamed: true,
      respondedModel: "stream-model",
    });
  });

  test("an event stream cancelled after [DONE] is recorded as complete", async () => {
    const { calls } = await callRecorded(35, "/chat/done-then-hanging-sse", {
      cancelAfterFirstChunk: true,
    });
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({ stopReason: "end_turn", streamed: true });
  });

  test("an event stream that breaks midway is recorded as an error", async () => {
    const { result, calls } = await callRecorded(32, "/chat/broken-sse");
    expect(result.streamFailed).toBe(true);
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({ stopReason: "error", requestedModel: "asked-model" });
  });

  test("a network error before any response is recorded as an error", async () => {
    const closed = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const closedEndpoint = `http://127.0.0.1:${closed.port}/v1`;
    await closed.stop(true);
    const id = await ownConnection(stack, 33, { endpoint: closedEndpoint });
    await setTenantConfig(stack, 33, TEXT_CONNECTION_QN, id);

    await stack.http.writeErr(
      FETCH,
      { capability: "text", path: "/chat/completions", body: requestBody },
      adminOf(33),
    );

    const calls = await recordedCalls(33);
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({ stopReason: "error", requestedModel: "asked-model" });
  });

  test("a call aborted before the response is recorded as aborted", async () => {
    await setUpTextConnection(stack, 34);

    await stack.http.writeErr(
      FETCH,
      { capability: "text", body: requestBody, abortBeforeResponse: true },
      adminOf(34),
    );

    const calls = await recordedCalls(34);
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({ stopReason: "aborted", requestedModel: "asked-model" });
  });

  test("a 4xx answer is recorded as an error with its status", async () => {
    const { result, calls } = await callRecorded(22, "/chat/rate-limited");
    expect(result.status).toBe(429);
    expect(calls.rows).toHaveLength(1);
    expect(calls.rows[0]).toMatchObject({ stopReason: "error", requestedModel: "asked-model" });
  });
});

describe("the request path stays below the endpoint", () => {
  test.each(["@evil.example/x", "//evil.example/x", "https://evil.example/x"])(
    "path %s is refused before any call",
    async (path) => {
      const id = await ownConnection(stack, 11, { endpoint: `http://127.0.0.1:${server.port}` });
      await setTenantConfig(stack, 11, TEXT_CONNECTION_QN, id);
      seen.length = 0;
      const err = await stack.http.writeErr(FETCH, { capability: "text", path }, adminOf(11));
      expect(err.httpStatus).toBe(422);
      expect(reasonOf(err.details)).toBe(AiFoundationReasons.connectionFetchPathOutsideEndpoint);
      expect(JSON.stringify(err)).not.toContain(TENANT_KEY);
      expect(seen).toEqual([]);
    },
  );

  test("a normal path below an endpoint with a path goes through", async () => {
    const id = await ownConnection(stack, 12, { endpoint: `${endpoint}/api/v1/` });
    await setTenantConfig(stack, 12, TEXT_CONNECTION_QN, id);
    seen.length = 0;
    await stack.http.writeOk(FETCH, { capability: "text" }, adminOf(12));
    expect(seen.map((call) => call.url)).toEqual(["/v1/api/v1/chat/completions"]);
  });
});

describe("provider routing of a tenant connection", () => {
  async function bodyOnRoutedConnection(on: TestStack, tenantN: number, body: string) {
    const id = await ownConnection(on, tenantN, on === stack ? { requireEuZdr: true } : {});
    await setTenantConfig(on, tenantN, TEXT_CONNECTION_QN, id);
    seen.length = 0;
    return on.http.writeOk(FETCH, { capability: "text", body }, adminOf(tenantN));
  }

  test.each([
    ["a connection marked EU only + ZDR", () => stack, 7],
    ["an app that enforces EU/ZDR", () => euStack, 8],
  ])("%s sends zdr and data_collection deny", async (_name, stackOf, tenantN) => {
    await bodyOnRoutedConnection(stackOf(), tenantN, JSON.stringify({ model: "m" }));
    expect(sentProvider()).toEqual({ zdr: true, data_collection: "deny" });
  });

  test("a body asking for data_collection allow is overridden, other provider fields stay", async () => {
    await bodyOnRoutedConnection(
      euStack,
      9,
      JSON.stringify({ model: "m", provider: { data_collection: "allow", order: ["x"] } }),
    );
    expect(sentProvider()).toEqual({ order: ["x"], zdr: true, data_collection: "deny" });
  });

  test("a GET without a body goes through on an EU/ZDR connection, without provider", async () => {
    const id = await ownConnection(euStack, 17);
    await setTenantConfig(euStack, 17, TEXT_CONNECTION_QN, id);
    seen.length = 0;
    seenRequests.length = 0;

    const result = await euStack.http.writeOk<FetchResult>(
      FETCH,
      { capability: "text", method: "GET", path: "/jobs/1" },
      adminOf(17),
    );

    expect(result.status).toBe(200);
    expect(seenRequests.map((request) => request.method)).toEqual(["GET"]);
    expect(seen[0]?.body).toBe("");
  });

  test("a rewritten body does not keep the caller's content-length", async () => {
    seenRequests.length = 0;
    await bodyOnRoutedConnection(euStack, 18, JSON.stringify({ model: "m" }));
    const staleContentLength = "5";
    const sentBody = seen[0]?.body ?? "";
    expect(sentBody).toContain("data_collection");

    seen.length = 0;
    seenRequests.length = 0;
    await euStack.http.writeOk(
      FETCH,
      {
        capability: "text",
        body: JSON.stringify({ model: "m" }),
        headers: { "content-length": staleContentLength },
      },
      adminOf(18),
    );
    expect(seen[0]?.body).toBe(sentBody);
    expect(seenRequests[0]?.contentLength).toBe(String(Buffer.byteLength(sentBody)));
  });

  test("a body that is no JSON object is refused and nothing is sent", async () => {
    const id = await ownConnection(euStack, 10);
    await setTenantConfig(euStack, 10, TEXT_CONNECTION_QN, id);
    seen.length = 0;
    const err = await euStack.http.writeErr(
      FETCH,
      { capability: "text", body: "not json" },
      adminOf(10),
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.euZdrRequestNotRoutable);
    expect(seen).toEqual([]);
  });
});
