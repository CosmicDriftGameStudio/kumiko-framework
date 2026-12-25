// ai-agent-permission GDPR hooks (Art. 20 export / Art. 17 erasure) —
// scope:"user" rules only. Seeds rows through the event-store executor (so every
// aggregate has its event stream) and proves export/delete only ever touch the
// calling user's own rules, leaving tenant-scoped rules and other users' rules
// untouched. Mirrors ai-agent-turn-userdata.integration.test.ts.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  asRawClient,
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
import {
  aiAgentPermissionDeleteHook,
  aiAgentPermissionExportHook,
} from "../hooks/ai-agent-permission.userdata-hook.ts";
import { createAiAgentFeature } from "../index.ts";
import {
  AI_AGENT_PERMISSION_ENTITY_NAME,
  aiAgentPermissionEntity,
  aiAgentPermissionTableFromRegistry,
} from "../permission-entity.ts";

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
  await unsafeCreateEntityTable(stack.db, aiAgentPermissionEntity, "ai-agent-permission");
});

afterAll(async () => {
  await stack.cleanup();
});

// Every test owns fresh user and handler ids, so no table cleanup is needed.
const tenantDb = () => createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" });

async function seedPermission(
  scope: "user" | "tenant",
  ownerUserId: string,
  handlerQn: string,
): Promise<string> {
  const id = randomUUID();
  const created = await createEventStoreExecutor(
    aiAgentPermissionTableFromRegistry(stack.registry),
    aiAgentPermissionEntity,
    { entityName: AI_AGENT_PERMISSION_ENTITY_NAME },
  ).create(
    { id, handlerQn, scope, ownerUserId, decision: "always" },
    createSystemUser(TENANT),
    tenantDb(),
  );
  expect(created.isSuccess).toBe(true);
  return id;
}

async function existingIds(ids: readonly string[]): Promise<readonly string[]> {
  const rows = await selectMany<{ id: string }>(
    tenantDb(),
    aiAgentPermissionTableFromRegistry(stack.registry),
    { tenantId: TENANT },
  );
  return rows.map((row) => row.id).filter((id) => ids.includes(id));
}

async function ownerUserIdOf(id: string): Promise<string | null> {
  const rows = await selectMany<{ ownerUserId: string | null }>(
    tenantDb(),
    aiAgentPermissionTableFromRegistry(stack.registry),
    { tenantId: TENANT, id },
  );
  return rows[0]?.ownerUserId ?? null;
}

async function eventTypesOf(id: string): Promise<readonly string[]> {
  const rows = await asRawClient(stack.db).unsafe(
    `SELECT type FROM kumiko_events WHERE aggregate_id = $1 ORDER BY version`,
    [id],
  );
  return (rows as ReadonlyArray<{ type: string }>).map((row) => row.type);
}

const ctx = (userId: string): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" }),
  registry: stack.registry,
  tenantId: TENANT,
  userId,
});

describe("aiAgentPermissionExportHook", () => {
  test("returns only the calling user's own scope:\"user\" rules — not tenant rules or other users' rules", async () => {
    const userA = randomUUID();
    const mine = await seedPermission("user", userA, "widget:activate");
    await seedPermission("user", randomUUID(), "widget:activate");
    await seedPermission("tenant", "", `widget:tenant-${randomUUID()}`);

    const result = await aiAgentPermissionExportHook(ctx(userA));
    expect(result?.entity).toBe("ai-agent-permission");
    expect(result?.rows.map((row) => row["id"])).toEqual([mine]);
  });

  test("returns null when the user has no own rules, even though a tenant rule exists", async () => {
    await seedPermission("tenant", "", `widget:tenant-${randomUUID()}`);

    expect(await aiAgentPermissionExportHook(ctx(randomUUID()))).toBeNull();
  });
});

describe("aiAgentPermissionDeleteHook", () => {
  test("delete strategy purges only the requesting user's rules — tenant and other users' rules survive", async () => {
    const userA = randomUUID();
    const mine = await seedPermission("user", userA, "widget:activate");
    const otherUsers = await seedPermission("user", randomUUID(), "widget:activate");
    const tenantRule = await seedPermission("tenant", "", `widget:tenant-${randomUUID()}`);

    await aiAgentPermissionDeleteHook(ctx(userA), "delete");

    expect([...(await existingIds([mine, otherUsers, tenantRule]))].sort()).toEqual(
      [otherUsers, tenantRule].sort(),
    );
  });

  test("erasure goes through the event stream: the user's aggregate is forgotten, the others' are not", async () => {
    const userA = randomUUID();
    const mine = await seedPermission("user", userA, "widget:activate");
    const otherUsers = await seedPermission("user", randomUUID(), "widget:activate");

    await aiAgentPermissionDeleteHook(ctx(userA), "delete");

    const mineTypes = await eventTypesOf(mine);
    expect(mineTypes).toContain("ai-agent-permission.created");
    expect(mineTypes).toContain("ai-agent-permission.forgotten");
    expect(await eventTypesOf(otherUsers)).not.toContain("ai-agent-permission.forgotten");
  });

  test("anonymize strategy deletes the user-scoped rows too, instead of severing owner_user_id — tenant rule survives with owner_user_id ''", async () => {
    const userA = randomUUID();
    const userRowId = await seedPermission("user", userA, "widget:activate");
    const tenantRowId = await seedPermission("tenant", "", `widget:tenant-${randomUUID()}`);

    await aiAgentPermissionDeleteHook(ctx(userA), "anonymize");

    expect(await existingIds([userRowId, tenantRowId])).toEqual([tenantRowId]);
    expect(await ownerUserIdOf(tenantRowId)).toBe("");
  });
});
