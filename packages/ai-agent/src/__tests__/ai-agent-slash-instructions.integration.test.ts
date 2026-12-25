// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Over real HTTP + SSE with a mock provider: the app's compose-command instructions reach the model
// only for the roles that may run the command's write, and a hidden prompt is stored hidden but
// still sent to the model.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  type AgentSlashCommand,
  type AgentTurn,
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
  createMockProvider,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  capCounterEntity,
  createCapCounterFeature,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { defineFeature, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { visibleTranscriptTurns } from "../lib/proposal-outcome.ts";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

const PLAN_VISIT_QN = "visits:write:plan-visit";

const visitsFeature = defineFeature("visits", (r) => {
  r.writeHandler({
    name: "plan-visit",
    schema: z.object({ note: z.string() }),
    access: { roles: ["TenantAdmin"] },
    description: "Plan a visit.",
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
});

const SLASH_COMMANDS: readonly AgentSlashCommand[] = [
  {
    id: "summary",
    label: "Summary",
    action: { kind: "compose", instruction: "OPEN-INSTRUCTION summarize the open visits" },
  },
  {
    id: "schedule",
    label: "Schedule",
    action: {
      kind: "compose",
      instruction: "ADMIN-INSTRUCTION plan the visit",
      handlerQn: PLAN_VISIT_QN,
    },
  },
];

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature({ slashCommands: SLASH_COMMANDS }),
      visitsFeature,
      mockProviderFeature,
    ],
    {
      includeBundled: false,
      extraContext: ({ registry }: { readonly registry: Registry }) => {
        const resolver = createConfigResolver();
        return {
          configResolver: resolver,
          configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        };
      },
    },
  );
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, capCounterEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(stack.db, promptTemplateVersionEntity, "prompt-template-version");
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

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

async function selectMockProvider(forUser: ReturnType<typeof admin>) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    forUser,
  );
}

async function streamTurns(
  user: ReturnType<typeof admin>,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = "test-csrf-token";
  const fetchImpl = (async (url: unknown, init?: RequestInit) =>
    stack.app.request(String(url), {
      ...(init ?? {}),
      headers: {
        ...(init?.headers ?? {}),
        Cookie: `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`,
      },
    })) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, {
    locale: "en",
    ...payload,
  })) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

const END_TURN_RESPONSE = {
  text: "Ok.",
  toolCalls: [],
  usage: { inputTokens: 0, outputTokens: 0 },
  stopReason: "end_turn",
} as const;

function lastRequestJson(): string {
  const request = mockProvider.requests.at(-1);
  if (!request) throw new Error("no provider request");
  return JSON.stringify(request.cacheable);
}

describe("slash command instructions in the provider request", () => {
  test("a role that may run the command's write gets its instruction", async () => {
    const user = admin(93001);
    await selectMockProvider(user);
    mockProvider.script(END_TURN_RESPONSE);
    await streamTurns(user, { conversationId: randomUUID(), prompt: "/Schedule Friday" });

    const sent = lastRequestJson();
    expect(sent).toContain("SLASH COMMANDS");
    expect(sent).toContain("OPEN-INSTRUCTION");
    expect(sent).toContain("ADMIN-INSTRUCTION");
  });

  test("a role without access to the write only gets the ungated instruction", async () => {
    const user = plainUser(93002);
    await selectMockProvider(admin(93002));
    mockProvider.script(END_TURN_RESPONSE);
    await streamTurns(user, { conversationId: randomUUID(), prompt: "/Summary" });

    const sent = lastRequestJson();
    expect(sent).toContain("OPEN-INSTRUCTION");
    expect(sent).not.toContain("ADMIN-INSTRUCTION");
  });
});

describe("hidePrompt", () => {
  test("the user turn is stored hidden, left out of the transcript, and still sent to the model", async () => {
    const user = admin(93003);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const hiddenPrompt = "HIDDEN-PROMPT-TEXT";

    mockProvider.script(END_TURN_RESPONSE);
    await streamTurns(user, { conversationId, prompt: hiddenPrompt, hidePrompt: true });

    const listed = await stack.http.queryOk<{ turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId },
      user,
    );
    const stored = listed.turns.find((turn) => turn.role === "user");
    expect(stored?.payload).toMatchObject({ kind: "text", text: hiddenPrompt, hidden: true });
    expect(visibleTranscriptTurns(listed.turns).some((turn) => turn.role === "user")).toBe(false);

    mockProvider.script(END_TURN_RESPONSE);
    await streamTurns(user, { conversationId, prompt: "Next question" });
    expect(lastRequestJson()).toContain(hiddenPrompt);
  });
});
