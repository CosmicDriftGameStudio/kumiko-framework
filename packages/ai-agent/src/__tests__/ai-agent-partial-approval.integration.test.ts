// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A plan card lets the user tick single steps: only the ticked steps run, the others are stored as
// declined so the model sees them. Real HTTP + SSE over setupAppTestStack; only the LLM provider is mocked.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentTurn,
  AI_AGENT_MODE_CONFIG_KEY,
  APPROVE_QN,
  CONVERSATION_TURNS_QN,
  createAiAgentFeature,
  TURN_LIST_QN,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  executeRawQuery,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createReferenceField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { decidedProposalFromHistory } from "../lib/proposal-outcome.ts";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";

const FEATURE = "partialapprovaltest";
const TENANT = 74301;
const OTHER_TENANT = 74302;
const GADGET = "gadget";
const PART = "part";
const BUILD_GADGET_TOOL = toolNameForQn(`${FEATURE}:write:build-gadget`);
const BUILD_PART_TOOL = toolNameForQn(`${FEATURE}:write:build-part`);
const INSPECT_SHEET_TOOL = toolNameForQn(`${FEATURE}:query:inspect-sheet`);
const ADVANCE_STEP_TOOL = toolNameForQn(`${FEATURE}:write:advance-step`);
// PNG signature plus padding: tool images are only accepted when bytes and mime type agree.
const SHEET_IMAGE = Buffer.from("\x89PNG\r\n\x1a\nsheet-page", "latin1").toString("base64");
const CHANGED_RECORD = { entity: GADGET, id: "gadget-9", label: "Pump nine" };
const RETIRE_GADGET_QN = `${FEATURE}:write:retire-gadget`;
const RETIRE_GADGET_TOOL = toolNameForQn(RETIRE_GADGET_QN);
const GADGET_LIST_QN = `${FEATURE}:query:${GADGET}:list`;
const PART_LIST_QN = `${FEATURE}:query:${PART}:list`;

const gadgetEntity = createEntity({
  name: GADGET,
  table: "ai_agent_partial_gadgets",
  fields: { name: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const partEntity = createEntity({
  name: PART,
  table: "ai_agent_partial_parts",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    gadgetId: createReferenceField({ entity: GADGET, required: true }),
  },
});

const access = { roles: ["TenantAdmin"] };
const featureUnderTest = defineFeature(FEATURE, (r) => {
  for (const [name, entity] of [
    [GADGET, gadgetEntity],
    [PART, partEntity],
  ] as const) {
    r.crud(
      { ...entity, name: name },
      {
        write: { access },
        read: { access: { roles: ["User", "TenantAdmin"] } },
        verbs: {
          create: false,
          update: false,
          delete: false,
          restore: false,
          list: true,
          detail: true,
        },
      },
    );
  }
  r.writeHandler({
    name: "build-gadget",
    schema: z.object({ name: z.string() }),
    handler: async (event, ctx) => {
      const table = entityTableFromRegistry(ctx.registry, GADGET, gadgetEntity);
      return createEventStoreExecutor(table, gadgetEntity, { entityName: GADGET }).create(
        { name: event.payload.name },
        event.user,
        ctx.db,
      );
    },
    access,
    description: "Build a gadget.",
  });
  r.writeHandler({
    name: "retire-gadget",
    schema: z.object({ id: z.string() }),
    handler: async (event) => ({ isSuccess: true as const, data: { id: event.payload.id } }),
    access,
    description: "Retire a gadget.",
  });
  r.writeHandler({
    name: "build-part",
    schema: z.object({ name: z.string(), gadgetId: z.string() }),
    handler: async (event, ctx) => {
      const table = entityTableFromRegistry(ctx.registry, PART, partEntity);
      return createEventStoreExecutor(table, partEntity, { entityName: PART }).create(
        { name: event.payload.name, gadgetId: event.payload.gadgetId },
        event.user,
        ctx.db,
      );
    },
    access,
    description: "Add a part to a gadget.",
  });
  r.queryHandler({
    name: "inspect-sheet",
    schema: z.object({}),
    handler: async () => ({
      pages: 1,
      agentImages: [{ mimeType: "image/png", data: SHEET_IMAGE }],
    }),
    access,
    agent: { risk: "mid" },
    description: "Look at the data sheet.",
  });
  r.writeHandler({
    name: "advance-step",
    schema: z.object({}),
    handler: async () => ({
      isSuccess: true as const,
      data: { id: "step-1", changedRecord: CHANGED_RECORD },
    }),
    access,
    description: "Advance the open step.",
  });
});

const mockProvider: MockProvider = createMockProvider();
const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAiAgentTestStack(
    [
      aiFoundationFeature,
      createAiAgentFeature({
        // A consequence holds the call back from the plan and offers it on its own afterwards.
        resolveToolCallNotes: (_ctx, _user, call) =>
          call.handlerQn === RETIRE_GADGET_QN
            ? { consequence: { kinds: ["irreversible"], text: "Gone", confirmLabel: "Retire" } }
            : undefined,
      }),
      featureUnderTest,
      mockProviderFeature,
    ],
    { entities: [gadgetEntity, partEntity] },
  );
});

afterAll(async () => {
  await stack?.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

const user = createTestUser({
  id: 1,
  tenantId: testTenantId(TENANT),
  roles: ["User", "TenantAdmin"],
});
const outsider = createTestUser({
  id: 2,
  tenantId: testTenantId(OTHER_TENANT),
  roles: ["User", "TenantAdmin"],
});

type Plan = {
  readonly conversationId: string;
  readonly proposalTurnId: string;
  readonly callIds: { readonly gadget: string; readonly part: string; readonly spare: string };
  readonly tag: string;
};

// Without own calls: three steps, a gadget, a part that builds on it, and an unrelated spare gadget.
async function proposePlan(
  calls?: readonly { id: string; name: string; input: Record<string, unknown> }[],
): Promise<Plan> {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MODE_CONFIG_KEY, value: "approval" },
    user,
  );
  const tag = randomUUID().slice(0, 8);
  const callIds = { gadget: "toolu_gadget", part: "toolu_part", spare: "toolu_spare" };
  mockProvider.script({
    text: "",
    toolCalls: calls ?? [
      { id: callIds.gadget, name: BUILD_GADGET_TOOL, input: { name: `pump-${tag}` } },
      {
        id: callIds.part,
        name: BUILD_PART_TOOL,
        input: { name: `seal-${tag}`, gadgetId: "$step1.id" },
      },
      { id: callIds.spare, name: BUILD_GADGET_TOOL, input: { name: `spare-${tag}` } },
    ],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "tool_use",
  });
  const conversationId = randomUUID();
  const [proposal] = await streamProposals({
    conversationId,
    prompt: "Build a pump with a seal and a spare",
    context: { workspaceId: "ws-1", locale: "en" },
  });
  if (!proposal) throw new Error("the agent did not propose the plan");
  return { conversationId, proposalTurnId: proposal.id, callIds, tag };
}

async function streamProposals(payload: Readonly<Record<string, unknown>>) {
  const csrfToken = generateToken();
  const authJwt = await stack.jwt.sign(user);
  const fetchImpl = (async (url: unknown, init?: RequestInit) =>
    stack.app.request(String(url), {
      ...(init ?? {}),
      headers: {
        ...(init?.headers ?? {}),
        Cookie: `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`,
      },
    })) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const proposals = [];
  for await (const frame of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(frame) && frame.payload.kind === "proposal") proposals.push(frame);
  }
  return proposals;
}

// Tests share one tenant, so each plan tags its record names and reads back only its own.
const names = async (qn: string, tag: string): Promise<readonly string[]> =>
  (await stack.http.queryOk<{ rows: readonly { name: string }[] }>(qn, {}, user)).rows
    .map((row) => row.name)
    .filter((name) => name.endsWith(tag))
    .map((name) => name.slice(0, name.length - tag.length - 1))
    .sort();

describe("partial approval of a plan", () => {
  test("another turn taking the seq of the held-back offer does not swallow the offer", async () => {
    const plan = await proposePlan([
      { id: "toolu_gadget", name: BUILD_GADGET_TOOL, input: { name: "pump-seq" } },
      { id: "toolu_retire", name: RETIRE_GADGET_TOOL, input: { id: "$step1.id" } },
    ]);
    const { conversationId, proposalTurnId } = plan;
    await stack.http.writeOk(APPROVE_QN, { conversationId, proposalTurnId }, user);
    // Fails only the first insert of the offer: a sequence survives the rolled-back transaction.
    const once = `seq_taken_once_${randomUUID().replaceAll("-", "")}`;
    await executeRawQuery(stack.db, `CREATE SEQUENCE ${once}`);
    await executeRawQuery(
      stack.db,
      `CREATE FUNCTION ${once}() RETURNS trigger AS $$ BEGIN
         IF NEW.kind = 'proposal' AND NEW.conversation_id = '${conversationId}' AND nextval('${once}') = 1 THEN
           RAISE unique_violation;
         END IF;
         RETURN NEW;
       END; $$ LANGUAGE plpgsql`,
    );
    await executeRawQuery(
      stack.db,
      `CREATE TRIGGER ${once} BEFORE INSERT ON ai_agent_turns FOR EACH ROW EXECUTE FUNCTION ${once}()`,
    );
    try {
      const offers = await streamProposals({
        conversationId,
        context: { workspaceId: "ws-1", locale: "en" },
      });
      expect(offers).toHaveLength(1);
    } finally {
      await executeRawQuery(stack.db, `DROP TRIGGER IF EXISTS ${once} ON ai_agent_turns`);
      await executeRawQuery(stack.db, `DROP FUNCTION IF EXISTS ${once}()`);
      await executeRawQuery(stack.db, `DROP SEQUENCE IF EXISTS ${once}`);
    }
  });

  test("the events of an approved step record the write channel agent", async () => {
    const plan = await proposePlan();
    await stack.http.writeOk(
      APPROVE_QN,
      {
        conversationId: plan.conversationId,
        proposalTurnId: plan.proposalTurnId,
        toolCallIds: [plan.callIds.gadget],
      },
      user,
    );

    const events = await selectMany(stack.db, eventsTable, { aggregateType: GADGET });
    const pumpEvents = events.filter((event) =>
      JSON.stringify(event["payload"]).includes(`pump-${plan.tag}`),
    );
    expect(pumpEvents.length).toBeGreaterThan(0);
    for (const event of pumpEvents) {
      expect(event["metadata"]).toMatchObject({ channel: "agent" });
    }
  });

  test("stores no tool images and keeps the changed record of approved steps", async () => {
    const plan = await proposePlan([
      { id: "toolu_sheet", name: INSPECT_SHEET_TOOL, input: {} },
      { id: "toolu_advance", name: ADVANCE_STEP_TOOL, input: {} },
    ]);
    await stack.http.writeOk(
      APPROVE_QN,
      { conversationId: plan.conversationId, proposalTurnId: plan.proposalTurnId },
      user,
    );

    const { rows } = await stack.http.queryOk<{
      rows: readonly { conversationId: string; kind: string; payload: string }[];
    }>(TURN_LIST_QN, {}, user);
    const toolTurns = rows.filter(
      (row) => row.conversationId === plan.conversationId && row.kind === "tool",
    );
    expect(JSON.stringify(toolTurns)).not.toContain(SHEET_IMAGE);
    const payloads = toolTurns.map(
      (row) => JSON.parse(row.payload) as { toolCallId: string; data?: unknown },
    );
    expect(payloads.find((payload) => payload.toolCallId === "toolu_sheet")).toMatchObject({
      data: { pages: 1 },
      toolImages: { count: 1 },
    });
    expect(payloads.find((payload) => payload.toolCallId === "toolu_advance")).toMatchObject({
      data: { changedRecord: CHANGED_RECORD },
    });
  });

  test("runs the ticked steps and stores the others as declined", async () => {
    const plan = await proposePlan();
    const approved = await stack.http.writeOk<{
      results: readonly { toolCallId: string; ok: boolean }[];
    }>(
      APPROVE_QN,
      {
        conversationId: plan.conversationId,
        proposalTurnId: plan.proposalTurnId,
        toolCallIds: [plan.callIds.gadget, plan.callIds.part],
      },
      user,
    );
    expect(approved.results.map((result) => [result.toolCallId, result.ok])).toEqual([
      [plan.callIds.gadget, true],
      [plan.callIds.part, true],
    ]);
    expect(await names(GADGET_LIST_QN, plan.tag)).toEqual(["pump"]);
    expect(await names(PART_LIST_QN, plan.tag)).toEqual(["seal"]);

    const { rows } = await stack.http.queryOk<{
      rows: readonly {
        conversationId: string;
        kind: string;
        answersTurnId: string | null;
        payload: string;
      }[];
    }>(TURN_LIST_QN, {}, user);
    const declined = rows
      .filter((row) => row.conversationId === plan.conversationId && row.kind === "tool")
      .map((row) => JSON.parse(row.payload) as { toolCallId: string; declined?: boolean })
      .filter((payload) => payload.declined === true);
    expect(declined.map((payload) => payload.toolCallId)).toEqual([plan.callIds.spare]);

    const history = await stack.http.queryOk<{ readonly turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId: plan.conversationId },
      user,
    );
    const reloaded = decidedProposalFromHistory(
      plan.proposalTurnId,
      [plan.callIds.gadget, plan.callIds.part, plan.callIds.spare],
      history.turns,
    );
    expect(reloaded?.outcomes).toEqual({
      [plan.callIds.gadget]: "approved",
      [plan.callIds.part]: "approved",
      [plan.callIds.spare]: "rejected",
    });

    const again = await stack.http.writeErr(
      APPROVE_QN,
      { conversationId: plan.conversationId, proposalTurnId: plan.proposalTurnId },
      user,
    );
    expect(again.details).toMatchObject({ reason: AGENT_REASONS.proposalAlreadyResolved });
  });

  test("refuses a step the proposal does not contain", async () => {
    const plan = await proposePlan();
    const refused = await stack.http.writeErr(
      APPROVE_QN,
      {
        conversationId: plan.conversationId,
        proposalTurnId: plan.proposalTurnId,
        toolCallIds: [plan.callIds.gadget, "toolu_foreign"],
      },
      user,
    );
    expect(refused.details).toMatchObject({ reason: AGENT_REASONS.selectionUnknownStep });
    expect(await names(GADGET_LIST_QN, plan.tag)).toEqual([]);
  });

  test("refuses an empty selection", async () => {
    const plan = await proposePlan();
    const refused = await stack.http.writeErr(
      APPROVE_QN,
      { conversationId: plan.conversationId, proposalTurnId: plan.proposalTurnId, toolCallIds: [] },
      user,
    );
    expect(refused.details).toMatchObject({ reason: AGENT_REASONS.selectionEmpty });
  });

  test("refuses a step that builds on a left-out step and leaves the plan open", async () => {
    const plan = await proposePlan();
    const refused = await stack.http.writeErr(
      APPROVE_QN,
      {
        conversationId: plan.conversationId,
        proposalTurnId: plan.proposalTurnId,
        toolCallIds: [plan.callIds.part],
      },
      user,
    );
    expect(refused.details).toMatchObject({ reason: AGENT_REASONS.selectionDependency });
    expect(await names(PART_LIST_QN, plan.tag)).toEqual([]);

    const whole = await stack.http.writeOk<{ results: readonly { ok: boolean }[] }>(
      APPROVE_QN,
      { conversationId: plan.conversationId, proposalTurnId: plan.proposalTurnId },
      user,
    );
    expect(whole.results.every((result) => result.ok)).toBe(true);
    expect(await names(GADGET_LIST_QN, plan.tag)).toEqual(["pump", "spare"]);
  });

  test("a failed step whose error turn cannot be saved still reports the committed steps", async () => {
    const plan = await proposePlan([
      { id: "toolu_first", name: BUILD_GADGET_TOOL, input: { name: "kept" } },
      { id: "toolu_broken", name: BUILD_GADGET_TOOL, input: {} },
    ]);
    const rejectTrigger = `reject_error_turn_${randomUUID().replaceAll("-", "")}`;
    await executeRawQuery(
      stack.db,
      `CREATE FUNCTION ${rejectTrigger}() RETURNS trigger AS $$ BEGIN
         IF NEW.kind = 'error' AND NEW.conversation_id = '${plan.conversationId}' THEN
           RAISE EXCEPTION 'error turn rejected by test';
         END IF;
         RETURN NEW;
       END; $$ LANGUAGE plpgsql`,
    );
    await executeRawQuery(
      stack.db,
      `CREATE TRIGGER ${rejectTrigger} BEFORE INSERT ON ai_agent_turns FOR EACH ROW EXECUTE FUNCTION ${rejectTrigger}()`,
    );
    try {
      const approved = await stack.http.writeOk<{
        results: readonly { toolCallId: string; ok: boolean }[];
      }>(
        APPROVE_QN,
        { conversationId: plan.conversationId, proposalTurnId: plan.proposalTurnId },
        user,
      );
      expect(approved.results.map((result) => [result.toolCallId, result.ok])).toEqual([
        ["toolu_first", true],
        ["toolu_broken", false],
      ]);
    } finally {
      await executeRawQuery(stack.db, `DROP TRIGGER IF EXISTS ${rejectTrigger} ON ai_agent_turns`);
      await executeRawQuery(stack.db, `DROP FUNCTION IF EXISTS ${rejectTrigger}()`);
    }
  });

  test("a failed write of a left-out step rolls the approval back and the plan can be approved again", async () => {
    const plan = await proposePlan();
    const ticked = [plan.callIds.gadget, plan.callIds.part];
    // A real database failure on the declined tool turn: the approval turn is a text turn and passes.
    // Scoped to this conversation and uniquely named so a parallel file on the same database is unaffected.
    const rejectTrigger = `reject_tool_turn_${randomUUID().replaceAll("-", "")}`;
    await executeRawQuery(
      stack.db,
      `CREATE FUNCTION ${rejectTrigger}() RETURNS trigger AS $$ BEGIN
         IF NEW.kind = 'tool' AND NEW.conversation_id = '${plan.conversationId}' THEN
           RAISE EXCEPTION 'tool turn rejected by test';
         END IF;
         RETURN NEW;
       END; $$ LANGUAGE plpgsql`,
    );
    await executeRawQuery(
      stack.db,
      `CREATE TRIGGER ${rejectTrigger} BEFORE INSERT ON ai_agent_turns FOR EACH ROW EXECUTE FUNCTION ${rejectTrigger}()`,
    );
    try {
      await stack.http.writeErr(
        APPROVE_QN,
        {
          conversationId: plan.conversationId,
          proposalTurnId: plan.proposalTurnId,
          toolCallIds: ticked,
        },
        user,
      );
    } finally {
      await executeRawQuery(stack.db, `DROP TRIGGER IF EXISTS ${rejectTrigger} ON ai_agent_turns`);
      await executeRawQuery(stack.db, `DROP FUNCTION IF EXISTS ${rejectTrigger}()`);
    }

    const { rows } = await stack.http.queryOk<{
      rows: readonly { conversationId: string; answersTurnId: string | null }[];
    }>(TURN_LIST_QN, {}, user);
    expect(
      rows.filter(
        (row) =>
          row.conversationId === plan.conversationId && row.answersTurnId === plan.proposalTurnId,
      ),
    ).toEqual([]);
    expect(await names(GADGET_LIST_QN, plan.tag)).toEqual([]);

    const approved = await stack.http.writeOk<{ results: readonly { ok: boolean }[] }>(
      APPROVE_QN,
      {
        conversationId: plan.conversationId,
        proposalTurnId: plan.proposalTurnId,
        toolCallIds: ticked,
      },
      user,
    );
    expect(approved.results.every((result) => result.ok)).toBe(true);
    expect(await names(GADGET_LIST_QN, plan.tag)).toEqual(["pump"]);
  });

  test("another tenant cannot decide the plan", async () => {
    const plan = await proposePlan();
    const refused = await stack.http.writeErr(
      APPROVE_QN,
      {
        conversationId: plan.conversationId,
        proposalTurnId: plan.proposalTurnId,
        toolCallIds: [plan.callIds.gadget],
      },
      outsider,
    );
    expect(refused.details).toBeDefined();
    expect(await names(GADGET_LIST_QN, plan.tag)).toEqual([]);
  });
});
