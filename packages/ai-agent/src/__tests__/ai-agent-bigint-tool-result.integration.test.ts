// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A tool result that carries a JS bigint must reach the stored tool turn and the model the way an
// HTTP client sees it. In-process queries hand the agent the raw driver values: a money column of
// an eagerloaded reference (`_refs`) is a bigint, and a custom handler can return one directly.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  type AiAgentTurnRow,
  createAiAgentFeature,
  TOOL_CALL_LIST_QN,
  TURN_LIST_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  createEntity,
  createMoneyField,
  createReferenceField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";
import {
  selectMockProviderOn,
  streamTurnsOn,
  type TestUser,
  tenantUser,
} from "./attachment-stack-helpers.ts";
import { sentTurns } from "./sent-turns.ts";

const FEATURE = "biginttest";
// The catalog names an entity detail handler after its entity, like `get_lead`.
const INQUIRY_DETAIL_TOOL_NAME = "get_inquiry";
const LEDGER_TOTAL_QN = `${FEATURE}:query:ledger-total`;
const CAR_PRICE_MINOR = 1_250_000;
// One past Number.MAX_SAFE_INTEGER: a JS number cannot hold it.
const LEDGER_TOTAL_MINOR = 9_007_199_254_740_993n;

const carEntity = createEntity({
  name: "car",
  table: "ai_agent_test_bigint_cars",
  fields: {
    model: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    price: createMoneyField({ required: true }),
  },
});

const inquiryEntity = createEntity({
  name: "inquiry",
  table: "ai_agent_test_bigint_inquiries",
  fields: {
    note: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    carId: createReferenceField({
      entity: `${FEATURE}:car`,
      personal: false,
      reason: "test_fixture",
    }),
  },
});

const bigintTestFeature = defineFeature(FEATURE, (r) => {
  const crudAccess = {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: true },
  } as const;
  r.crud(carEntity, crudAccess);
  r.crud(inquiryEntity, crudAccess);
  r.queryHandler({
    name: "ledger-total",
    schema: z.object({}),
    handler: async () => ({ totalMinor: LEDGER_TOTAL_MINOR }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "The ledger total in minor units.",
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
    [aiFoundationFeature, createAiAgentFeature(), bigintTestFeature, mockProviderFeature],
    { entities: [carEntity, inquiryEntity] },
  );
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

const tenantAdmin = (tenantNumber: number) => tenantUser(tenantNumber, 1, ["User", "TenantAdmin"]);

async function runToolThenAnswer(
  user: TestUser,
  toolName: string,
  input: Readonly<Record<string, unknown>>,
): Promise<string> {
  await selectMockProviderOn(stack, user);
  mockProvider.scriptToolCall(toolName, input);
  mockProvider.script({
    text: "Here it is.",
    toolCalls: [],
    usage: { inputTokens: 5, outputTokens: 5 },
    stopReason: "end_turn",
  });
  const conversationId = randomUUID();
  const turns = await streamTurnsOn(stack, user, {
    conversationId,
    prompt: "Show it",
    context: { workspaceId: "ws-1", locale: "en" },
  });
  expect(turns.at(-1)?.payload).toMatchObject({ kind: "text", text: "Here it is." });
  return conversationId;
}

function toolResultSentToModel(): unknown {
  const results = sentTurns(mockProvider.requests.at(-1)).flatMap((message) =>
    typeof message.content === "string"
      ? []
      : message.content.flatMap((block) => (block.type === "tool_result" ? [block.content] : [])),
  );
  expect(results).toHaveLength(1);
  return JSON.parse(results[0] ?? "null");
}

async function storedToolTurnData(user: TestUser, conversationId: string): Promise<unknown> {
  const turns = await stack.http.queryOk<{ readonly rows: readonly AiAgentTurnRow[] }>(
    TURN_LIST_QN,
    {},
    user,
  );
  const toolTurns = turns.rows.filter(
    (row) => row.conversationId === conversationId && row.kind === "tool",
  );
  expect(toolTurns).toHaveLength(1);
  return z
    .object({ ok: z.literal(true), data: z.unknown() })
    .parse(JSON.parse(toolTurns[0]?.payload ?? "null")).data;
}

async function toolCallOutcomes(
  user: TestUser,
  conversationId: string,
): Promise<readonly string[]> {
  const audit = await stack.http.queryOk<{
    readonly rows: readonly { readonly conversationId: string; readonly outcome: string }[];
  }>(TOOL_CALL_LIST_QN, {}, user);
  return audit.rows.filter((row) => row.conversationId === conversationId).map((r) => r.outcome);
}

const inquiryWithCarPrice = z.object({
  note: z.string(),
  _refs: z.object({ carId: z.object({ price: z.unknown() }) }),
});

describe("ai-agent tool results with bigint values", () => {
  test("a detail tool whose eagerloaded reference holds a money column stores its turn and shows the model the amount", async () => {
    const user = tenantAdmin(48801);
    const car = await stack.http.writeOk<{ readonly id: string }>(
      `${FEATURE}:write:car:create`,
      { model: "Golf", price: { amount: CAR_PRICE_MINOR, currency: "EUR" } },
      user,
    );
    const inquiry = await stack.http.writeOk<{ readonly id: string }>(
      `${FEATURE}:write:inquiry:create`,
      { note: "Is it still available?", carId: car.id },
      user,
    );

    const conversationId = await runToolThenAnswer(user, INQUIRY_DETAIL_TOOL_NAME, {
      id: inquiry.id,
    });

    const sent = inquiryWithCarPrice.parse(toolResultSentToModel());
    expect(sent._refs.carId.price).toEqual({ amount: CAR_PRICE_MINOR, currency: "EUR" });
    const stored = inquiryWithCarPrice.parse(await storedToolTurnData(user, conversationId));
    expect(stored._refs.carId.price).toEqual({ amount: CAR_PRICE_MINOR, currency: "EUR" });
    expect(await toolCallOutcomes(user, conversationId)).toEqual(["ok"]);
  });

  test("a bigint beyond the safe integer range reaches the model and the stored turn as its exact decimal string", async () => {
    const user = tenantAdmin(48802);

    const conversationId = await runToolThenAnswer(user, toolNameForQn(LEDGER_TOTAL_QN), {});

    const expected = { totalMinor: LEDGER_TOTAL_MINOR.toString() };
    expect(toolResultSentToModel()).toEqual(expected);
    expect(await storedToolTurnData(user, conversationId)).toEqual(expected);
    expect(await toolCallOutcomes(user, conversationId)).toEqual(["ok"]);
  });
});
