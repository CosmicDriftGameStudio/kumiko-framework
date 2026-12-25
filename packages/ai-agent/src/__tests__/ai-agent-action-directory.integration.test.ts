// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// The action directory: the provider gets fixed tools plus an action list in the prompt,
// and run_action must end in the proposal, audit and errors of the real action.
// Real HTTP + SSE stack, mock provider.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  type AgentTurn,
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
  type ChatMessage,
  createMockProvider,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { AGENT_REASONS, type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

const FEATURE = "dirtest";
const CREATE_QN = `${FEATURE}:write:contract:create`;
const CANCEL_QN = `${FEATURE}:write:contract:cancel`;
const PING_QN = `${FEATURE}:query:contract:ping`;
const DENIED_PING_QN = `${FEATURE}:query:contract:denied-ping`;
const CREATE_TOOL = toolNameForQn(CREATE_QN);
const CANCEL_TOOL = toolNameForQn(CANCEL_QN);
const PING_TOOL = toolNameForQn(PING_QN);
const DENIED_PING_TOOL = toolNameForQn(DENIED_PING_QN);
const UNKNOWN_ACTION = "delete_universe";
const NOT_AVAILABLE_ERROR = "The requested action is not available.";
const DESCRIBE_NOT_AVAILABLE = "No action with this name is available.";
const FIXED_TOOL_NAMES = ["navigate", "ask_user", "describe_action", "run_action"];

let deniedPingRuns = 0;

const contractEntity = createEntity({
  name: "contract",
  table: "ai_agent_directory_test_contracts",
  fields: {
    name: createTextField({
      required: true,
      searchable: true,
      filterable: true,
      personal: false,
      reason: "test_fixture",
    }),
  },
});

const directoryTestFeature = defineFeature(FEATURE, (r) => {
  r.crud(contractEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: true },
    descriptions: { create: "Create a new contract." },
  });
  r.writeHandler({
    name: "contract:cancel",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => {
      const table = entityTableFromRegistry(ctx.registry, "contract", contractEntity);
      const exec = createEventStoreExecutor(table, contractEntity, { entityName: "contract" });
      return exec.update(
        { id: event.payload.id, version: 1, changes: { name: "Cancelled" } },
        event.user,
        ctx.db,
      );
    },
    access: { roles: ["TenantAdmin"] },
    description: "Cancel a contract by id.",
  });
  r.queryHandler({
    name: "contract:ping",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "Ping the contracts.",
  });
  r.queryHandler({
    name: "contract:denied-ping",
    schema: z.object({}),
    handler: async () => {
      deniedPingRuns++;
      return { ok: true };
    },
    access: { roles: ["User", "TenantAdmin"] },
    description: "Denied ping, opted out via denyQns.",
  });
});

function configExtraContext({ registry }: { readonly registry: Registry }) {
  const resolver = createConfigResolver();
  return {
    configResolver: resolver,
    configAccessorFactory: createConfigAccessorFactory(registry, resolver),
  };
}

async function buildStack(): Promise<TestStack> {
  const built = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature({ denyQns: [DENIED_PING_QN] }),
      directoryTestFeature,
      mockProviderFeature,
    ],
    { includeBundled: false, extraContext: configExtraContext },
  );
  await unsafeCreateEntityTable(built.db, tenantEntity);
  await unsafeCreateEntityTable(built.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(built.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(built.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(built.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(built.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafeCreateEntityTable(built.db, contractEntity);
  return built;
}

let directoryStack: TestStack;

beforeAll(async () => {
  directoryStack = await buildStack();
});

afterAll(async () => {
  await directoryStack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
  deniedPingRuns = 0;
});

const CONTEXT = { workspaceId: "ws-1", locale: "en" };
const USAGE = { inputTokens: 0, outputTokens: 0 } as const;

function admin(tenantNumber: number) {
  return createTestUser({
    id: 1,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

function plainUser(tenantNumber: number) {
  return createTestUser({ id: 2, tenantId: testTenantId(tenantNumber), roles: ["User"] });
}

async function selectMockProvider(forUser: ReturnType<typeof admin>, targetStack: TestStack) {
  await targetStack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    forUser,
  );
}

async function streamTurns(
  targetStack: TestStack,
  user: ReturnType<typeof admin>,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await targetStack.jwt.sign(user);
  const csrfToken = "test-csrf-token";
  const fetchImpl = (async (url: unknown, init?: RequestInit) =>
    targetStack.app.request(String(url), {
      ...(init ?? {}),
      headers: {
        ...(init?.headers ?? {}),
        Cookie: `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`,
      },
    })) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

async function askOnce(
  targetStack: TestStack,
  user: ReturnType<typeof admin>,
  conversationId = randomUUID(),
): Promise<readonly AgentTurn[]> {
  return streamTurns(targetStack, user, { conversationId, prompt: "go", context: CONTEXT });
}

function scriptText(text: string) {
  mockProvider.script({ text, toolCalls: [], usage: USAGE, stopReason: "end_turn" });
}

function runAction(name: string, input: Record<string, unknown> = {}) {
  mockProvider.scriptToolCall("run_action", { name, input });
}

function directoryLines(request: { readonly cacheable: readonly ChatMessage[] } | undefined) {
  const block = (request?.cacheable ?? [])
    .map((message) => String(message.content))
    .find((content) => content.startsWith("ACTION DIRECTORY"));
  return (block ?? "").split("\n").slice(1);
}

function toolNamesOf(
  request: { readonly tools?: readonly { readonly name: string }[] } | undefined,
) {
  return (request?.tools ?? []).map((tool) => tool.name);
}

function lastToolResultContent(
  request: { readonly cacheable: readonly ChatMessage[] } | undefined,
) {
  const last = request?.cacheable.at(-1);
  if (last === undefined || typeof last.content === "string") return undefined;
  const block = last.content.find((candidate) => candidate.type === "tool_result");
  return block?.type === "tool_result" ? block.content : undefined;
}

function expectIsPrefix(prefix: readonly ChatMessage[], full: readonly ChatMessage[]) {
  expect(prefix.length).toBeGreaterThan(0);
  prefix.forEach((message, index) => {
    expect(full[index]).toEqual(message);
  });
}

function proposalCalls(turns: readonly AgentTurn[]) {
  const payload = turns.find((turn) => turn.payload.kind === "proposal")?.payload;
  if (payload?.kind !== "proposal") throw new Error("expected a proposal turn");
  return payload.calls.map(({ toolCallId: _toolCallId, ...call }) => call);
}

describe("ai-agent action directory", () => {
  test("the directory lists only the actions the caller's roles allow, and the tools are the fixed ones", async () => {
    const adminUser = admin(92001);
    await selectMockProvider(adminUser, directoryStack);

    scriptText("hi");
    await askOnce(directoryStack, adminUser);
    const adminRequest = mockProvider.requests.at(-1);
    scriptText("hi");
    await askOnce(directoryStack, plainUser(92001));
    const plainRequest = mockProvider.requests.at(-1);

    const adminLines = directoryLines(adminRequest).join("\n");
    expect(adminLines).toContain(`- ${PING_TOOL} (read): Ping the contracts.`);
    expect(adminLines).toContain(`- ${CANCEL_TOOL} (write): Cancel a contract by id.`);
    expect(adminLines).toContain(`- ${CREATE_TOOL} (write)`);
    const plainLines = directoryLines(plainRequest).join("\n");
    expect(plainLines).toContain(`- ${PING_TOOL} (read)`);
    expect(plainLines).not.toContain(CANCEL_TOOL);
    expect(plainLines).not.toContain(CREATE_TOOL);
    for (const lines of [adminLines, plainLines]) {
      expect(lines).not.toContain(DENIED_PING_TOOL);
    }
    expect(toolNamesOf(adminRequest)).toEqual(FIXED_TOOL_NAMES);
    expect(toolNamesOf(plainRequest)).toEqual(FIXED_TOOL_NAMES);
  });

  test("run_action on an approval-required write proposes the real action with its input, and approving runs it", async () => {
    const directoryUser = admin(92010);
    await selectMockProvider(directoryUser, directoryStack);

    runAction(CREATE_TOOL, { name: "ACME Corp" });
    const directoryConversation = randomUUID();
    const directoryTurns = await askOnce(directoryStack, directoryUser, directoryConversation);

    const directoryCalls = proposalCalls(directoryTurns);
    expect(directoryCalls).toHaveLength(1);
    expect(directoryCalls[0]).toMatchObject({
      toolName: CREATE_TOOL,
      handlerQn: CREATE_QN,
      input: { name: "ACME Corp" },
    });
    expect(JSON.stringify(directoryCalls)).not.toContain("run_action");

    const proposalTurn = directoryTurns.find((turn) => turn.payload.kind === "proposal");
    if (!proposalTurn) throw new Error("expected a proposal turn");
    await directoryStack.http.writeOk(
      APPROVE_QN,
      { conversationId: directoryConversation, proposalTurnId: proposalTurn.id },
      directoryUser,
    );
    const listed = await directoryStack.http.queryOk<{ turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId: directoryConversation },
      directoryUser,
    );
    const toolTurn = listed.turns.find((turn) => turn.payload.kind === "tool");
    expect(toolTurn?.payload).toMatchObject({
      toolName: CREATE_TOOL,
      handlerQn: CREATE_QN,
      ok: true,
    });
  });

  test("run_action refuses a denied, a foreign-role and an unknown action with the same error turn", async () => {
    await selectMockProvider(admin(92020), directoryStack);
    const errors: unknown[] = [];

    for (const name of [DENIED_PING_TOOL, CANCEL_TOOL, UNKNOWN_ACTION]) {
      runAction(name, {});
      const turns = await askOnce(directoryStack, plainUser(92020));
      errors.push(turns.find((turn) => turn.payload.kind === "error")?.payload);
    }

    expect(errors[0]).toEqual({
      kind: "error",
      reason: AGENT_REASONS.toolNotAllowed,
      message: NOT_AVAILABLE_ERROR,
    });
    expect(errors[1]).toEqual(errors[0]);
    expect(errors[2]).toEqual(errors[0]);
    expect(deniedPingRuns).toBe(0);
  });

  test("describe_action answers a denied, a foreign-role and an unknown name identically, and a listed one with its schema", async () => {
    await selectMockProvider(admin(92030), directoryStack);
    const refusals: (string | undefined)[] = [];

    for (const name of [DENIED_PING_TOOL, CANCEL_TOOL, UNKNOWN_ACTION]) {
      mockProvider.scriptToolCall("describe_action", { name });
      scriptText("ok");
      await askOnce(directoryStack, plainUser(92030));
      refusals.push(lastToolResultContent(mockProvider.requests.at(-1)));
    }
    expect(refusals).toEqual([
      DESCRIBE_NOT_AVAILABLE,
      DESCRIBE_NOT_AVAILABLE,
      DESCRIBE_NOT_AVAILABLE,
    ]);

    mockProvider.scriptToolCall("describe_action", { name: PING_TOOL });
    scriptText("ok");
    await askOnce(directoryStack, plainUser(92030));
    const described = lastToolResultContent(mockProvider.requests.at(-1));
    expect(JSON.parse(described ?? "{}")).toMatchObject({
      name: PING_TOOL,
      description: "Ping the contracts.",
      inputSchema: { type: "object" },
    });
    expect(deniedPingRuns).toBe(0);
  });

  test("two turns send identical tools, and the first turn's last request is a prefix of the second turn's request", async () => {
    const user = admin(92040);
    await selectMockProvider(user, directoryStack);
    const conversationId = randomUUID();

    mockProvider.scriptToolCall("describe_action", { name: PING_TOOL });
    runAction(PING_TOOL, {});
    scriptText("Pong.");
    await askOnce(directoryStack, user, conversationId);
    expect(mockProvider.requests).toHaveLength(3);
    const lastRequestOfFirstTurn = mockProvider.requests.at(-1);
    const replayedFirstTurn = JSON.stringify(lastRequestOfFirstTurn?.cacheable);
    expect(replayedFirstTurn).toContain('"name":"describe_action"');
    expect(replayedFirstTurn).toContain('"name":"run_action"');

    scriptText("Anything else?");
    await streamTurns(directoryStack, user, {
      conversationId,
      prompt: "No, thanks",
      context: CONTEXT,
    });
    expect(mockProvider.requests).toHaveLength(4);

    const [first, ...later] = mockProvider.requests;
    for (const request of later) expect(request.tools).toEqual(first?.tools);
    expectIsPrefix(
      lastRequestOfFirstTurn?.cacheable ?? [],
      mockProvider.requests[3]?.cacheable ?? [],
    );
  });
});
