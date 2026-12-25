// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Attack tests against ai-agent:stream:turn through the real HTTP + SSE surface: the monthly token
// cap under concurrency and across rounds, and what a provider that throws or hangs leaves behind.
// The LLM is an in-process provider plugin; a "gated" one holds every call until all parallel turns
// have either reached the provider or been refused, so the interleaving is deterministic.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  type AgentTurn,
  AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY,
  APPROVE_QN,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  CONVERSATION_TURNS_QN,
  createAiAgentFeature,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  type ChatRequest,
  type ChatResponse,
  createLLMProviderForTenant,
  createMockProvider,
  estimateInputTokens,
  type LLMProvider,
  type MockProvider,
  singleModelPlugin,
  type TokenUsage,
} from "@cosmicdrift/kumiko-ai-foundation";
import { fetchStub } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  CapCounterQueries,
  createCapCounterFeature,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  type ConfigResolver,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEntity,
  createSelectField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  type Barrier,
  createBarrier,
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  AI_AGENT_USER_CAP_SHARE_ENABLED_CONFIG_KEY,
  AI_AGENT_USER_CAP_SHARE_PERCENT_CONFIG_KEY,
} from "../constants.ts";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";

const ATTACK_FEATURE = "agentattack";
const NESTED_FEATURE = "test-nested-llm";
const NESTED_LOW_QN = `${NESTED_FEATURE}:query:summarize-now`;
const NESTED_MID_QN = `${NESTED_FEATURE}:query:summarize`;
const AGENT_CAP_NAME = "ai-agent.tokens";
const TEXT_CONNECTION_KEY = "ai-foundation:config:text-connection";
// The agent cap uses the "burstable" profile: hard stop at 1.2x the configured limit.
const BURSTABLE_HARD_FACTOR = 1.2;
const REPORTED_INPUT_OVER_ESTIMATE = 1.13;

const attackContractEntity = createEntity({
  name: "contract",
  table: "ai_agent_attack_contracts",
  fields: {
    name: createTextField({
      required: true,
      searchable: true,
      filterable: true,
      personal: false,
      reason: "test_fixture",
    }),
    status: createSelectField({ options: ["active", "cancelled"] as const, filterable: true }),
  },
});

const attackFeature = defineFeature(ATTACK_FEATURE, (r) => {
  r.crud(attackContractEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: true, delete: true, restore: false, list: true, detail: true },
    descriptions: {
      create: "Create a new contract.",
      update: "Change a contract.",
      delete: "Permanently delete a contract by id.",
    },
  });
});

// Two handlers with one body: the agent runs the low-risk one at once and holds the mid-risk one for approval.
async function summarizeWithTenantModel(
  ctx: Parameters<typeof createLLMProviderForTenant>[0],
  tenantId: string,
  handlerQn: string,
  topic: string,
): Promise<{ text: string }> {
  const provider = await createLLMProviderForTenant(ctx, tenantId, handlerQn);
  const response = await provider.chat({
    cacheable: [],
    messages: [{ role: "user", content: topic }],
  });
  return { text: response.text };
}

const nestedLlmFeature = defineFeature(NESTED_FEATURE, (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.queryHandler({
    name: "summarize-now",
    description: "Summarizes a topic with the tenant's model.",
    schema: z.object({ topic: z.string().min(1) }),
    access: { roles: ["TenantAdmin"] },
    agent: { risk: "low" },
    handler: (event, ctx) =>
      summarizeWithTenantModel(ctx, event.user.tenantId, NESTED_LOW_QN, event.payload.topic),
  });
  r.queryHandler({
    name: "summarize",
    description: "Summarizes a topic with the tenant's model, after approval.",
    schema: z.object({ topic: z.string().min(1) }),
    access: { roles: ["TenantAdmin"] },
    agent: { risk: "mid" },
    handler: (event, ctx) =>
      summarizeWithTenantModel(ctx, event.user.tenantId, NESTED_MID_QN, event.payload.topic),
  });
});

// =============================================================================
// Providers
// =============================================================================

const scriptedProvider: MockProvider = createMockProvider();

// Settled usage of one round; deliberately above the reservation (input estimate + output reserve).
const ROUND_USAGE = { inputTokens: 17000, outputTokens: 1000 } as const;
const ROUND_TOKENS = ROUND_USAGE.inputTokens + ROUND_USAGE.outputTokens;
const FINAL_ANSWER: ChatResponse = {
  text: "Done.",
  toolCalls: [],
  usage: ROUND_USAGE,
  stopReason: "end_turn",
};
const NESTED_RESPONSE: ChatResponse = {
  text: "Summary.",
  toolCalls: [],
  usage: { inputTokens: 4000, outputTokens: 1000 },
  stopReason: "end_turn",
};
const NESTED_TOKENS = 5000;

// The attack providers below stand in for one non-streaming chat() call; the agent only streams when chatStream exists.
function withoutStreaming(provider: LLMProvider): LLMProvider {
  const { chatStream: _chatStream, ...chatOnly } = provider;
  return chatOnly;
}

// Holds every chat() until `expected` turns have either reached it or been refused before it.
let barrier: Barrier | undefined;
// Set per test: usage the gated provider reports for a request with the given input estimate.
let gatedUsageOf: ((inputEstimate: number) => TokenUsage) | undefined;
// What the provider billed per answered call, independent of what the cap booked.
let gatedBilledTokens: number[] = [];

const gatedProvider: LLMProvider = {
  ...withoutStreaming(createMockProvider({ defaultResponse: FINAL_ANSWER })),
  id: "gated",
  chat: async (request: ChatRequest) => {
    const inputEstimate = estimateInputTokens(request);
    await barrier?.arrive();
    const usage = gatedUsageOf ? gatedUsageOf(inputEstimate) : FINAL_ANSWER.usage;
    gatedBilledTokens.push(usage.inputTokens + usage.outputTokens);
    return { ...FINAL_ANSWER, usage };
  },
};

// A provider whose call fails the way an HTTP adapter fails on a 429 / 5xx.
const PROVIDER_FAILURE_MESSAGE = "openai-compat: 429 Too Many Requests (rate limit)";
const throwingProvider: LLMProvider = {
  ...withoutStreaming(createMockProvider()),
  id: "throwing",
  chat: async () => {
    throw new Error(PROVIDER_FAILURE_MESSAGE);
  },
};

// A provider that never answers until the test lets it; records whether it was ever told to stop.
type HangingCall = {
  readonly request: ChatRequest;
  readonly answer: (response: ChatResponse) => void;
};
let hangingCalls: HangingCall[] = [];
let onHangingCall: ((call: HangingCall) => void) | undefined;
const hangingProvider: LLMProvider = {
  ...withoutStreaming(createMockProvider()),
  id: "hanging",
  chat: (request: ChatRequest) =>
    new Promise<ChatResponse>((resolve) => {
      const call = { request, answer: resolve };
      hangingCalls.push(call);
      onHangingCall?.(call);
    }),
};

let providerAborted: () => void = () => {};

// Holds the call like a slow upstream, but fails with an AbortError once the turn's signal fires.
const abortableProvider: LLMProvider = {
  ...withoutStreaming(createMockProvider()),
  id: "abortable",
  chat: (request: ChatRequest) =>
    new Promise<ChatResponse>((_resolve, reject) => {
      onHangingCall?.({ request, answer: () => {} });
      const abort = () => {
        providerAborted();
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      };
      if (request.signal?.aborted) abort();
      else request.signal?.addEventListener("abort", abort, { once: true });
    }),
};

// Answers like the mock, but a model call a tool makes (no system prompt) waits until the test lets it.
const HELD_NESTED_TOPIC = "held-nested-topic";
let nestedCallHeld: PromiseWithResolvers<void> = Promise.withResolvers<void>();
let nestedCallRelease: PromiseWithResolvers<void> = Promise.withResolvers<void>();
const nestedHoldProvider: LLMProvider = {
  ...withoutStreaming(scriptedProvider),
  id: "nested-hold",
  chat: async (request: ChatRequest) => {
    if (request.cacheable.length === 0) {
      nestedCallHeld.resolve();
      await nestedCallRelease.promise;
    }
    return scriptedProvider.chat(request);
  },
};

const attackProvidersFeature = defineFeature("test-llm-attack", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(scriptedProvider) });
  r.applyExtension({ name: "llmProvider", entity: "gated", ...singleModelPlugin(gatedProvider) });
  r.applyExtension({
    name: "llmProvider",
    entity: "throwing",
    ...singleModelPlugin(throwingProvider),
  });
  r.applyExtension({
    name: "llmProvider",
    entity: "hanging",
    ...singleModelPlugin(hangingProvider),
  });
  r.applyExtension({
    name: "llmProvider",
    entity: "nested-hold",
    ...singleModelPlugin(nestedHoldProvider),
  });
  r.applyExtension({
    name: "llmProvider",
    entity: "abortable",
    ...singleModelPlugin(abortableProvider),
  });
});

// =============================================================================
// Stack
// =============================================================================

const PARALLEL_TURNS = 10;

let stack: TestStack;
let resolver: ConfigResolver;
const testEncryptionKey = randomBytes(32).toString("base64");

beforeAll(async () => {
  // The per-user share is keyed by an HMAC of the user, so without this key it does not limit.
  configureBlindIndexKey(randomBytes(32).toString("base64"));
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  resolver = createConfigResolver({ cipher: encryption });
  const providerRef = createMutableMasterKeyProvider(
    createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    }),
  );

  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature(),
      attackFeature,
      nestedLlmFeature,
      attackProvidersFeature,
    ],
    {
      includeBundled: false,
      dbPoolMax: PARALLEL_TURNS,
      masterKeyProvider: providerRef,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
      }),
    },
  );

  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(stack.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafeCreateEntityTable(stack.db, attackContractEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  for (const call of hangingCalls) call.answer(FINAL_ANSWER);
  await stack.cleanup();
});

beforeEach(() => {
  scriptedProvider.reset();
  barrier = undefined;
  gatedUsageOf = undefined;
  gatedBilledTokens = [];
  hangingCalls = [];
  onHangingCall = undefined;
});

// =============================================================================
// Helpers
// =============================================================================

type User = ReturnType<typeof createTestUser>;

function admin(tenantNumber: number, userNumber = 1): User {
  return createTestUser({
    id: userNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

async function useConnection(user: User, connection: string): Promise<void> {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: TEXT_CONNECTION_KEY, value: connection },
    user,
  );
}

async function setTokenLimit(user: User, limit: number): Promise<void> {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY, value: limit },
    user,
  );
}

async function agentCapValue(user: User): Promise<number> {
  const row = (await stack.http.queryOk(
    CapCounterQueries.getCounter,
    { capName: AGENT_CAP_NAME, periodStartIso: currentCalendarMonthStartIso() },
    user,
  )) as { value: number } | null;
  return row?.value ?? 0;
}

async function dispatcherFor(user: User, signal?: AbortSignal) {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = fetchStub((url, init) =>
    stack.app.request(url, {
      ...(init ?? {}),
      ...(signal !== undefined && { signal }),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    }),
  );
  return createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
}

async function streamTurns(
  user: User,
  conversationId: string,
  prompt: string,
): Promise<readonly AgentTurn[]> {
  const dispatcher = await dispatcherFor(user);
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, {
    conversationId,
    prompt,
    context: { workspaceId: "ws-1", locale: "en" },
  })) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

async function storedTurns(user: User, conversationId: string): Promise<readonly AgentTurn[]> {
  const result = await stack.http.queryOk<{ turns: readonly AgentTurn[] }>(
    CONVERSATION_TURNS_QN,
    { conversationId },
    user,
  );
  return result.turns;
}

// =============================================================================
// Monthly token cap
// =============================================================================

describe("monthly agent token cap", () => {
  const LIMIT = 30_000;
  const HARD_STOP = LIMIT * BURSTABLE_HARD_FACTOR;
  // 0 -> 18000 -> 36000: the third sequential turn sees 36000 >= 36000 and is refused.
  const TURNS_ADMITTED_SEQUENTIALLY = 2;

  test("control: sequential turns stop at the hard stop", async () => {
    const user = admin(91001);
    await useConnection(user, "gated");
    await setTokenLimit(user, LIMIT);

    const outcomes: string[] = [];
    for (let turn = 0; turn < 4; turn++) {
      try {
        await streamTurns(user, randomUUID(), `sequential ${turn}`);
        outcomes.push("ran");
      } catch (error) {
        outcomes.push((error as { code?: string }).code ?? "error");
      }
    }

    expect(outcomes).toEqual(["ran", "ran", "cap_exceeded", "cap_exceeded"]);
    expect(await agentCapValue(user)).toBe(TURNS_ADMITTED_SEQUENTIALLY * ROUND_TOKENS);
  });

  test("parallel turns of one user cannot pass the hard stop", async () => {
    // The provider reports ~13% more input than the heuristic estimate, so a round settles above what it reserved.
    gatedUsageOf = (inputEstimate) => ({
      inputTokens: Math.round(inputEstimate * REPORTED_INPUT_OVER_ESTIMATE),
      outputTokens: ROUND_USAGE.outputTokens,
    });
    const user = admin(91002);
    await useConnection(user, "gated");
    await setTokenLimit(user, LIMIT);
    const armed = createBarrier({ expected: PARALLEL_TURNS });
    barrier = armed;

    const results = await Promise.allSettled(
      Array.from({ length: PARALLEL_TURNS }, (_, index) =>
        streamTurns(user, randomUUID(), `parallel ${index}`).catch((error: unknown) => {
          armed.skip();
          throw error;
        }),
      ),
    );

    const ran = results.filter((result) => result.status === "fulfilled").length;
    const booked = await agentCapValue(user);
    // Logs how many paid provider calls got through and what was booked.
    console.info("[agent-cap]", { ran, providerCalls: armed.arrived, booked, limit: LIMIT });
    // reserveMonthlyCap clamps each reservation to what the hard stop still leaves; without the
    // reservation all 10 turns would settle and book far above it.
    expect(booked).toBeLessThanOrEqual(HARD_STOP);
    // The cap books what the provider reported; the paid calls themselves must stay under the hard stop too.
    expect(armed.arrived).toBeLessThan(PARALLEL_TURNS);
    expect(gatedBilledTokens.reduce((sum, tokens) => sum + tokens, 0)).toBeLessThanOrEqual(
      HARD_STOP,
    );
  });

  test("one turn cannot spend past the hard stop over its rounds", async () => {
    const user = admin(91003);
    await useConnection(user, "mock");
    await setTokenLimit(user, LIMIT);
    await stack.http.writeOk(
      `${ATTACK_FEATURE}:write:contract:create`,
      { name: "Round Robin GmbH", status: "active" },
      user,
    );
    // Seven read rounds, then the answer: every round is a paid provider call.
    for (let round = 0; round < 7; round++) {
      scriptedProvider.script({
        text: "",
        toolCalls: [{ id: `round-${round}`, name: "search_contract", input: { query: "Round" } }],
        usage: ROUND_USAGE,
        stopReason: "tool_use",
      });
    }
    scriptedProvider.script(FINAL_ANSWER);

    await streamTurns(user, randomUUID(), "Look it up again and again");

    const booked = await agentCapValue(user);
    console.info("[agent-cap]", { rounds: scriptedProvider.requests.length, booked, limit: LIMIT });
    expect(booked).toBeLessThanOrEqual(HARD_STOP);
  });
});

// =============================================================================
// Model calls a tool makes
// =============================================================================

describe("model calls inside agent tools count against the agent cap", () => {
  function scriptNestedToolCall(qn: string, callId: string) {
    scriptedProvider.script({
      text: "",
      toolCalls: [{ id: callId, name: toolNameForQn(qn), input: { topic: "Q3" } }],
      usage: ROUND_USAGE,
      stopReason: "tool_use",
    });
  }

  test("a low-risk tool that calls the model books its usage into the agent cap", async () => {
    const user = admin(91060);
    await useConnection(user, "mock");
    scriptNestedToolCall(NESTED_LOW_QN, "nested-1");
    scriptedProvider.script(NESTED_RESPONSE);
    scriptedProvider.script(FINAL_ANSWER);

    await streamTurns(user, randomUUID(), "Summarize Q3");

    expect(await agentCapValue(user)).toBe(2 * ROUND_TOKENS + NESTED_TOKENS);
  });

  test("an approved tool that calls the model books its usage into the agent cap", async () => {
    const user = admin(91061);
    await useConnection(user, "mock");
    const conversationId = randomUUID();
    scriptNestedToolCall(NESTED_MID_QN, "nested-2");

    const turns = await streamTurns(user, conversationId, "Summarize Q3");
    const proposalTurn = turns.find((turn) => turn.payload.kind === "proposal");
    expect(proposalTurn).toBeDefined();
    const before = await agentCapValue(user);
    scriptedProvider.script(NESTED_RESPONSE);

    await stack.http.writeOk(
      APPROVE_QN,
      { conversationId, proposalTurnId: proposalTurn?.id },
      user,
    );

    expect(await agentCapValue(user)).toBe(before + NESTED_TOKENS);
  });

  test("the same handler called outside the agent books nothing into the agent cap", async () => {
    const user = admin(91062);
    await useConnection(user, "mock");
    scriptedProvider.script(NESTED_RESPONSE);

    await stack.http.queryOk(NESTED_LOW_QN, { topic: "x" }, user);

    expect(await agentCapValue(user)).toBe(0);
  });

  test("a model call a tool has in flight holds the user's share: a second turn of that user is refused", async () => {
    nestedCallHeld = Promise.withResolvers<void>();
    nestedCallRelease = Promise.withResolvers<void>();
    const user = admin(91070);
    await useConnection(user, "nested-hold");
    await setTokenLimit(user, 100_000);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: AI_AGENT_USER_CAP_SHARE_ENABLED_CONFIG_KEY, value: true },
      user,
    );
    // 10% of 100k is 10k, hard stop 12k: one model call reserving its output leaves nothing for a second.
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: AI_AGENT_USER_CAP_SHARE_PERCENT_CONFIG_KEY, value: 10 },
      user,
    );
    const small = { inputTokens: 100, outputTokens: 10 };
    scriptedProvider.script(
      {
        text: "",
        toolCalls: [
          {
            id: "held-1",
            name: toolNameForQn(NESTED_LOW_QN),
            input: { topic: HELD_NESTED_TOPIC },
          },
        ],
        usage: small,
        stopReason: "tool_use",
      },
      { when: { requestIncludes: "prompt-alpha" } },
    );
    scriptedProvider.script(
      { ...NESTED_RESPONSE, usage: small },
      { when: { requestIncludes: HELD_NESTED_TOPIC } },
    );
    scriptedProvider.script(
      { ...FINAL_ANSWER, usage: small },
      { when: { requestIncludes: "prompt-alpha" } },
    );
    scriptedProvider.script(
      { ...FINAL_ANSWER, usage: small },
      { when: { requestIncludes: "prompt-beta" } },
    );

    const alpha = streamTurns(user, randomUUID(), "prompt-alpha");
    try {
      await nestedCallHeld.promise;
      await expect(streamTurns(user, randomUUID(), "prompt-beta")).rejects.toMatchObject({
        code: "cap_exceeded",
        details: { scope: "subject" },
      });
    } finally {
      nestedCallRelease.resolve();
    }
    const alphaTurns = await alpha;
    expect(alphaTurns.some((turn) => turn.payload.kind === "text")).toBe(true);
  });

  test("a used-up agent cap refuses the tool's model call before the provider", async () => {
    const user = admin(91063);
    await useConnection(user, "mock");
    await setTokenLimit(user, 10_000);
    scriptNestedToolCall(NESTED_LOW_QN, "nested-3");
    scriptedProvider.script(NESTED_RESPONSE);
    scriptedProvider.script(FINAL_ANSWER);

    try {
      await streamTurns(user, randomUUID(), "Summarize Q3");
    } catch {
      // the next round is refused by the cap; what matters is what the provider saw
    }

    expect(scriptedProvider.requests).toHaveLength(1);
    expect(await agentCapValue(user)).toBe(ROUND_TOKENS);
  });

  // The first round books ROUND_TOKENS; the limit is chosen so the hard stop leaves `rest` of it.
  function limitLeaving(rest: number): number {
    return Math.ceil((ROUND_TOKENS + rest) / BURSTABLE_HARD_FACTOR);
  }

  test("a tool's model call is refused when the clamped reservation barely covers the input, and holds nothing", async () => {
    const user = admin(91064);
    await useConnection(user, "mock");
    await setTokenLimit(user, limitLeaving(100));
    scriptNestedToolCall(NESTED_LOW_QN, "nested-4");
    scriptedProvider.script(NESTED_RESPONSE);
    scriptedProvider.script(FINAL_ANSWER);

    await streamTurns(user, randomUUID(), "Summarize Q3").catch(() => undefined);

    expect(scriptedProvider.requests).toHaveLength(1);
    // Booked usage only: a reservation left open would show up in the counter.
    expect(await agentCapValue(user)).toBe(ROUND_TOKENS);
  });

  test("a tool's model call with little cap left goes out with its output clamped to the rest", async () => {
    const rest = 2000;
    const user = admin(91065);
    await useConnection(user, "mock");
    await setTokenLimit(user, limitLeaving(rest));
    scriptNestedToolCall(NESTED_LOW_QN, "nested-5");
    scriptedProvider.script(NESTED_RESPONSE);
    scriptedProvider.script(FINAL_ANSWER);

    await streamTurns(user, randomUUID(), "Summarize Q3").catch(() => undefined);

    const nestedRequest = scriptedProvider.requests[1];
    expect(nestedRequest).toBeDefined();
    expect(nestedRequest?.maxTokens).toBeDefined();
    expect(nestedRequest?.maxTokens).toBeLessThanOrEqual(rest);
  });
});

// =============================================================================
// Provider failure paths, as the agent sees them
// =============================================================================

describe("provider failures during a turn", () => {
  test("a provider that throws ends the turn with a stored assistant error turn and books nothing", async () => {
    const user = admin(95001);
    await useConnection(user, "throwing");
    const conversationId = randomUUID();

    let thrown: unknown;
    const streamed: AgentTurn[] = [];
    try {
      const dispatcher = await dispatcherFor(user);
      for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, {
        conversationId,
        prompt: "Hello",
        context: { workspaceId: "ws-1", locale: "en" },
      })) {
        if (isAgentTurnFrame(turn)) streamed.push(turn);
      }
    } catch (error) {
      thrown = error;
    }

    const stored = await storedTurns(user, conversationId);
    console.info("[provider-failure]", {
      thrown,
      streamedKinds: streamed.map((turn) => `${turn.role}:${turn.payload.kind}`),
      storedKinds: stored.map((turn) => `${turn.role}:${turn.payload.kind}`),
      booked: await agentCapValue(user),
    });
    // The client sees the failure, and nothing was booked for a call that produced nothing.
    expect(thrown).toMatchObject({ code: "provider_failed" });
    expect(await agentCapValue(user)).toBe(0);
    // The conversation must not end on an unanswered user prompt.
    expect(stored.at(-1)?.role).toBe("assistant");
  });

  test("a client that disconnects while the provider hangs releases the provider call", async () => {
    const user = admin(95002);
    await useConnection(user, "hanging");
    const providerReached = new Promise<HangingCall>((resolve) => {
      onHangingCall = resolve;
    });
    // Only the request signal tells the server the client is gone; leaving the stream loop does not.
    const disconnect = new AbortController();
    const dispatcher = await dispatcherFor(user, disconnect.signal);
    const consuming = (async () => {
      for await (const _turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, {
        conversationId: randomUUID(),
        prompt: "Hello",
        context: { workspaceId: "ws-1", locale: "en" },
      })) {
        // drain until the connection drops
      }
    })().catch(() => {});
    const call = await providerReached;
    expect(call.request.signal?.aborted).toBe(false);

    disconnect.abort();

    // Without the abort a hanging upstream keeps the call (and its socket) open after the client left.
    await waitFor(() => expect(call.request.signal?.aborted).toBe(true));
    call.answer(FINAL_ANSWER);
    await consuming;
  });

  test("a client that disconnects after dispatch is billed for the request it sent", async () => {
    const user = admin(95003);
    await useConnection(user, "abortable");
    await setTokenLimit(user, 100_000);
    const providerReached = new Promise<HangingCall>((resolve) => {
      onHangingCall = resolve;
    });

    const abortSeen = new Promise<void>((resolve) => {
      providerAborted = resolve;
    });
    const disconnect = new AbortController();
    const dispatcher = await dispatcherFor(user, disconnect.signal);
    const stream = dispatcher.stream<AgentTurn>(TURN_STREAM_QN, {
      conversationId: randomUUID(),
      prompt: "Summarize everything you know about this tenant",
      context: { workspaceId: "ws-1", locale: "en" },
    });
    const consuming = (async () => {
      for await (const _turn of stream) {
        // drain until the connection drops
      }
    })().catch(() => {});
    await providerReached;
    const heldByReservation = await agentCapValue(user);
    disconnect.abort();
    await consuming;

    await abortSeen;
    // End state: the held reservation was replaced by the settled spend (a release would drop to 0).
    await waitFor(async () => {
      const value = await agentCapValue(user);
      expect(value).toBeGreaterThan(0);
      expect(value).not.toBe(heldByReservation);
    });
    const booked = await agentCapValue(user);
    expect(booked).toBeGreaterThan(0);
    // Settled, not a held reservation: the counter holds the input estimate only.
    expect(booked).toBeLessThan(100_000);
  });
});
