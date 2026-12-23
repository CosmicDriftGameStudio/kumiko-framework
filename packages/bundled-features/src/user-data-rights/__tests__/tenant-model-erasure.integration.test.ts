// Configurable tenant-occupancy model for GDPR forget (Art. 17).
//
// A tenant-scoped contributor (e.g. credit) has no per-user column to anonymize,
// so per-user erasure of tenant data is only safe when the tenant has exactly
// one user. The app declares that via the `tenantModel` config; the forget
// pipeline refines it per-tenant with a runtime sole-member check before handing
// `ctx.tenantModel` to each delete-hook.
//
// This drives the REAL config resolution (appOverride → resolveAppTenantModel)
// and the REAL forget pipeline (sole-member refinement → ctx.tenantModel →
// contributor delete) — NOT a hand-set ctx, which would prove the hook's `if`
// but not that the config string + system-scope resolution actually carry the
// value (the failure mode that shipped the ctx.config export bug).

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
  entityEventName,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  bridgeStub,
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  EXT_USER_DATA,
  type JobContext,
  SYSTEM_USER_ID,
  type TenantId,
  type UserDataDeleteHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  resetTestTables,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { buildEnvConfigOverrides } from "../../config/app-overrides.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/index.ts";
import { resolveAppTenantModel } from "../lib/resolve-tenant-model.ts";
import { runForgetCleanup } from "../run-forget-cleanup.ts";
import { TENANT_MODEL_CONFIG_KEY, UserDataRightsJobs } from "../web/constants.ts";
import { createForgetSeeders, nowInstant } from "./forget-test-helpers.ts";

const TENANT = "00000000-0000-4000-8000-0000000000c1";
const FORGET_USER = "cccccccc-cccc-4ccc-8ccc-0000000000c1";
const CO_MEMBER = "cccccccc-cccc-4ccc-8ccc-0000000000c2";
const TABLE = "read_dsgvo_tenant_scoped";

// Tenant-scoped contributor with NO per-user column — deletes by tenant only,
// and ONLY when this tenant is effectively single-user (mirrors credit).
const scopedEntity = createEntity({
  name: "tenant-scoped",
  table: TABLE,
  fields: {
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});

const scopedTable = buildEntityTable(scopedEntity);
const scopedExecutor = createEventStoreExecutor(scopedTable, scopedEntity, {
  entityName: "tenant-scoped",
});

const tenantScopedDeleteHook: UserDataDeleteHook = async (ctx) => {
  if (ctx.tenantModel !== "single-user") return; // shared tenant: erasing would hit co-members
  const rows = await ctx.db.selectMany<{ id: string }>(scopedTable, { tenantId: ctx.tenantId });
  const failures: string[] = [];
  for (const { id } of rows) {
    collectErasureFailure(
      await scopedExecutor.forget({ id }, createSystemUser(ctx.tenantId), ctx.db),
      "tenant-scoped",
      id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};

const contributorFeature = defineFeature("dsgvo-tenant-scoped", (r) => {
  r.entity(scopedEntity);
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "tenant-scoped",
    export: async () => null,
    delete: tenantScopedDeleteHook,
  });
});

const membershipExecutor = createEventStoreExecutor(
  tenantMembershipsTable,
  tenantMembershipEntity,
  {
    entityName: "tenant-membership",
  },
);

const seed = (db: unknown) =>
  // biome-ignore lint/suspicious/noExplicitAny: dummy writer; this contributor has no binaries.
  createForgetSeeders(db as any, { write: async () => {} });

const stack = setupTestStackForSuite(() => ({
  features: [
    createUserFeature(),
    ...userDataRightsFeatures(),
    createConfigFeature(),
    contributorFeature,
  ],
}));

beforeAll(async () => {
  await unsafeCreateEntityTable(stack.db, tenantMembershipEntity);
});

beforeEach(async () => {
  await resetEventStore(stack, [TABLE]);
  await resetTestTables(stack.db, ["read_tenant_memberships", "read_users"]);
});

async function rowCount(): Promise<number> {
  const rows = await asRawClient(stack.db).unsafe(`SELECT id FROM ${TABLE} WHERE tenant_id = $1`, [
    TENANT,
  ]);
  return (rows as ReadonlyArray<unknown>).length;
}

// One tenant-scoped row plus a user whose forget request is due.
async function seedRowAndForgetUser(rowId: string): Promise<void> {
  await seedRowViaEventStore(stack.db, scopedTable, { id: rowId, tenantId: TENANT, name: "loan" });
  await seed(stack.db).seedForgetUser(FORGET_USER);
}

// Real event-store membership, unlike the eventless seedMembership() projection seed: the history
// check reads `tenant-membership.created` events.
const join = (userId: string, by = createSystemUser(TENANT)) =>
  seedTenantMembership(stack.db, { userId, tenantId: TENANT, roles: ["Member"], by });

// Mirrors removeMemberWrite: the projection row goes, the created-event survives.
async function removeMember(id: string, by = createSystemUser(TENANT)): Promise<void> {
  const tenantDb = createTenantDb({
    db: stack.db,
    tenantId: TENANT,
    mode: "system",
    reason: "test inspects rows of the erased tenant from outside its scope",
  });
  const deleteResult = await membershipExecutor.delete({ id }, by, tenantDb);
  if (!deleteResult.isSuccess) {
    throw new Error(`test setup: member removal failed: ${deleteResult.error.code}`);
  }
}

async function createdEventCount(): Promise<number> {
  const events = await asRawClient(stack.db).unsafe(
    `SELECT payload->>'userId' AS user_id FROM kumiko_events
      WHERE aggregate_type = 'tenant-membership' AND type = $1 AND payload->>'tenantId' = $2`,
    [entityEventName("tenant-membership", "created"), TENANT],
  );
  return events.length;
}

const liveMembers = () => selectMany(stack.db, tenantMembershipsTable, { tenantId: TENANT });

async function forget(tenantModel: "single-user" | "multi-user") {
  const result = await runForgetCleanup({
    db: stack.db,
    registry: stack.registry,
    now: nowInstant(),
    tenantModel,
  });
  expect(result.errors).toHaveLength(0);
  return result;
}

const resolveModel = (configResolver: ReturnType<typeof createConfigResolver>) =>
  resolveAppTenantModel({
    registry: stack.registry,
    configResolver,
    db: stack.db,
    userId: SYSTEM_USER_ID,
  });

describe("tenant-model config resolution (seam)", () => {
  test("appOverride single-user resolves through the real config resolver", async () => {
    const appOverrides = new Map([[TENANT_MODEL_CONFIG_KEY, "single-user"]]);
    expect(await resolveModel(createConfigResolver({ appOverrides }))).toBe("single-user");
  });

  test("no override falls back to the feature default (multi-user)", async () => {
    const resolver = createConfigResolver({ appOverrides: new Map() });
    expect(await resolveModel(resolver)).toBe("multi-user");
  });

  // At the real tenantModel key, so a key-qualification mismatch between the feature's `env`
  // declaration and the bridge fails here, not only on a stub registry.
  test("TENANT_MODEL env var bridges through the real registry to resolveAppTenantModel", async () => {
    const keyDef = stack.registry.getConfigKey(TENANT_MODEL_CONFIG_KEY);
    expect(keyDef).toBeDefined();
    expect(keyDef?.env).toBe("TENANT_MODEL");

    const overrides = buildEnvConfigOverrides(stack.registry, { TENANT_MODEL: "single-user" });
    expect(overrides.get(TENANT_MODEL_CONFIG_KEY)).toBe("single-user");

    const resolver = createConfigResolver({ appOverrides: overrides });
    expect(await resolveModel(resolver)).toBe("single-user");
  });
});

describe("forget pipeline honours the effective tenant model", () => {
  test("single-user + sole member → tenant-scoped rows erased", async () => {
    await seedRowAndForgetUser("dddddddd-dddd-4ddd-8ddd-0000000000c1");
    await seed(stack.db).seedMembership(FORGET_USER, TENANT);

    const result = await forget("single-user");

    expect(result.processedUserIds).toContain(FORGET_USER);
    expect(await rowCount()).toBe(0);
  });

  test("single-user but a co-member exists → rows preserved (sole-member guard)", async () => {
    await seedRowAndForgetUser("dddddddd-dddd-4ddd-8ddd-0000000000c2");
    await seed(stack.db).seedMembership(FORGET_USER, TENANT);
    await seed(stack.db).seedMembership(CO_MEMBER, TENANT);

    const result = await forget("single-user");

    expect(result.processedUserIds).toContain(FORGET_USER);
    // A stray invite made the config's claim false: the co-member's loan book must survive.
    expect(await rowCount()).toBe(1);
  });

  test("multi-user → tenant-scoped rows preserved", async () => {
    await seedRowAndForgetUser("dddddddd-dddd-4ddd-8ddd-0000000000c3");
    await seed(stack.db).seedMembership(FORGET_USER, TENANT);

    await forget("multi-user");

    expect(await rowCount()).toBe(1);
  });

  // Only 1 live membership remains, so a live-count-only check would call the tenant single-user
  // and wipe the co-member's row. The latch reads the payload tenantId: a real SystemAdmin
  // addMember bills the event to the actor's tenant.
  test.each<[string, string, TenantId]>([
    ["events of the tenant itself", "dddddddd-dddd-4ddd-8ddd-0000000000c5", TENANT],
    [
      "events of a cross-tenant SystemAdmin actor",
      "dddddddd-dddd-4ddd-8ddd-0000000000c6",
      "dddddddd-dddd-4ddd-8ddd-0000000000aa",
    ],
  ])("departed co-member's history preserves rows: %s", async (_case, rowId, actorTenant) => {
    await seedRowAndForgetUser(rowId);
    const by = createSystemUser(actorTenant);
    // FORGET_USER needs a `.created` event too, or the tenant only ever shows 1 historical member.
    await join(FORGET_USER, by);
    const coMember = await join(CO_MEMBER, by);
    await removeMember(coMember.id, by);
    expect((await liveMembers()).length).toBe(1);

    const result = await forget("single-user");

    expect(result.processedUserIds).toContain(FORGET_USER);
    expect(await rowCount()).toBe(1);
  });

  // Counting created-events instead of identities latched such a tenant to multi-user forever,
  // and every tenantScopedOnly erase hook skipped.
  test("single-user, sole member removed and re-added → rows still erased", async () => {
    await seedRowAndForgetUser("dddddddd-dddd-4ddd-8ddd-0000000000c7");
    const first = await join(FORGET_USER);
    await removeMember(first.id);
    await join(FORGET_USER);
    // Premise: 2 created-events, 1 distinct userId, 1 live member.
    expect(await createdEventCount()).toBe(2);
    expect((await liveMembers()).length).toBe(1);

    const result = await forget("single-user");

    expect(result.processedUserIds).toContain(FORGET_USER);
    expect(await rowCount()).toBe(0);
  });

  test("single-user, sole member, but a created-event with unreadable userId → rows preserved", async () => {
    await seedRowAndForgetUser("dddddddd-dddd-4ddd-8ddd-0000000000c8");
    await join(FORGET_USER);
    // A created-event without a readable userId may name a second member (fail-safe branch).
    await append(stack.db, {
      tenantId: TENANT,
      aggregateId: "eeeeeeee-eeee-4eee-8eee-0000000000c8",
      aggregateType: "tenant-membership",
      expectedVersion: 0,
      type: entityEventName("tenant-membership", "created"),
      payload: { tenantId: TENANT },
      metadata: { userId: "system" },
    });
    expect(await createdEventCount()).toBe(2);
    // Without exactly one live member the live gate would answer multi-user before the history
    // latch runs, and this test would prove nothing.
    expect((await liveMembers()).length).toBe(1);

    const result = await forget("single-user");

    expect(result.processedUserIds).toContain(FORGET_USER);
    expect(await rowCount()).toBe(1);
  });
});

// The tests above pass tenantModel literally; only this one runs the job's own glue
// (resolveAppTenantModel → runForgetCleanup), where a key mismatch would otherwise stay green.
describe("run-forget-cleanup job — real glue-code, not a hand-set tenantModel", () => {
  test("the registered job resolves tenantModel via resolveAppTenantModel and actually erases", async () => {
    await seedRowAndForgetUser("dddddddd-dddd-4ddd-8ddd-0000000000c4");
    await seed(stack.db).seedMembership(FORGET_USER, TENANT);

    const job = stack.registry.getJob(UserDataRightsJobs.runForgetCleanup);
    expect(job).toBeDefined();
    if (!job) return;

    const ctx: JobContext = {
      db: createTenantDb({
        db: stack.db,
        tenantId: TENANT,
        mode: "tenant",
        grants: {
          unsafeRaw: {
            reason: "executes overdue Art.17 forget requests across every tenant",
            grants: ["unsafeRaw"],
          },
        },
      }),
      registry: stack.registry,
      systemUser: { id: SYSTEM_USER_ID, tenantId: TENANT, roles: ["all"] },
      triggeredBy: null,
      attempt: 1,
      finalAttempt: true,
      defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
      canDefer: false,
      ...bridgeStub({
        services: {
          configResolver: createConfigResolver({
            appOverrides: new Map([[TENANT_MODEL_CONFIG_KEY, "single-user"]]),
          }),
        },
        log: {
          info() {},
          warn() {},
          error() {},
          debug() {},
          child(): JobContext["obs"]["log"] {
            return this;
          },
        },
      }),
    };
    await job.handler({}, ctx);

    expect(await rowCount()).toBe(0);
  });
});
