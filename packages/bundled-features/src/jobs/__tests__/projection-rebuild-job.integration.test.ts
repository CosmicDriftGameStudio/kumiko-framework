// `enqueueProjectionRebuild` with the jobs feature: a tracked job on the queue instead of the
// inline rebuild, which migrations/__tests__/pending-rebuilds.* covers.

import { describe, expect, test } from "bun:test";
import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
  createTenantDb,
  integer,
  table as pgTable,
  selectMany,
  text,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineApply,
  defineFeature,
  defineMspApply,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  enqueueProjectionRebuild,
  PROJECTION_REBUILD_JOB,
} from "@cosmicdrift/kumiko-framework/migrations";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { projectionRebuildJob } from "../handlers/projection-rebuild.job.ts";
import { jobRunsTable } from "../job-run-table.ts";
import { jobContext, jobsStage, onCappedPool } from "./jobs-stage.ts";

const reference = { required: true, personal: false, reason: "technical_reference" } as const;
const itemEntity = createEntity({
  name: "rebuild-item",
  table: "read_rebuild_items",
  fields: { groupId: createTextField(reference), name: createTextField(reference) },
});
const items = createEventStoreExecutor(buildEntityTable(itemEntity), itemEntity, {
  entityName: "rebuild-item",
});

const counts = pgTable("read_rebuild_counts", {
  groupId: uuid("group_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  itemCount: integer("item_count").notNull().default(0),
});
const names = pgTable("read_rebuild_msp_names", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  name: text("name").notNull(),
});

/** Applying an item named "slow" takes one statement longer than the capped pool allows. */
const delayOf = (name: string) => `SELECT pg_sleep(${name.startsWith("slow") ? 0.4 : 0})`;

const appFeature = defineFeature("rebuildtest", (r) => {
  r.entity(itemEntity);
  r.projection({
    name: "counts",
    source: "rebuild-item",
    table: counts,
    apply: {
      "rebuild-item.created": defineApply<{ groupId: string; name: string }>(async (event, tx) => {
        await asRawClient(tx).unsafe(delayOf(event.payload.name));
        await asRawClient(tx).unsafe(
          `INSERT INTO "read_rebuild_counts" AS counted (group_id, tenant_id, item_count)
           VALUES ($1::uuid, $2::uuid, 1)
           ON CONFLICT (group_id) DO UPDATE SET item_count = counted.item_count + 1`,
          [event.payload.groupId, event.tenantId],
        );
      }),
    },
  });
  r.multiStreamProjection({
    name: "names",
    table: names,
    apply: {
      "rebuild-item.created": defineMspApply<{ name: string }>(async (event, tx) => {
        await asRawClient(tx).unsafe(delayOf(event.payload.name));
        await asRawClient(tx).unsafe(
          `INSERT INTO "read_rebuild_msp_names" (id, tenant_id, name)
           VALUES ($1::uuid, $2::uuid, $3) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
          [event.aggregateId, event.tenantId, event.payload.name],
        );
      }),
    },
  });
});

// "off": the capped pool below logs in as the owner of the tables.
const stack = jobsStage([appFeature], { rowLevelSecurity: "off" });
const COUNTS = "rebuildtest:projection:counts";
const NAMES = "rebuildtest:projection:names";
const admin = TestUsers.admin;

/** Items of a new group, with both projections emptied, so that only a rebuild shows them. */
async function unprojectedItems(...prefixes: string[]) {
  const groupId = crypto.randomUUID();
  const itemNames = prefixes.map((prefix) => `${prefix}-${groupId}`);
  const tenantDb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
  for (const name of itemNames) await items.create({ groupId, name }, admin, tenantDb);
  await resetTestTables(stack.db, [counts, names]);
  return {
    itemNames,
    counted: async () =>
      (await selectMany<{ itemCount: number }>(stack.db, counts, { groupId })).map(
        (row) => row.itemCount,
      ),
    named: async () =>
      (await selectMany<{ name: string }>(stack.db, names, { name: itemNames }))
        .map((row) => row.name)
        .sort(),
  };
}

async function rebuildOnQueue(projection: string): Promise<void> {
  const { db, registry, jobRunner } = stack;
  const outcome = await enqueueProjectionRebuild(projection, { db, registry, jobRunner });
  if (outcome.mode !== "dispatched") throw new Error(`expected dispatch, got ${outcome.mode}`);
  const { bullJobId } = outcome;
  await waitFor(async () => {
    const runs = await selectMany(db, jobRunsTable, { bullJobId });
    expect(runs).toMatchObject([{ jobName: PROJECTION_REBUILD_JOB, status: "completed" }]);
  });
}

test("the jobs feature registers the rebuild job of the framework", () => {
  expect(stack.registry.getJob(PROJECTION_REBUILD_JOB)).toBeDefined();
});

test("a tracked job refills an explicit projection", async () => {
  const { counted } = await unprojectedItems("a", "b");
  expect(await counted()).toEqual([]);
  await rebuildOnQueue(COUNTS);
  expect(await counted()).toEqual([2]);
});

test("a tracked job refills a multi-stream projection", async () => {
  const { named, itemNames } = await unprojectedItems("a", "b");
  expect(await named()).toEqual([]);
  await rebuildOnQueue(NAMES);
  expect(await named()).toEqual(itemNames);
});

test("without a job runner a multi-stream projection is rebuilt inline", async () => {
  const { named, itemNames } = await unprojectedItems("a", "b");
  expect(await named()).toEqual([]);
  const { db, registry } = stack;
  const outcome = await enqueueProjectionRebuild(NAMES, { db, registry });
  if (outcome.mode !== "inline") throw new Error(`expected inline, got ${outcome.mode}`);
  expect(outcome.result.eventsProcessed).toBeGreaterThan(0);
  expect(await named()).toEqual(itemNames);
});

describe("on a pool whose statement_timeout is shorter than one replay statement", () => {
  const rebuildCapped = (projection: string) =>
    onCappedPool(stack, (db) => projectionRebuildJob({ projection }, jobContext(stack, { db })));

  test("an explicit projection still rebuilds", async () => {
    const { counted } = await unprojectedItems("slow");
    await rebuildCapped(COUNTS);
    expect(await counted()).toEqual([1]);
  });
  test("a multi-stream projection still rebuilds", async () => {
    const { named, itemNames } = await unprojectedItems("slow");
    await rebuildCapped(NAMES);
    expect(await named()).toEqual(itemNames);
  });
});
