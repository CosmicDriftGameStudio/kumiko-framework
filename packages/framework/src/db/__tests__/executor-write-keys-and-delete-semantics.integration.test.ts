// The executor keeps tenant and unknown keys out of the stored event, and a deleted event
// records whether the row was hard-deleted so a rebuild does not depend on today's softDelete.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { append } from "../../event-store/index.ts";
import { createProjectionStateTable, rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createEventStoreExecutor } from "../event-store-executor.ts";
import { withEsMaintenance } from "../queries/es-maintenance.ts";
import { asRawClient } from "../query.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";

const noteEntity = createEntity({
  name: "keyed-note",
  table: "read_keyed_notes",
  softDelete: true,
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const noteTable = buildEntityTable(noteEntity);
const feature = defineFeature("keyednote", (r) => {
  r.entity(noteEntity);
});

const admin = TestUsers.admin;
const FOREIGN_TENANT = "00000000-0000-4000-8000-0000000000f1";
const AGGREGATE_ID = "00000000-0000-4000-8000-0000000000bb";
const PROJECTION = "keyednote:projection:keyed-note-entity";

let stack: TestStack;
let tdb: TenantDb;
const crud = createEventStoreExecutor(noteTable, noteEntity, { entityName: "keyed-note" });

beforeAll(async () => {
  stack = await setupTestStack({ features: [feature] });
  await unsafeCreateEntityTable(stack.db, noteEntity, "keyed-note");
  await createProjectionStateTable(stack.db);
  tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_keyed_notes, kumiko_projections RESTART IDENTITY CASCADE`,
    ),
  );
});

async function rowOf(id: string): Promise<{ isDeleted: boolean; tenantId: string } | undefined> {
  const rows = (await asRawClient(stack.db).unsafe(
    `SELECT is_deleted AS "isDeleted", tenant_id AS "tenantId" FROM read_keyed_notes WHERE id = $1::uuid`,
    [id],
  )) as ReadonlyArray<{ isDeleted: boolean; tenantId: string }>;
  return rows[0];
}

async function payloadsOf(id: string, type: string): Promise<Record<string, unknown>[]> {
  const rows = (await asRawClient(stack.db).unsafe(
    `SELECT payload FROM kumiko_events WHERE aggregate_id = $1::uuid AND type = $2 ORDER BY version`,
    [id, type],
  )) as ReadonlyArray<{ payload: Record<string, unknown> }>;
  return rows.map((row) => row.payload);
}

async function appendCreatedThenDeleted(deletedPayload: Record<string, unknown>): Promise<void> {
  await append(stack.db, {
    aggregateId: AGGREGATE_ID,
    aggregateType: "keyed-note",
    tenantId: admin.tenantId,
    expectedVersion: 0,
    type: "keyed-note.created",
    payload: { title: "gone" },
    metadata: { userId: admin.id },
  });
  await append(stack.db, {
    aggregateId: AGGREGATE_ID,
    aggregateType: "keyed-note",
    tenantId: admin.tenantId,
    expectedVersion: 1,
    type: "keyed-note.deleted",
    payload: deletedPayload,
    metadata: { userId: admin.id },
  });
}

describe("deleted events record the delete semantics", () => {
  test("a soft delete writes hard: false", async () => {
    const created = await crud.create({ title: "soft" }, admin, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    const id = String(created.data.id);
    const deleted = await crud.delete({ id: created.data.id }, admin, tdb);
    expect(deleted.isSuccess).toBe(true);

    const [payload] = await payloadsOf(id, "keyed-note.deleted");
    expect(payload?.["hard"]).toBe(false);
  });

  test("a rebuild removes a row whose deleted event says hard: true", async () => {
    await appendCreatedThenDeleted({ previous: {}, hard: true });

    await rebuildProjection(PROJECTION, { db: stack.db, registry: stack.registry });

    expect(await rowOf(AGGREGATE_ID)).toBeUndefined();
  });

  test("a rebuild keeps a trash row for a deleted event without the flag", async () => {
    await appendCreatedThenDeleted({ previous: {} });

    await rebuildProjection(PROJECTION, { db: stack.db, registry: stack.registry });

    expect(await rowOf(AGGREGATE_ID)).toMatchObject({ isDeleted: true });
  });
});

describe("executor keeps foreign tenant and unknown keys out of the event", () => {
  test("create with a foreign tenantId is denied for an ordinary user", async () => {
    await expect(crud.create({ title: "x", tenantId: FOREIGN_TENANT }, admin, tdb)).rejects.toThrow(
      /tenant of the stream/,
    );
  });

  test("update with a foreign tenantId is denied for an ordinary user", async () => {
    const created = await crud.create({ title: "x" }, admin, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    await expect(
      crud.update({ id: created.data.id, changes: { tenantId: FOREIGN_TENANT } }, admin, tdb),
    ).rejects.toThrow(/tenant of the stream/);
    expect((await rowOf(String(created.data.id)))?.tenantId).toBe(admin.tenantId);
  });

  test("keys that are neither fields nor columns are rejected and no event is written", async () => {
    await expect(crud.create({ title: "x", bogusKey: "y" }, admin, tdb)).rejects.toThrow(
      /bogusKey/,
    );

    const created = await crud.create({ title: "x" }, admin, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    const id = String(created.data.id);
    await expect(
      crud.update(
        { id: created.data.id, version: 1, changes: { title: "z", otherBogus: 1 } },
        admin,
        tdb,
      ),
    ).rejects.toThrow(/otherBogus/);

    expect(await payloadsOf(id, "keyed-note.updated")).toHaveLength(0);
  });
});
