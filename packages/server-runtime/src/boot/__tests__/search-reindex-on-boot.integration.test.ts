// Boot step that indexes rows written before search was switched on. It gets the unscoped pool,
// as in production: with row level security on it has to find every tenant despite it.

import { expect, test } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  createTenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import type { SearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { runSearchReindexOnBoot } from "../search-reindex-on-boot";

const widgetEntity = createEntity({
  name: "widget",
  table: "read_boot_reindex_widgets",
  fields: {
    name: createTextField({ personal: false, reason: "test_fixture", searchable: true }),
  },
});
const feature = defineFeature("boot-reindex-test", (r) => {
  r.entity(widgetEntity);
});

// No test runs the event dispatcher: the rows are there as if written before search was switched on.
const stack = setupTestStackForSuite(() => ({ features: [feature] }));
const executor = createEventStoreExecutor(buildEntityTable(widgetEntity), widgetEntity, {
  entityName: "widget",
});

async function addWidget(user: SessionUser, name: string): Promise<string> {
  const db = createTenantDb({ db: stack.db, tenantId: user.tenantId });
  const result = await executor.create({ name }, user, db);
  if (!result.isSuccess) throw new Error(`write refused: ${Bun.inspect(result.error)}`);
  return String(result.data.id);
}

const hitIds = async (user: SessionUser, term: string) =>
  (await stack.search.search(user.tenantId, term)).map(({ entityId }) => entityId);

test("indexes the older rows of every tenant once, each only for its own tenant", async () => {
  const first = userOfNewTenant();
  const second = userOfNewTenant();
  const firstId = await addWidget(first, "Alpha Widget");
  const secondId = await addWidget(second, "Bravo Widget");
  expect(await hitIds(first, "widget")).toEqual([]);

  let indexedBatches = 0;
  const indexBatch = stack.search.indexBatch?.bind(stack.search);
  if (!indexBatch) throw new Error("the stack's search adapter indexes in batches");
  const searchAdapter: SearchAdapter = {
    ...stack.search,
    indexBatch: (tenantId, docs) => {
      indexedBatches++;
      return indexBatch(tenantId, docs);
    },
  };
  const boot = () =>
    runSearchReindexOnBoot({ db: stack.unscopedDb, registry: stack.registry, searchAdapter });

  expect(await boot()).toMatchObject({ reindexedEntities: ["widget"], failedEntities: [] });
  expect(await hitIds(first, "widget")).toEqual([firstId]);
  expect(await hitIds(second, "widget")).toEqual([secondId]);

  const batchesAfterFirstBoot = indexedBatches;
  expect(await boot()).toMatchObject({ reindexedEntities: [], failedEntities: [] });
  expect(indexedBatches).toBe(batchesAfterFirstBoot);
});
