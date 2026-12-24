// On which tenant the streams live. A tenant's stream, row and search document live on
// SYSTEM_TENANT_ID whatever session tenant the SystemAdmin acts from; a membership lives on the
// member's tenant. backfillTenantStreamTenants moves what was written before that rule and
// archives membership streams a projection replay must not see.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  createEventStoreExecutor,
  entityEventName,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, archiveStream, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection, SEARCH_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  emptyStackBeforeEachTest,
  resetTestTables,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { DESTRUCTION_REQUESTED_EVENT_QN } from "../../tenant-lifecycle/constants.ts";
import { userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../membership-table.ts";
import { tenantEntity, tenantTable } from "../schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../seeding.ts";
import { backfillTenantStreamTenants } from "../stream-tenant-backfill.ts";
import { TenantHandlers, TenantQueries } from "../web/constants.ts";
import { tenantStage } from "./tenant-suite.ts";

const LIST = "tenant:query:tenant:list";
const DETAIL = "tenant:query:tenant:detail";
const SESSION_TENANT = testTenantId(7);
const admin: SessionUser = { ...TestUsers.systemAdmin, tenantId: SESSION_TENANT };

const stack = setupTestStackForSuite(() => ({
  features: identityFeatures(),
  searchConfig: {
    tenantId: SYSTEM_TENANT_ID,
    searchableFields: ["name"],
    rankingFields: ["name"],
  },
}));
const { rowsOf, query } = tenantStage(stack);
emptyStackBeforeEachTest(stack);
beforeEach(async () => stack.search.dropAllIndexes?.());

const membershipExecutor = createEventStoreExecutor(
  tenantMembershipsTable,
  tenantMembershipEntity,
  { entityName: "tenant-membership" },
);
const systemDbOf = (tenantId: TenantId) =>
  createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test writes streams of an explicitly named tenant",
  });

/** A membership written past seedTenantMembership, which would consult the event log. */
async function createMembership(
  userId: string,
  tenantId: TenantId,
  actorTenant: TenantId = tenantId,
): Promise<string> {
  const result = await membershipExecutor.create(
    { userId, tenantId, roles: JSON.stringify(["Admin"]) },
    createSystemUser(actorTenant),
    systemDbOf(tenantId),
  );
  if (!result.isSuccess) throw new Error(`membership create failed: ${result.error.code}`);
  return String(result.data["id"]);
}

/** The stream as [tenant, version, type], oldest first. */
async function streamOf(aggregateId: unknown) {
  const events = await selectMany<{ tenantId: string; version: number; type: string }>(
    stack.db,
    eventsTable,
    { aggregateId },
    { orderBy: { col: "id", direction: "asc" } },
  );
  return events.map(({ tenantId, version, type }) => [tenantId, version, type]);
}
const rowTenants = async (where?: { id: TenantId }) =>
  (await rowsOf(tenantTable, where)).map((row) => row["tenantId"]);

const settleSearch = () => drainEventConsumers(stack, [SEARCH_CONSUMER_NAME]);
const idsFrom = async (source: string, payload: object, caller: SessionUser) =>
  (await stack.http.queryOk<{ rows: readonly { id: string }[] }>(source, payload, caller)).rows.map(
    ({ id }) => id,
  );
const listed = (search: string) => idsFrom(LIST, { search }, admin);

type Detail = { name: string; isEnabled: boolean; version: number };
const detailOf = async (id: string) => {
  const { name, isEnabled, version } = await stack.http.queryOk<Detail>(DETAIL, { id }, admin);
  return { name, isEnabled, version };
};

describe("a SystemAdmin acting from a foreign session tenant", () => {
  subjectKeysForEachTest();

  test("create, search, rename, disable and enable all address the SYSTEM stream", async () => {
    const created = { key: "zephyr", name: "Zephyr Logistics" };
    const { create, update, disable, enable } = TenantHandlers;
    const { id } = await stack.http.writeOk<{ id: TenantId }>(create, created, admin);
    expect(await streamOf(id)).toEqual([[SYSTEM_TENANT_ID, 1, "tenant.created"]]);
    expect(await rowTenants({ id })).toEqual([SYSTEM_TENANT_ID]);
    await settleSearch();
    expect(await listed("zephyr")).toEqual([id]);

    const { version } = await detailOf(id);
    const name = "Borealis Freight";
    await stack.http.writeOk(update, { id, version, changes: { name } }, admin);
    expect(await detailOf(id)).toEqual({ name, isEnabled: true, version: version + 1 });
    await settleSearch();
    expect(await listed("borealis")).toEqual([id]);
    expect(await listed("zephyr")).toEqual([]);

    await stack.http.writeOk(disable, { id }, admin);
    expect(await detailOf(id)).toEqual({ name, isEnabled: false, version: version + 2 });
    await stack.http.writeOk(enable, { id }, admin);
    expect(await detailOf(id)).toEqual({ name, isEnabled: true, version: version + 3 });

    const streamTenants = (await streamOf(id)).map(([tenantId]) => tenantId);
    expect([...new Set(streamTenants)]).toStrictEqual([SYSTEM_TENANT_ID]);
  });
});

describe("global tenancy does not widen what others see", () => {
  subjectKeysForEachTest();
  const own = testTenantId(21);
  const callerWith = (role: string): SessionUser => ({
    ...TestUsers.user,
    tenantId: own,
    roles: [role],
  });

  beforeEach(async () => {
    await seedTenant(stack.db, { id: own, key: "own-co", name: "Own Co" });
    await seedTenant(stack.db, { id: testTenantId(22), key: "foreign-co", name: "Foreign Co" });
    await settleSearch();
  });

  test("tenant-directory and me expose only their own tenant to an Admin member", async () => {
    const userId = TestUsers.user.id;
    await seedTenantMembership(stack.db, { userId, tenantId: own, roles: ["Admin"] });
    const member = callerWith("Admin");
    expect(await stack.http.queryOk(TenantQueries.me, {}, member)).toMatchObject({ id: own });
    expect(await idsFrom(TenantQueries.tenantDirectory, {}, member)).toEqual([own]);
  });

  test("tenant-directory returns only the caller's tenant to a TenantAdmin", async () => {
    const { tenantDirectory } = TenantQueries;
    const caller = callerWith("TenantAdmin");
    expect(await idsFrom(tenantDirectory, { limit: 50 }, caller)).toEqual([own]);
    const search = { search: "foreign", limit: 50 };
    expect(await idsFrom(tenantDirectory, search, caller)).toEqual([]);
  });

  test("both tenant lists answer 403 to non-SystemAdmins, search included", async () => {
    const answers: string[] = [];
    for (const caller of [callerWith("TenantAdmin"), callerWith("User")]) {
      for (const list of [TenantQueries.list, LIST]) {
        answers.push(await query(list, {}, caller));
        answers.push(await query(list, { search: "foreign" }, caller));
      }
    }
    expect(answers).toEqual(Array(8).fill("403 access_denied"));
  });
});

describe("seeds address the SYSTEM stream", () => {
  subjectKeysForEachTest();

  test.each([
    ["without `by`", {}],
    ["with a foreign-tenant `by`", { by: createSystemUser(SESSION_TENANT) }],
  ])("seedTenant %s", async (_name, actor) => {
    const id = testTenantId(51);
    await seedTenant(stack.db, { id, key: "seeded", name: "Seeded Co", ...actor });
    expect(await streamOf(id)).toEqual([[SYSTEM_TENANT_ID, 1, "tenant.created"]]);
    expect(await rowTenants({ id })).toEqual([SYSTEM_TENANT_ID]);
  });

  test("seedUser without `by`, which also persists the write-gated fields", async () => {
    const gated = { emailVerified: true, passwordHash: "hash-value" };
    const person = { email: "gated@example.com", displayName: "Gated", roles: ["SystemAdmin"] };
    const { id } = await seedUser(stack.db, { ...person, ...gated });
    const streamTenants = (await streamOf(id)).map(([tenantId]) => tenantId);
    expect([...new Set(streamTenants)]).toStrictEqual([SYSTEM_TENANT_ID]);
    expect(await rowsOf(userTable, { id })).toMatchObject([gated]);
  });
});

describe("backfill of streams written on the acting admin's tenant", () => {
  subjectKeysForEachTest();
  const FIRST_TENANT = testTenantId(1);
  const ALPHA = testTenantId(41);
  const BETA = testTenantId(42);
  const GAMMA = testTenantId(43);
  const memberTenants = [testTenantId(31), testTenantId(32), testTenantId(33)] as const;

  // Legacy data comes from the real executor over a tenant entity without systemStream/tenancy.
  const { systemStream: _systemStream, tenancy: _tenancy, ...legacyEntity } = tenantEntity;
  const legacyExecutor = createEventStoreExecutor(tenantTable, legacyEntity, {
    entityName: "tenant",
  });
  async function createLegacyTenant(actorTenant: TenantId, id: TenantId, key: string) {
    const values = { id, key, name: `${key} freight` };
    const actor = createSystemUser(actorTenant);
    const result = await legacyExecutor.create(values, actor, systemDbOf(actorTenant));
    expect(result.isSuccess).toBe(true);
  }

  async function seedLegacyEstate(): Promise<void> {
    await createLegacyTenant(SESSION_TENANT, ALPHA, "alpha");
    await createLegacyTenant(FIRST_TENANT, BETA, "beta");
    await createLegacyTenant(SESSION_TENANT, GAMMA, "gamma");
    // Split stream: a post-fix write lands on SYSTEM while v1 lives on the old tenant.
    await stack.http.writeOk(TenantHandlers.disable, { id: GAMMA }, admin);
    // Lifecycle event on the tenant's own stream (old request-destruction path).
    await append(stack.db, {
      aggregateId: ALPHA,
      aggregateType: "tenant",
      tenantId: ALPHA,
      expectedVersion: 0,
      type: DESTRUCTION_REQUESTED_EVENT_QN,
      payload: { requestedBy: "test-legacy", gracePeriodEnd: "2099-01-01T00:00:00Z" },
      metadata: { userId: "test-legacy" },
    });
    const userId = TestUsers.user.id;
    await createMembership(userId, memberTenants[0], SESSION_TENANT);
    await createMembership(userId, memberTenants[1], FIRST_TENANT);
    await seedTenantMembership(stack.db, { userId, tenantId: memberTenants[2], roles: ["Admin"] });
    await settleSearch();
  }

  const backfill = (searchAdapter = stack.search) =>
    backfillTenantStreamTenants({ db: stack.db, registry: stack.registry, searchAdapter });
  const searchHits = async (bucket: TenantId, term: string) =>
    (await stack.search.search(bucket, term, { filterType: "tenant" })).map(({ entityId }) =>
      String(entityId),
    );

  type Doc = { readonly entityType: string; readonly entityId: string };
  function searchFailingOnAlpha(failsAt: "before removal" | "after removal") {
    const { search } = stack;
    const failOnAlpha = (now: typeof failsAt, docs: readonly Doc[]) => {
      const isHit = now === failsAt && docs.some(({ entityId }) => entityId === ALPHA);
      if (isHit) throw new Error("search backend down");
    };
    return {
      ...search,
      async remove(bucket: TenantId, entityType: string, entityId: string) {
        failOnAlpha("before removal", [{ entityType, entityId }]);
        await search.remove(bucket, entityType, entityId);
        failOnAlpha("after removal", [{ entityType, entityId }]);
      },
      async removeBatch(bucket: TenantId, docs: readonly Doc[]) {
        failOnAlpha("before removal", docs);
        await search.removeBatch?.(bucket, docs);
        failOnAlpha("after removal", docs);
      },
    };
  }

  const movedBeta = [[SYSTEM_TENANT_ID, 1, "tenant.created"]];
  const movedGamma = [...movedBeta, [SYSTEM_TENANT_ID, 2, "tenant.updated"]];
  const movedAlpha = [...movedBeta, [SYSTEM_TENANT_ID, 2, DESTRUCTION_REQUESTED_EVENT_QN]];

  test("moves the streams, repairs projections and search, and is idempotent", async () => {
    await seedLegacyEstate();
    expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([ALPHA]);
    expect(await searchHits(FIRST_TENANT, "beta")).toEqual([BETA]);

    expect(await backfill()).toMatchObject({
      failures: [],
      tenants: { aggregatesMigrated: 3 },
      memberships: { aggregatesMigrated: 2 },
      searchDocsRemoved: 3,
      reindexedTenants: 3,
    });

    expect(await streamOf(ALPHA)).toEqual(movedAlpha);
    expect(await streamOf(BETA)).toEqual(movedBeta);
    expect(await streamOf(GAMMA)).toEqual(movedGamma);
    expect(await rowTenants()).toEqual(Array(3).fill(SYSTEM_TENANT_ID));

    const memberships = await rowsOf(tenantMembershipsTable);
    expect(memberships.map((row) => row["tenantId"]).sort()).toEqual([...memberTenants].sort());
    for (const { id, tenantId } of memberships) {
      expect(await streamOf(id)).toEqual([[String(tenantId), 1, "tenant-membership.created"]]);
    }

    expect(await listed("alpha")).toEqual([ALPHA]);
    expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([]);
    expect(await searchHits(FIRST_TENANT, "beta")).toEqual([]);
    expect(await searchHits(SESSION_TENANT, "gamma")).toEqual([]);

    // The moved stream takes further writes.
    const { version } = await detailOf(BETA);
    const rename = { id: BETA, version, changes: { name: "Beta Cargo" } };
    await stack.http.writeOk(TenantHandlers.update, rename, admin);
    await stack.http.writeOk(TenantHandlers.disable, { id: BETA }, admin);
    await settleSearch();
    expect(await listed("cargo")).toEqual([BETA]);

    expect(await backfill()).toMatchObject({
      failures: [],
      tenants: { aggregatesMigrated: 0 },
      memberships: { aggregatesMigrated: 0 },
      searchDocsRemoved: 0,
    });
  });

  test("a failing search cleanup keeps the tenant on its old stream until a retry", async () => {
    await seedLegacyEstate();

    const first = await backfill(searchFailingOnAlpha("before removal"));
    expect(first.tenants).toMatchObject({
      aggregatesMigrated: 2,
      failed: [{ aggregateId: ALPHA }],
    });
    expect(first.failures.map(({ aggregateId }) => aggregateId)).toContain(ALPHA);
    expect(await streamOf(ALPHA)).toContainEqual([SESSION_TENANT, 1, "tenant.created"]);
    expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([ALPHA]);
    expect(await streamOf(BETA)).toEqual(movedBeta);
    expect(await streamOf(GAMMA)).toEqual(movedGamma);

    const retry = await backfill();
    expect(retry).toMatchObject({ failures: [], tenants: { aggregatesMigrated: 1 } });
    expect(await streamOf(ALPHA)).toEqual(movedAlpha);
    expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([]);
    expect(await listed("alpha")).toEqual([ALPHA]);
  });

  test("a failure after the removal puts the search document back in the old bucket", async () => {
    await createLegacyTenant(SESSION_TENANT, ALPHA, "alpha");
    await settleSearch();

    const { tenants } = await backfill(searchFailingOnAlpha("after removal"));

    expect(tenants.failed).toMatchObject([{ aggregateId: ALPHA }]);
    expect(await streamOf(ALPHA)).toEqual([[SESSION_TENANT, 1, "tenant.created"]]);
    expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([ALPHA]);
  });

  test("a failed candidate reindexes only its own document in the old bucket", async () => {
    await createLegacyTenant(SESSION_TENANT, ALPHA, "alpha");
    await createLegacyTenant(SESSION_TENANT, GAMMA, "gamma");
    await settleSearch();
    const { search } = stack;
    type IndexedDoc = Parameters<typeof search.index>[1];
    const reindexed: [TenantId, string][] = [];
    const recordingSearch = {
      ...searchFailingOnAlpha("after removal"),
      async index(bucket: TenantId, doc: IndexedDoc) {
        reindexed.push([bucket, String(doc.entityId)]);
        await search.index(bucket, doc);
      },
      async indexBatch(bucket: TenantId, docs: readonly IndexedDoc[]) {
        for (const { entityId } of docs) reindexed.push([bucket, String(entityId)]);
        await search.indexBatch?.(bucket, docs);
      },
    };

    const { tenants } = await backfill(recordingSearch);

    expect(tenants.failed).toMatchObject([{ aggregateId: ALPHA }]);
    expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([ALPHA]);
    const inOldBucket = reindexed.filter(([bucket]) => bucket === SESSION_TENANT);
    expect(inOldBucket).toEqual([[SESSION_TENANT, ALPHA]]);
  });

  test("runs without a search adapter", async () => {
    await createLegacyTenant(SESSION_TENANT, ALPHA, "alpha");
    const result = await backfillTenantStreamTenants({ db: stack.db, registry: stack.registry });
    expect(result).toMatchObject({
      failures: [],
      tenants: { aggregatesMigrated: 1 },
      reindexedTenants: 0,
    });
    expect(await streamOf(ALPHA)).toEqual([[SYSTEM_TENANT_ID, 1, "tenant.created"]]);
  });
});

// Before seedTenantMembership consulted the event log, a seed after lost projection rows started a
// second stream for the same (userId, tenantId) pair, and every later rebuild of the projection
// failed on read_tenant_memberships_unique.
describe("membership streams that collide in a replay", () => {
  const HOME = testTenantId(51);
  const OTHER = testTenantId(52);
  let userId: string;
  beforeEach(() => {
    userId = crypto.randomUUID();
  });

  async function deleteMembership(id: string, tenantId: TenantId): Promise<void> {
    const db = systemDbOf(tenantId);
    const stream = { streamTenantId: tenantId };
    const result = await membershipExecutor.delete({ id }, createSystemUser(tenantId), db, stream);
    if (!result.isSuccess) throw new Error(`membership delete failed: ${result.error.code}`);
  }
  // Rows lost without events, as on the prod databases where the duplicates came from.
  const loseMembershipRows = () => resetTestTables(stack.db, [tenantMembershipsTable]);
  const liveIds = async () => (await rowsOf(tenantMembershipsTable)).map((row) => row["id"]).sort();
  const backfillMemberships = () =>
    backfillTenantStreamTenants({ db: stack.db, registry: stack.registry, derived: "always" });
  const archiveUser = (id: string, reason: string) =>
    archiveStream(stack.db, {
      tenantId: SYSTEM_TENANT_ID,
      aggregateId: id,
      aggregateType: "user",
      archivedBy: "test",
      reason,
    });
  const seedHome = () =>
    seedTenantMembership(stack.db, { userId, tenantId: HOME, roles: ["Admin"] });

  test("the backfill archives the older stream of a pair and rebuilds the newer one", async () => {
    const older = await createMembership(userId, HOME);
    await loseMembershipRows();
    const newer = await createMembership(userId, HOME);
    // Removed and added again: the streams never live at the same time, so nothing collides.
    await deleteMembership(await createMembership(userId, OTHER), OTHER);
    const readded = await createMembership(userId, OTHER);

    expect(await backfillMemberships()).toMatchObject({
      failures: [],
      membershipStreamsArchived: [
        { aggregateId: older, reason: "duplicate", keptAggregateId: newer },
      ],
    });
    expect(await liveIds()).toEqual([newer, readded].sort());

    const second = await backfillMemberships();
    expect(second).toMatchObject({ failures: [], membershipStreamsArchived: [] });
    expect(await liveIds()).toEqual([newer, readded].sort());
  });

  test("the memberships of an archived user are archived too, not revived", async () => {
    const lost = await createMembership(userId, HOME);
    await loseMembershipRows();
    const live = await createMembership(userId, OTHER);
    const kept = await createMembership(crypto.randomUUID(), HOME);
    await archiveUser(userId, "superseded duplicate user");

    const { failures, membershipStreamsArchived } = await backfillMemberships();

    expect(failures).toEqual([]);
    expect(
      membershipStreamsArchived.map((entry) => [entry.aggregateId, entry.reason]).sort(),
    ).toEqual([lost, live].sort().map((id) => [id, "user_archived"]));
    expect(await liveIds()).toEqual([kept]);
  });

  test("a user archived on one tenant but live on another keeps the memberships", async () => {
    await append(stack.db, {
      aggregateId: userId,
      aggregateType: "user",
      tenantId: HOME,
      expectedVersion: 0,
      type: entityEventName("user", "created"),
      payload: { email: "kept@example.test" },
      metadata: { userId: "test" },
    });
    await archiveUser(userId, "stale copy on another tenant");
    const kept = await createMembership(userId, HOME);

    const result = await backfillMemberships();
    expect(result).toMatchObject({ failures: [], membershipStreamsArchived: [] });
    expect(await liveIds()).toEqual([kept]);
  });

  test("seedTenantMembership reuses the live stream of a pair whose row was lost", async () => {
    const first = await seedHome();
    await loseMembershipRows();
    const again = await seedHome();

    expect(first.rowMissing).toBeUndefined();
    expect(again).toMatchObject({ id: first.id, rowMissing: true });
    const events = await rowsOf(eventsTable, { aggregateType: "tenant-membership" });
    expect([...new Set(events.map((event) => event["aggregateId"]))]).toEqual([first.id]);
    const { db, registry } = stack;
    await rebuildProjection("tenant:projection:tenant-membership-entity", { db, registry });
    expect(await liveIds()).toEqual([first.id]);
  });

  test("seedTenantMembership starts a new stream after the previous one was removed", async () => {
    const first = await seedHome();
    await deleteMembership(first.id, HOME);
    const again = await seedHome();
    expect(again.id).not.toBe(first.id);
    expect(await liveIds()).toEqual([again.id]);
  });
});
