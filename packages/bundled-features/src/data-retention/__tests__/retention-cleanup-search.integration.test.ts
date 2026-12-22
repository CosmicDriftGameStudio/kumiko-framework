// A retention hardDelete must drop the row's search document too; the sweep takes the adapter as an argument.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  eventsTable,
  runSeedWritesAt,
  SEED_MODE_ENV,
} from "@cosmicdrift/kumiko-framework/event-store";
import { createInMemorySearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  deleteRows,
  resetTestTables,
  seedRowViaEventStore,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createDataRetentionFeature, tenantRetentionOverrideEntity } from "../feature.ts";
import { runRetentionCleanup } from "../run-retention-cleanup.ts";

const docEntity = createEntity({
  name: "retention-search-doc",
  table: "read_retention_search_docs",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
  retention: { keepFor: "30d", strategy: "hardDelete" },
});
const fixtureFeature = defineFeature("retention-search-fixtures", (r) => {
  r.entity(docEntity);
});

const writer = createTestUser({ id: 1, roles: ["TenantMember"] });
const search = createInMemorySearchAdapter();

let stack: TestStack;
let now: ReturnType<ReturnType<typeof getTemporal>["Now"]["instant"]>;

beforeAll(async () => {
  stack = await setupTestStack({ features: [createDataRetentionFeature(), fixtureFeature] });
  for (const entity of [tenantRetentionOverrideEntity, docEntity]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  now = getTemporal().Now.instant();
});
afterAll(async () => {
  await stack.cleanup();
});
beforeEach(async () => {
  await resetTestTables(stack.db, ["read_retention_search_docs", eventsTable]);
});

async function seedIndexedDoc(
  title: string,
  ageHours: number,
  id = crypto.randomUUID(),
): Promise<string> {
  await withEnv({ [SEED_MODE_ENV]: "1" }, () =>
    runSeedWritesAt(now.subtract({ hours: ageHours }), () =>
      seedRowViaEventStore(stack.db, buildEntityTable(docEntity), {
        id,
        title,
        tenantId: writer.tenantId,
      }),
    ),
  );
  await search.index(writer.tenantId, {
    entityType: docEntity.name,
    entityId: id,
    fields: { title },
    weight: 1,
  });
  return id;
}

async function hitIds(): Promise<string[]> {
  const hits = await search.search(writer.tenantId, "doc", { filterType: docEntity.name });
  return hits.map((hit) => String(hit.entityId));
}

test("retention hard-delete removes the search document, the neighbour stays", async () => {
  const expired = await seedIndexedDoc("expired doc", 24 * 60);
  const live = await seedIndexedDoc("live doc", 1);
  expect((await hitIds()).sort()).toEqual([expired, live].sort());

  const result = await runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId: writer.tenantId,
    preloadedTenantPreset: null,
    now,
    searchAdapter: search,
  });

  expect(result.hardDeleted).toBe(1);
  expect(await hitIds()).toEqual([live]);
});

test("a search index that fails for one row leaves that row for the next run and cleans the rest", async () => {
  const stuck = await seedIndexedDoc("stuck doc", 24 * 60);
  await seedIndexedDoc("other doc", 24 * 60);
  const flakySearch = {
    ...search,
    remove: async (
      tenantId: Parameters<typeof search.remove>[0],
      entityType: string,
      id: string,
    ) => {
      if (id === stuck) throw new Error("search backend unreachable");
      await search.remove(tenantId, entityType, id);
    },
  };

  const result = await runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId: writer.tenantId,
    preloadedTenantPreset: null,
    now,
    searchAdapter: flakySearch,
  });

  expect(result.hardDeleted).toBe(1);
  expect(result.skipped).toEqual([{ entityName: docEntity.name, reason: "hard_delete_failed" }]);
  const remaining = await selectMany<{ id: string }>(stack.db, buildEntityTable(docEntity), {});
  expect(remaining.map((row) => row.id)).toEqual([stuck]);
});

test("a row whose forget is refused is reported as not deleted", async () => {
  const first = await seedIndexedDoc("first doc", 24 * 60, "00000000-0000-4000-8000-000000000001");
  const vanishing = await seedIndexedDoc(
    "vanishing doc",
    24 * 60,
    "00000000-0000-4000-8000-000000000002",
  );
  // The second row is already on the sweep's page when it disappears, so forget answers "not found".
  const racingSearch = {
    ...search,
    remove: async (
      tenantId: Parameters<typeof search.remove>[0],
      entityType: string,
      id: string,
    ) => {
      if (id === first) {
        await deleteRows(
          stack.db,
          buildEntityTable(docEntity),
          { id: vanishing },
          { projectionOnly: "test removes a row the sweep has already selected" },
        );
      }
      await search.remove(tenantId, entityType, id);
    },
  };

  const result = await runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId: writer.tenantId,
    preloadedTenantPreset: null,
    now,
    searchAdapter: racingSearch,
  });

  expect(result.hardDeleted).toBe(1);
  expect(result.skipped).toEqual([{ entityName: docEntity.name, reason: "hard_delete_failed" }]);
});

test("with batchLimit 1 a stuck row with the smaller id does not starve the expired row behind it", async () => {
  const stuck = await seedIndexedDoc("stuck doc", 24 * 60, "00000000-0000-4000-8000-000000000001");
  await seedIndexedDoc("behind doc", 24 * 60, "00000000-0000-4000-8000-000000000002");
  const flakySearch = {
    ...search,
    remove: async (
      tenantId: Parameters<typeof search.remove>[0],
      entityType: string,
      id: string,
    ) => {
      if (id === stuck) throw new Error("search backend unreachable");
      await search.remove(tenantId, entityType, id);
    },
  };

  const result = await runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId: writer.tenantId,
    preloadedTenantPreset: null,
    now,
    searchAdapter: flakySearch,
    batchLimit: 1,
  });

  expect(result.hardDeleted).toBe(1);
  const remaining = await selectMany<{ id: string }>(stack.db, buildEntityTable(docEntity), {});
  expect(remaining.map((row) => row.id)).toEqual([stuck]);
});

test("many failing rows in front do not starve the expired row behind them", async () => {
  const stuck: string[] = [];
  for (const suffix of ["1", "2", "3", "4", "5"]) {
    stuck.push(
      await seedIndexedDoc("stuck doc", 24 * 60, `00000000-0000-4000-8000-00000000000${suffix}`),
    );
  }
  await seedIndexedDoc("behind doc", 24 * 60, "00000000-0000-4000-8000-000000000009");
  const flakySearch = {
    ...search,
    remove: async (
      tenantId: Parameters<typeof search.remove>[0],
      entityType: string,
      id: string,
    ) => {
      if (stuck.includes(id)) throw new Error("search backend unreachable");
      await search.remove(tenantId, entityType, id);
    },
  };

  const result = await runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId: writer.tenantId,
    preloadedTenantPreset: null,
    now,
    searchAdapter: flakySearch,
    batchLimit: 1,
  });

  expect(result.hardDeleted).toBe(1);
  const remaining = await selectMany<{ id: string }>(stack.db, buildEntityTable(docEntity), {});
  expect(remaining.map((row) => row.id).sort()).toEqual(stuck);
});

test("a run whose row operations use up the time budget stops and reports the rest", async () => {
  for (const suffix of ["1", "2", "3", "4", "5"]) {
    await seedIndexedDoc("stuck doc", 24 * 60, `00000000-0000-4000-8000-00000000000${suffix}`);
  }
  let removeCalls = 0;
  const downSearch = {
    ...search,
    remove: async () => {
      removeCalls++;
      throw new Error("search backend unreachable");
    },
  };
  let ticks = 0;
  const slowClock = () => now.add({ seconds: 30 * ticks++ });

  const result = await runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId: writer.tenantId,
    preloadedTenantPreset: null,
    now,
    clock: slowClock,
    searchAdapter: downSearch,
    batchLimit: 10,
  });

  expect(result.hardDeleted).toBe(0);
  expect(removeCalls).toBe(2);
  expect(result.skipped).toEqual([
    { entityName: docEntity.name, reason: "hard_delete_failed" },
    { entityName: docEntity.name, reason: "time_budget_exhausted" },
  ]);
});
