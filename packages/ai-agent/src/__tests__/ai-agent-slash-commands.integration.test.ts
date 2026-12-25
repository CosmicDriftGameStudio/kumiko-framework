// `ai-agent:query:slash-commands` over real HTTP: a command shows only while the agent could run its
// action for the caller (role, mode, permission rule).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  type AgentSlashCommand,
  AI_AGENT_MODE_CONFIG_KEY,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  createAiAgentFeature,
  SET_PERMISSION_QN,
  SLASH_COMMANDS_QN,
  type SlashCommandsResult,
} from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";

const PLAN_VISIT_QN = "visits:write:plan-visit";

const visitsFeature = defineFeature("visits", (r) => {
  r.writeHandler({
    name: "plan-visit",
    schema: z.object({ note: z.string() }),
    access: { roles: ["User"] },
    description: "Plan a visit.",
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
  r.screen({
    id: "plan-visit-form",
    type: "actionForm",
    handler: PLAN_VISIT_QN,
    fields: { note: { type: "text" } },
    layout: { sections: [{ title: "Plan", fields: ["note"] }] },
  });
  r.screen({
    id: "visit-report",
    type: "custom",
    renderer: { react: "stub" },
    access: { roles: ["TenantAdmin"] },
  });
});

const SLASH_COMMANDS: readonly AgentSlashCommand[] = [
  {
    id: "plan-visit",
    label: "Besuch planen",
    description: "Opens the visit form",
    action: { kind: "open_form", handlerQn: PLAN_VISIT_QN, prefill: { note: "Vor Ort" } },
  },
  {
    id: "report",
    label: "Besuchsbericht",
    action: { kind: "navigate", screenId: "visits:screen:visit-report" },
  },
];

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature({ slashCommands: SLASH_COMMANDS }),
      visitsFeature,
    ],
    {
      includeBundled: false,
      extraContext: ({ registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      }),
    },
  );
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(stack.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(stack.db, { configValuesTable });
});

afterAll(async () => {
  await stack.cleanup();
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

async function commandIds(user: ReturnType<typeof admin>): Promise<readonly string[]> {
  const result = await stack.http.queryOk<SlashCommandsResult>(SLASH_COMMANDS_QN, {}, user);
  return result.commands.map((command) => command.id);
}

describe("ai-agent:query:slash-commands", () => {
  test("resolves each command to its qualified screen", async () => {
    const result = await stack.http.queryOk<SlashCommandsResult>(SLASH_COMMANDS_QN, {}, admin(1));
    expect(result.commands).toEqual([
      {
        id: "plan-visit",
        label: "Besuch planen",
        description: "Opens the visit form",
        target: {
          kind: "open_form",
          screenId: "visits:screen:plan-visit-form",
          prefill: { note: "Vor Ort" },
        },
      },
      {
        id: "report",
        label: "Besuchsbericht",
        target: { kind: "navigate", screenId: "visits:screen:visit-report" },
      },
    ]);
  });

  test("a screen outside the caller's roles hides its command", async () => {
    expect(await commandIds(plainUser(1))).toEqual(["plan-visit"]);
  });

  test("read-only mode hides open_form commands, navigate stays", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: AI_AGENT_MODE_CONFIG_KEY, value: "read-only" },
      admin(2),
    );
    expect(await commandIds(admin(2))).toEqual(["report"]);
  });

  test("a never rule on the write hides its command", async () => {
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: PLAN_VISIT_QN, scope: "user", decision: "never" },
      plainUser(3),
    );
    expect(await commandIds(plainUser(3))).toEqual([]);
    expect(await commandIds(admin(3))).toEqual(["plan-visit", "report"]);
  });
});
