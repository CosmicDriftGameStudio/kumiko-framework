// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// The SDK client never picks up the host's own credentials, headers or base URL: a real local
// server sees exactly what the route says. Env is restored per test.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { createAnthropicProvider } from "../anthropic.ts";

const REQUEST = { cacheable: [], messages: [{ role: "user" as const, content: "hi" }] };
const ROUTE_KEY = "sk-ant-route-key";

type Seen = { apiKey: string | null; authorization: string | null; hostHeader: string | null };
const seen: Seen[] = [];

const decoyHits: number[] = [];

function startServer(onHit?: () => void) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      onHit?.();
      seen.push({
        apiKey: request.headers.get("x-api-key"),
        authorization: request.headers.get("authorization"),
        hostHeader: request.headers.get("x-host-secret"),
      });
      return Response.json({
        id: "msg-test",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-6",
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    },
  });
}

let server: ReturnType<typeof startServer>;
let decoy: ReturnType<typeof startServer>;
const url = (target: ReturnType<typeof startServer>) => `http://127.0.0.1:${target.port}`;

beforeAll(() => {
  server = startServer();
  decoy = startServer(() => decoyHits.push(1));
});
afterAll(() => {
  server.stop(true);
  decoy.stop(true);
});
afterEach(() => {
  seen.length = 0;
});

useLoopbackEndpointOptIn();

describe("anthropic client — host environment", () => {
  test("a keyless connection sends no credential, not the host's key or token", async () => {
    await withEnv(
      { ANTHROPIC_API_KEY: "sk-ant-ambient", ANTHROPIC_AUTH_TOKEN: "ambient-token" },
      () => createAnthropicProvider({ apiKey: null, baseURL: url(server) }).chat(REQUEST),
    );
    expect(seen).toEqual([{ apiKey: null, authorization: null, hostHeader: null }]);
  });

  test("the route's key is sent, the host's custom headers and token are not", async () => {
    await withEnv(
      { ANTHROPIC_AUTH_TOKEN: "ambient-token", ANTHROPIC_CUSTOM_HEADERS: "X-Host-Secret: s1" },
      () => createAnthropicProvider({ apiKey: ROUTE_KEY, baseURL: url(server) }).chat(REQUEST),
    );
    expect(seen).toEqual([{ apiKey: ROUTE_KEY, authorization: null, hostHeader: null }]);
  });

  test("the host's ANTHROPIC_BASE_URL does not redirect a key sent to the route's endpoint", async () => {
    await withEnv({ ANTHROPIC_BASE_URL: url(decoy) }, () =>
      createAnthropicProvider({ apiKey: ROUTE_KEY, baseURL: url(server) }).chat(REQUEST),
    );
    expect(seen).toEqual([{ apiKey: ROUTE_KEY, authorization: null, hostHeader: null }]);
    expect(decoyHits).toEqual([]);
  });
});
