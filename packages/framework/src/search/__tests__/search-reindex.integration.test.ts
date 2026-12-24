import { describe, expect, test } from "bun:test";
import {
  deleteRows,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack } from "@cosmicdrift/kumiko-testing/stack";
import { entityStore, written } from "../../db/__tests__/db-stage.ts";
import {
  createEntity,
  createRegistry,
  defineFeature,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import {
  createInMemorySearchAdapter,
  reindexEntity,
  reindexTenantsSearch,
  type SearchAdapter,
} from "../index.ts";
import { hitIds, searchableText } from "./search-stage.ts";

const widgetEntity = createEntity({
  name: "widget",
  table: "read_reindex_widgets",
  softDelete: true,
  fields: { name: searchableText },
});
const platformNoteEntity = createEntity({
  name: "platformNote",
  table: "read_reindex_platform_notes",
  systemStream: true,
  fields: { title: searchableText },
});
const reindexFeature = defineFeature("reindex-test", (r) => {
  r.entity(widgetEntity);
  r.entity(platformNoteEntity);
});

// No test runs the event dispatcher: the rows are there as if written before search was switched on.
const stack = setupTestStackForSuite(() => ({ features: [reindexFeature] }));
const widgets = entityStore(stack, widgetEntity);

const widgetHits = (user: SessionUser, term: string, adapter: SearchAdapter = stack.search) =>
  hitIds(adapter, user.tenantId, term, { filterType: "widget" });

describe("reindexEntity", () => {
  const reindex = (
    user: SessionUser,
    options?: Parameters<typeof reindexEntity>[5],
    { adapter = stack.search, registry = stack.registry } = {},
  ) => reindexEntity(stack.db, registry, adapter, "widget", user.tenantId, options);

  test("indexes rows that were never drained through the search consumer", async () => {
    const user = userOfNewTenant();
    const id = await widgets.add({ name: "Backfillable Widget" }, user);
    expect(await widgetHits(user, "backfillable")).toEqual([]);

    const result = await reindex(user);

    expect(result).toMatchObject({ indexedRows: 1, failures: [] });
    expect(await widgetHits(user, "backfillable")).toEqual([id]);
  });

  test("skips soft-deleted rows", async () => {
    const user = userOfNewTenant();
    const kept = await widgets.add({ name: "Kept Widget" }, user);
    const deleted = await widgets.add({ name: "Deleted Widget" }, user);
    await written(widgets.as(user).delete({ id: deleted }));

    await reindex(user);

    expect(await widgetHits(user, "widget")).toEqual([kept]);
  });

  test("rows deleted while the scan runs do not make it skip later rows", async () => {
    const user = userOfNewTenant();
    for (let n = 1; n <= 5; n++) await widgets.add({ name: `Keyset Widget ${n}` }, user);
    // Removing each batch's rows right after it was read shifts an OFFSET window past the next rows.
    const adapter: SearchAdapter = {
      ...stack.search,
      indexBatch: async (_tenantId, docs) => {
        for (const { entityId } of docs) {
          await deleteRows(
            stack.db,
            widgets.table,
            { id: entityId },
            { projectionOnly: "gone mid-scan" },
          );
        }
      },
    };

    const result = await reindex(user, { batchSize: 2 }, { adapter });

    expect(result).toMatchObject({ scannedRows: 5, failures: [] });
    expect(await widgets.rows({ tenantId: user.tenantId })).toEqual([]);
  });

  test("a row soft-deleted between the batch read and the write leaves nothing in the index", async () => {
    const user = userOfNewTenant();
    const kept = await widgets.add({ name: "Race Kept" }, user);
    const deleted = await widgets.add({ name: "Race Deleted" }, user);

    const result = await reindex(user, {
      afterBatchRead: async () => {
        await written(widgets.as(user).delete({ id: deleted }));
      },
    });

    expect(result.failures).toEqual([]);
    expect(await widgetHits(user, "race")).toEqual([kept]);
  });

  test("a row edited between the batch read and the write is rewritten with the new text", async () => {
    const user = userOfNewTenant();
    const id = await widgets.add({ name: "Raceedit Before" }, user);

    await reindex(user, {
      afterBatchRead: async () => {
        const edit = { id, changes: { name: "Raceedit After" } };
        await written(widgets.as(user).update(edit, { skipOptimisticLock: true }));
      },
    });

    expect(await widgetHits(user, "before")).toEqual([]);
    expect(await widgetHits(user, "after")).toEqual([id]);
  });

  test("dryRun scans without writing to the index", async () => {
    const user = userOfNewTenant();
    await widgets.add({ name: "DryRun Widget" }, user);

    const result = await reindex(user, { dryRun: true });

    expect(result).toMatchObject({ indexedRows: 0, wouldIndexRows: 1 });
    expect(await widgetHits(user, "dryrun")).toEqual([]);
  });

  test("a searchable field without a column fails the whole run, not once per row", async () => {
    const user = userOfNewTenant();
    await widgets.add({ name: "Row A" }, user);
    await widgets.add({ name: "Row B" }, user);
    const fields = { name: searchableText, neverMigrated: searchableText };
    const registry = createRegistry([
      defineFeature("reindex-ahead-of-schema", (r) => {
        r.entity({ ...widgetEntity, fields });
      }),
    ]);

    await expect(reindex(user, {}, { registry })).rejects.toThrow(
      /searchable field "neverMigrated" is not mappable/,
    );
  });

  test("an aborted reindex stops before it writes the next batch", async () => {
    const user = userOfNewTenant();
    await widgets.add({ name: "Aborted Widget" }, user);
    const controller = new AbortController();
    const adapter = createInMemorySearchAdapter();

    const run = reindex(
      user,
      { signal: controller.signal, afterBatchRead: async () => controller.abort() },
      { adapter },
    );

    await expect(run).rejects.toThrow(/abort/i);
    expect(await widgetHits(user, "aborted", adapter)).toEqual([]);
  });

  test("a reindex abandoned while its adapter stalls does not keep the database open after cleanup", async () => {
    const user = userOfNewTenant();
    const ownStack = await setupTestStack({ features: [reindexFeature] });
    try {
      await entityStore(ownStack, widgetEntity).add({ name: "Stalled Widget" }, user);
      const indexBatchReached = Promise.withResolvers<void>();
      const adapter: SearchAdapter = {
        ...ownStack.search,
        indexBatch: () => {
          indexBatchReached.resolve();
          return new Promise<void>(() => {});
        },
      };
      // Callers like a boot rebuild race this against their own timeout and move on.
      const { db, registry } = ownStack;
      const run = reindexEntity(db, registry, adapter, "widget", user.tenantId);
      await Promise.race([
        indexBatchReached.promise,
        run.then(() => {
          throw new Error("reindex settled before indexBatch");
        }),
      ]);
    } catch (error) {
      await ownStack.cleanup();
      throw error;
    }

    await expect(ownStack.cleanup()).resolves.toBeUndefined();
  });
});

describe("reindexTenantsSearch", () => {
  type SweepOptions = Partial<Parameters<typeof reindexTenantsSearch>[3]>;

  /** Sweeps a new tenant with one row through an empty index with `broken` methods. */
  async function sweep(broken: Partial<SearchAdapter> = {}, options: SweepOptions = {}) {
    const user = userOfNewTenant();
    const id = await widgets.add({ name: "Sweepable Widget" }, user);
    const adapter = { ...createInMemorySearchAdapter(), ...broken };
    const warnings: string[] = [];
    const result = await reindexTenantsSearch(stack.db, stack.registry, adapter, {
      tenantIds: [user.tenantId],
      warn: (message) => warnings.push(message),
      ...options,
    });
    const hits = await widgetHits(user, "sweepable", adapter);
    return { tenantId: user.tenantId, id, result, warnings, hits };
  }
  const stalled = () => new Promise<void>(() => {});

  test("configures the tenant and indexes its rows into a fresh adapter", async () => {
    const { result, hits, id } = await sweep();

    expect(result).toMatchObject({
      tenants: 1,
      indexedRows: 1,
      failedRows: 0,
      failedReindexes: 0,
      failedConfigures: 0,
    });
    expect(hits).toEqual([id]);
  });

  test("configures the system tenant once when a searchable entity lives on the system stream", async () => {
    const configured: string[] = [];
    const { tenantId } = await sweep({
      configure: async (configuredTenant) => {
        configured.push(configuredTenant);
      },
    });

    expect(configured.toSorted()).toEqual([tenantId, SYSTEM_TENANT_ID].toSorted());
  });

  test("dry run scans without writing", async () => {
    const { result, hits } = await sweep({}, { dryRun: true });

    expect(result).toMatchObject({ tenants: 1, indexedRows: 0, failedConfigures: 0 });
    expect(result.entities).toBe(2);
    expect(hits).toEqual([]);
  });

  // failedConfigures counts the tenant plus the system tenant.
  test.each<[string, Partial<SearchAdapter>, SweepOptions, object, RegExp]>([
    [
      "a failing configure is counted and the tenant is skipped",
      { configure: () => Promise.reject(new Error("configure boom")) },
      {},
      { failedConfigures: 2, failedReindexes: 0, failedRows: 0 },
      /configure for tenant .*configure boom/,
    ],
    [
      "a stalled configure times out instead of blocking",
      { configure: stalled },
      { configureTimeoutMs: 20 },
      { failedConfigures: 2, failedReindexes: 0, failedRows: 0 },
      /configure for tenant .* failed/,
    ],
    [
      "a failing reindex is counted, not thrown",
      { indexBatch: () => Promise.reject(new Error("index boom")) },
      {},
      { failedConfigures: 0, failedReindexes: 0, failedRows: 1 },
      /1 row\(s\) failed, first: .*index boom/,
    ],
  ])("%s", async (_name, broken, options, failures, warning) => {
    const { result, warnings, hits } = await sweep(broken, options);

    expect(result).toMatchObject({ indexedRows: 0, ...failures });
    expect(warnings).toContainEqual(expect.stringMatching(warning));
    expect(hits).toEqual([]);
  });

  test("a stalled reindex times out and is counted as failedReindexes", async () => {
    const { result } = await sweep({ indexBatch: stalled }, { timeoutMs: 20 });

    expect(result.failedReindexes).toBeGreaterThanOrEqual(1);
    expect(result.indexedRows).toBe(0);
  });
});
