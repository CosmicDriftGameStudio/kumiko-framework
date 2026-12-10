// An r.extendEntityProjection apply is replayed inline by the rebuild, while live delivery stays
// with the extension's own MSP. An MSP whose cursor lags behind the swap applies the events
// between its cursor and the fence a second time, so the apply has to be idempotent.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  drainEventConsumers,
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import type { DbTx } from "../../db/connection.ts";
import { selectMany, updateMany, upsertByPk } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { brandWritable } from "../../db/table-introspection.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import type { StoredEvent } from "../../event-store/index.ts";
import { eventConsumerStateTable, rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

const RUN_AGGREGATE_TYPE = "ext-idem-run";
const ENTITY_PROJECTION = "extidem:projection:ext-idem-view-entity";
const LIVE_MSP = "extidem:projection:ext-idem-live";

const viewEntity = createEntity({
  name: "ext-idem-view",
  table: "read_ext_idem_views",
  fields: {
    status: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const viewTable = buildEntityTable(viewEntity);
// The apply writes the entity table the way the replay does; the brand only guards ad-hoc writes.
const writableViewTable = brandWritable(viewTable);

// Upsert keyed by the run id: applying the same event again leaves the row unchanged.
async function applyRunMarked(event: StoredEvent, tx: DbTx): Promise<void> {
  const { status } = z.object({ status: z.string() }).parse(event.payload);
  await upsertByPk(
    tx,
    writableViewTable,
    {
      id: event.aggregateId,
      tenantId: event.tenantId,
      version: event.version,
      insertedAt: event.createdAt,
      insertedById: event.createdBy,
      status,
    },
    { status, version: event.version },
  );
}

const extensionFeature = defineFeature("extidem", (r) => {
  r.entity(viewEntity);
  const runMarked = r.defineEvent("run-marked", z.object({ status: z.string() }), {
    piiFields: "none",
  });
  r.extendEntityProjection("ext-idem-view", {
    sources: [RUN_AGGREGATE_TYPE],
    apply: { [runMarked.name]: applyRunMarked },
  });
  r.multiStreamProjection({
    name: "ext-idem-live",
    apply: { [runMarked.name]: applyRunMarked },
  });

  r.writeHandler({
    name: "run:mark",
    schema: z.object({ runId: z.uuid(), status: z.string() }),
    handler: async (event, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: event.payload.runId,
        blindAppendReason: "test fixture records an independent fact; ordering is not under test",
        aggregateType: RUN_AGGREGATE_TYPE,
        type: runMarked.name,
        payload: { status: event.payload.status },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin"] },
  });
});

let stack: TestStack;
const admin = TestUsers.admin;

beforeAll(async () => {
  stack = await setupTestStack({ features: [extensionFeature], systemHooks: [] });
  await unsafeCreateEntityTable(stack.db, viewEntity, "ext-idem-view");
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetEventStore(stack, ["read_ext_idem_views"]);
});

async function viewRows(): Promise<readonly Record<string, unknown>[]> {
  const rows = await selectMany(
    stack.db,
    viewTable,
    {},
    { orderBy: { col: "id", direction: "asc" } },
  );
  return rows.map((row) => ({ id: row["id"], status: row["status"], version: row["version"] }));
}

async function mark(runId: string, status: string): Promise<void> {
  await stack.http.writeOk("extidem:write:run:mark", { runId, status }, admin);
}

describe("r.extendEntityProjection apply after a rebuild", () => {
  test("the live consumer applying the same events again leaves the rebuilt rows unchanged", async () => {
    const runA = crypto.randomUUID();
    const runB = crypto.randomUUID();
    await mark(runA, "queued");
    await mark(runA, "done");
    await mark(runB, "queued");
    await drainEventConsumers(stack, [LIVE_MSP]);

    await rebuildProjection(ENTITY_PROJECTION, { db: stack.db, registry: stack.registry });
    const afterRebuild = await viewRows();
    expect(afterRebuild).toHaveLength(2);
    expect(afterRebuild.map((row) => row["status"]).sort()).toEqual(["done", "queued"]);

    // The live consumer lags behind the swap: it replays every event over the rebuilt rows.
    await updateMany(
      stack.db,
      eventConsumerStateTable,
      { lastProcessedEventId: 0n },
      { name: LIVE_MSP },
    );
    await drainEventConsumers(stack, [LIVE_MSP]);

    expect(await viewRows()).toEqual(afterRebuild);
  });
});
