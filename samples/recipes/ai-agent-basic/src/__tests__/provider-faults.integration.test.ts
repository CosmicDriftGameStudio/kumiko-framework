// kumiko-lint-ignore-file test-length one full-stack suite kept in one file for its shared setup
// Attack on the agent turn with a misbehaving upstream: a fake OpenAI-compatible server on loopback
// answers 429 with Retry-After, 500, 529, a half SSE stream and a JSON body cut off mid-way. Real
// HTTP from the agent's SSE endpoint through the openai-compat adapter to the fake server. Per fault:
// time until the user sees the error, whether the user's next turn runs (nothing stays held), and
// that no tokens were booked on the agent cap.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer as createNetServer, type Server as NetServer } from "node:net";
import {
  AGENT_REASONS,
  type AgentStreamFrame,
  type AgentTurn,
  AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY,
  CONVERSATION_TURNS_QN,
  isAgentTurnFrame,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiProviderMockFeature,
  fetchStub,
  useLoopbackEndpointOptIn,
} from "@cosmicdrift/kumiko-ai-foundation/testing";
import {
  CapCounterQueries,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  pushEntityProjectionTables,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { serviceDeskServerFeatures } from "../mount.ts";
import { seedTenantAgentPermissions } from "../tenant-permissions.ts";

const AGENT_CAP_NAME = "ai-agent.tokens";
const RETRY_AFTER_SECONDS = 30;

const FAULTS = ["rate-limited", "server-error", "overloaded", "half-sse", "cut-json"] as const;
type Fault = (typeof FAULTS)[number];
const EXPECTED_ERROR: Record<Fault, { reason: string; retryAfterSeconds?: number }> = {
  "rate-limited": {
    reason: AGENT_REASONS.providerRateLimited,
    retryAfterSeconds: RETRY_AFTER_SECONDS,
  },
  "server-error": { reason: AGENT_REASONS.providerUnavailable },
  overloaded: { reason: AGENT_REASONS.providerUnavailable },
  "half-sse": { reason: AGENT_REASONS.providerUnavailable },
  "cut-json": { reason: AGENT_REASONS.providerError },
};
type Scenario = Fault | "healthy" | "bad-tool-json";

const hits = new Map<Scenario, number>();

const COMPLETION = {
  id: "chatcmpl-fake",
  object: "chat.completion",
  model: "fake-model",
  choices: [
    { index: 0, message: { role: "assistant", content: "All good." }, finish_reason: "stop" },
  ],
  usage: { prompt_tokens: 40, completion_tokens: 5, total_tokens: 45 },
};

type CutFault = Extract<Fault, "half-sse" | "cut-json">;
const CUT_BODIES: Record<CutFault, { chunk: string; contentType: string }> = {
  "half-sse": {
    chunk: 'data: {"id":"chatcmpl-fake","choices":[{"index":0,"delta":{"content":"Hal',
    contentType: "text/event-stream",
  },
  "cut-json": { chunk: JSON.stringify(COMPLETION).slice(0, 80), contentType: "application/json" },
};
const isCutFault = (scenario: Scenario): scenario is CutFault => scenario in CUT_BODIES;

// Bun.serve drops a response whose body stream errors right away before sending its headers, so a
// connection lost mid-body is written by hand: headers, part of a chunked body, then the socket closes.
function serveCutConnections(): NetServer {
  return createNetServer((socket) => {
    // The server cuts the connection itself, so the client abort may surface as ECONNRESET/EPIPE; unhandled it would crash the test process.
    socket.on("error", () => {});
    let received = "";
    socket.on("data", (data) => {
      received += data.toString("latin1");
      const headerEnd = received.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const head = received.slice(0, headerEnd);
      const bodyLength = Number(/content-length:\s*(\d+)/i.exec(head)?.[1] ?? 0);
      if (received.length < headerEnd + 4 + bodyLength) return;
      const [method = "", path = ""] = head.split(" ");
      const scenario = path.split("/")[1];
      if (scenario === undefined || !isScenario(scenario) || !isCutFault(scenario)) {
        socket.end("HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
        return;
      }
      if (method === "POST" && path.endsWith("/chat/completions")) {
        hits.set(scenario, (hits.get(scenario) ?? 0) + 1);
      }
      const { chunk, contentType } = CUT_BODIES[scenario];
      socket.end(
        `HTTP/1.1 200 OK\r\ncontent-type: ${contentType}\r\ntransfer-encoding: chunked\r\n\r\n` +
          `${Buffer.byteLength(chunk).toString(16)}\r\n${chunk}\r\n`,
      );
    });
  });
}

function answer(scenario: Exclude<Scenario, CutFault>): Response {
  switch (scenario) {
    case "rate-limited":
      return Response.json(
        { error: { message: "Rate limit reached", type: "rate_limit_error" } },
        { status: 429, headers: { "retry-after": String(RETRY_AFTER_SECONDS) } },
      );
    case "server-error":
      return Response.json({ error: { message: "internal" } }, { status: 500 });
    case "overloaded":
      return Response.json(
        { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
        { status: 529 },
      );
    case "bad-tool-json":
      return Response.json({
        ...COMPLETION,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "search_ticket", arguments: '{"query": "open' },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      });
    case "healthy":
      return Response.json(COMPLETION);
  }
}

const isScenario = (value: string | undefined): value is Scenario =>
  value === "healthy" || value === "bad-tool-json" || FAULTS.some((fault) => fault === value);

let upstream: ReturnType<typeof Bun.serve>;
let cutUpstream: NetServer;
let cutUpstreamPort: number;
let stack: TestStack;

const adminOf = (tenant: number) =>
  createTestUser({ id: 1, tenantId: testTenantId(tenant), roles: ["User", "TenantAdmin"] });

useLoopbackEndpointOptIn();

beforeAll(async () => {
  upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const scenario = new URL(request.url).pathname.split("/")[1];
      if (!isScenario(scenario) || isCutFault(scenario)) {
        return new Response("unknown scenario", { status: 404 });
      }
      if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
        hits.set(scenario, (hits.get(scenario) ?? 0) + 1);
      }
      return answer(scenario);
    },
  });
  cutUpstream = serveCutConnections();
  await new Promise<void>((resolve) => cutUpstream.listen(0, "127.0.0.1", resolve));
  const cutAddress = cutUpstream.address();
  if (cutAddress === null || typeof cutAddress === "string") throw new Error("no TCP port");
  cutUpstreamPort = cutAddress.port;
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const providerRef = createMutableMasterKeyProvider(
    createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    }),
  );
  stack = await setupAppTestStack([...serviceDeskServerFeatures(aiProviderMockFeature)], {
    includeBundled: false,
    masterKeyProvider: providerRef,
    extraContext: ({ db, registry }) => ({
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
    }),
  });
  await pushEntityProjectionTables(stack, stack.registry);
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  await stack.cleanup();
  upstream.stop(true);
  await new Promise<void>((resolve) => cutUpstream.close(() => resolve()));
});

const setConfig = (user: SessionUser, key: string, value: unknown) =>
  stack.http.writeOk(ConfigHandlers.set, { key, value }, user);

async function connectionTo(user: SessionUser, scenario: Scenario): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    {
      name: `fake ${scenario}`,
      kind: "openai-compatible",
      endpoint: `http://127.0.0.1:${isCutFault(scenario) ? cutUpstreamPort : upstream.port}/${scenario}/v1`,
      apiKey: "sk-fake-upstream",
    },
    user,
  );
  return created.id;
}

async function runTurn(user: SessionUser, conversationId: string) {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = fetchStub((url, init) =>
    stack.app.request(url, {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    }),
  );
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  let thrown: string | undefined;
  const started = performance.now();
  try {
    for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, {
      conversationId,
      prompt: "Summarise my open tickets",
      context: { workspaceId: "ws-1", locale: "en" },
    })) {
      if (isAgentTurnFrame(turn)) turns.push(turn);
    }
  } catch (error) {
    thrown = error instanceof Error ? error.message : JSON.stringify(error);
  }
  return { turns, thrown, ms: Math.round(performance.now() - started) };
}

async function agentCapValue(user: SessionUser): Promise<number> {
  const row = (await stack.http.queryOk(
    CapCounterQueries.getCounter,
    { capName: AGENT_CAP_NAME, periodStartIso: currentCalendarMonthStartIso() },
    user,
  )) as { value: number } | null;
  return row?.value ?? 0;
}

async function storedTurns(user: SessionUser, conversationId: string) {
  const result = await stack.http.queryOk<{ turns: readonly AgentTurn[] }>(
    CONVERSATION_TURNS_QN,
    { conversationId },
    user,
  );
  return result.turns;
}

const kindsOf = (turns: readonly AgentTurn[]) =>
  turns.map((turn) => `${turn.role}:${turn.payload.kind}`);

async function prepareTenant(tenant: number, scenario: Scenario) {
  const admin = adminOf(tenant);
  await seedTenantAgentPermissions((qn, payload) => stack.http.writeOk(qn, payload, admin));
  await setConfig(admin, AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY, 100000);
  await setConfig(
    admin,
    "ai-foundation:config:text-connection",
    await connectionTo(admin, scenario),
  );
  await setConfig(admin, "ai-foundation:config:text-model", "fake-model");
  return admin;
}

describe("upstream faults during an agent turn", () => {
  test("control: a healthy upstream answers and the turn books its tokens", async () => {
    const admin = await prepareTenant(81000, "healthy");
    const conversationId = randomUUID();
    const run = await runTurn(admin, conversationId);
    const booked = await agentCapValue(admin);
    console.log("[provider-faults control]", { ms: run.ms, kinds: kindsOf(run.turns), booked });
    expect(run.thrown).toBeUndefined();
    expect(booked).toBeGreaterThan(0);
  });

  test.each(FAULTS.map((fault, index) => [fault, 81001 + index] as const))(
    "%s: the user sees an error at once, the next turn runs, nothing is booked",
    async (fault, tenant) => {
      const admin = await prepareTenant(tenant, fault);
      const conversationId = randomUUID();
      const failed = await runTurn(admin, conversationId);
      const stored = await storedTurns(admin, conversationId);
      const bookedAfterFault = await agentCapValue(admin);
      const lastStreamed = failed.turns.at(-1);

      await setConfig(
        admin,
        "ai-foundation:config:text-connection",
        await connectionTo(admin, "healthy"),
      );
      const next = await runTurn(admin, conversationId);
      console.log(`[provider-faults ${fault}]`, {
        upstreamHits: hits.get(fault),
        msUntilError: failed.ms,
        thrown: failed.thrown,
        streamed: kindsOf(failed.turns),
        lastStreamedPayload: JSON.stringify(lastStreamed?.payload ?? null).slice(0, 240),
        stored: kindsOf(stored),
        bookedAfterFault,
        nextTurn: { ms: next.ms, thrown: next.thrown, kinds: kindsOf(next.turns) },
      });

      expect(hits.get(fault)).toBe(1);
      expect(failed.ms).toBeLessThan(RETRY_AFTER_SECONDS * 1000);
      expect(bookedAfterFault).toBe(0);
      expect(next.thrown).toBeUndefined();
      expect(next.turns.at(-1)?.payload.kind).toBe("text");
      // Kartenhaus rule: the user gets an assistant error turn, and the stored conversation does not
      // end on an unanswered prompt.
      expect(lastStreamed?.role).toBe("assistant");
      expect(lastStreamed?.payload.kind).toBe("error");
      expect(lastStreamed?.payload).toMatchObject(EXPECTED_ERROR[fault]);
      if (EXPECTED_ERROR[fault].retryAfterSeconds === undefined) {
        expect(lastStreamed?.payload).not.toHaveProperty("retryAfterSeconds");
      }
      expect(stored.at(-1)?.role).toBe("assistant");
    },
  );

  test("a reply with unparseable tool arguments still books the usage the provider reported", async () => {
    const admin = await prepareTenant(81010, "bad-tool-json");
    const failed = await runTurn(admin, randomUUID());
    expect(failed.turns.at(-1)?.payload.kind).toBe("error");
    expect(await agentCapValue(admin)).toBe(
      COMPLETION.usage.prompt_tokens + COMPLETION.usage.completion_tokens,
    );
  });
});
