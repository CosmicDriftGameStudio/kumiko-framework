// ai-agent-turn GDPR hooks (Art. 20 export / Art. 17 erasure) — per-user via
// authorId (unlike credit/folders' tenant-scoped model). Seeds rows directly
// (no need to exercise the LLM tool-loop) and proves export/delete/anonymize
// only ever touch the calling user's own turns.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  createEventStoreExecutor,
  createTenantDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type TenantId,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { aiAgentTurnAggregateId } from "../conversation-ownership.ts";
import { aiAgentTurnTableFromRegistry } from "../feature.ts";
import {
  aiAgentTurnDeleteHook,
  aiAgentTurnExportHook,
} from "../hooks/ai-agent-turn.userdata-hook.ts";
import { aiAgentConversationEntity, aiAgentTurnEntity, createAiAgentFeature } from "../index.ts";

const TENANT = "00000000-0000-4000-8000-0000000000a1" as TenantId;

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createCapCounterFeature(),
      createAiAgentFeature(),
    ],
    { includeBundled: false },
  );
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentTurnEntity, "ai-agent-turn");
  await unsafeCreateEntityTable(stack.db, aiAgentConversationEntity, "ai-agent-conversation");
});

afterAll(async () => {
  await stack.cleanup();
});

// Every test owns fresh user and conversation ids, so no table cleanup is needed.
const tenantDb = () => createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" });

async function seedTurn(authorId: string): Promise<string> {
  const conversationId = randomUUID();
  const id = aiAgentTurnAggregateId(TENANT, conversationId, 1);
  const created = await createEventStoreExecutor(
    aiAgentTurnTableFromRegistry(stack.registry),
    aiAgentTurnEntity,
    { entityName: "ai-agent-turn" },
  ).create(
    {
      id,
      conversationId,
      seq: 1,
      role: "user",
      kind: "text",
      payload: JSON.stringify({ kind: "text", text: "do the thing" }),
      authorId,
    },
    createSystemUser(TENANT),
    tenantDb(),
  );
  expect(created.isSuccess).toBe(true);
  return id;
}

async function existingIds(ids: readonly string[]): Promise<readonly string[]> {
  const rows = await selectMany<{ id: string }>(
    tenantDb(),
    aiAgentTurnTableFromRegistry(stack.registry),
    { tenantId: TENANT },
  );
  return rows.map((row) => row.id).filter((id) => ids.includes(id));
}

async function authorIdOf(id: string): Promise<string | null> {
  const rows = await selectMany<{ id: string; authorId: string | null }>(
    tenantDb(),
    aiAgentTurnTableFromRegistry(stack.registry),
    { tenantId: TENANT, id },
  );
  return rows[0]?.authorId ?? null;
}

const ctx = (userId: string): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" }),
  registry: stack.registry,
  tenantId: TENANT,
  userId,
});

describe("aiAgentTurnExportHook", () => {
  test("returns only the calling user's own turns", async () => {
    const userA = randomUUID();
    await seedTurn(userA);
    await seedTurn(randomUUID());

    const result = await aiAgentTurnExportHook(ctx(userA));
    expect(result?.entity).toBe("ai-agent-turn");
    expect(result?.rows.length).toBe(1);
  });

  test("returns null when the user has no turns", async () => {
    expect(await aiAgentTurnExportHook(ctx(randomUUID()))).toBeNull();
  });
});

describe("aiAgentTurnDeleteHook", () => {
  test("delete strategy purges only the requesting user's turns", async () => {
    const userA = randomUUID();
    const mine = await seedTurn(userA);
    const theirs = await seedTurn(randomUUID());

    await aiAgentTurnDeleteHook(ctx(userA), "delete");

    expect(await existingIds([mine, theirs])).toEqual([theirs]);
  });

  test("anonymize strategy severs the author link but keeps the row — a blockDelete retention hold requires the data to physically survive", async () => {
    const userA = randomUUID();
    const id = await seedTurn(userA);

    await aiAgentTurnDeleteHook(ctx(userA), "anonymize");

    expect(await existingIds([id])).toEqual([id]);
    expect(await authorIdOf(id)).toBeNull();
  });
});
