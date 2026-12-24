// Older user streams live on the tenant that created the user, newer ones on SYSTEM_TENANT_ID, so
// every write to an old user ends in a version conflict. The backfill moves and renumbers each
// stream in global id order, also one that already has newer events on SYSTEM_TENANT_ID.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  asRawClient,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  captureClosedConnectionError,
  createTenantDb,
  emptyStackBeforeEachTest,
  seedRow,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { backfillUserStreamTenants } from "../db/queries/stream-tenant-backfill.ts";
import { createUserFeature } from "../feature.ts";
import { userEntity, userTable } from "../schema/user.ts";

const LEGACY_TENANT = testTenantId(11);
const LEGACY_USER = "aaaaaaaa-0000-4000-8000-000000000001";
const MODERN_USER = "aaaaaaaa-0000-4000-8000-000000000003";

const stack = setupTestStackForSuite(() => ({ features: [createUserFeature()] }));
emptyStackBeforeEachTest(stack);

/** Appends one event per type, on the stream the user has in `tenantId`. */
async function appendEvents(aggregateId: string, tenantId: TenantId, ...types: string[]) {
  for (const [expectedVersion, type] of types.entries()) {
    await append(stack.db, {
      aggregateId,
      aggregateType: "user",
      tenantId,
      expectedVersion,
      type,
      payload: type === "user.created" ? { email: "l@example.com" } : { changes: { a: 1 } },
      metadata: { userId: "test-migrator" },
    });
  }
}

/** The projection of the legacy stream; append() does not project. */
const projectLegacyUser = (version: number) =>
  seedRow(
    stack.db,
    userTable,
    {
      id: LEGACY_USER,
      tenantId: LEGACY_TENANT,
      email: "l@example.com",
      displayName: "Legacy",
      version,
    },
    { projectionOnly: "projection of the legacy stream appended above, append() does not project" },
  );

const streamOf = async (aggregateId: string) =>
  (
    await selectMany<{ tenantId: string; version: number; type: string }>(
      stack.db,
      eventsTable,
      { aggregateId },
      { orderBy: { col: "id", direction: "asc" } },
    )
  ).map(({ tenantId, version, type }) => [tenantId, version, type]);

describe("backfillUserStreamTenants", () => {
  test("moves a legacy stream to SYSTEM, after which the user can be written again", async () => {
    await appendEvents(LEGACY_USER, LEGACY_TENANT, "user.created", "user.updated");
    await projectLegacyUser(2);
    const executor = createEventStoreExecutor(userTable, userEntity, { entityName: "user" });
    const rename = () =>
      executor.update(
        { id: LEGACY_USER, version: 2, changes: { displayName: "After" } },
        createSystemUser(SYSTEM_TENANT_ID),
        createTenantDb({
          db: stack.db,
          tenantId: SYSTEM_TENANT_ID,
          mode: "system",
          reason: "test reads event-store streams across tenants",
        }),
      );
    expect(await rename()).toMatchObject({ isSuccess: false, error: { code: "version_conflict" } });

    expect(await backfillUserStreamTenants(stack.db)).toEqual({
      aggregatesMigrated: 1,
      eventsMigrated: 2,
      failed: [],
    });

    expect(await streamOf(LEGACY_USER)).toEqual([
      [SYSTEM_TENANT_ID, 1, "user.created"],
      [SYSTEM_TENANT_ID, 2, "user.updated"],
    ]);
    expect(await rename()).toMatchObject({ isSuccess: true });
  });

  test("merges a split stream in global id order", async () => {
    await appendEvents(LEGACY_USER, LEGACY_TENANT, "user.created", "user.updated");
    await appendEvents(LEGACY_USER, SYSTEM_TENANT_ID, "user.restricted");
    await projectLegacyUser(2);

    expect(await backfillUserStreamTenants(stack.db)).toEqual({
      aggregatesMigrated: 1,
      eventsMigrated: 3,
      failed: [],
    });

    expect(await streamOf(LEGACY_USER)).toEqual([
      [SYSTEM_TENANT_ID, 1, "user.created"],
      [SYSTEM_TENANT_ID, 2, "user.updated"],
      [SYSTEM_TENANT_ID, 3, "user.restricted"],
    ]);
  });

  test("leaves modern streams alone, and a second run finds nothing", async () => {
    await appendEvents(MODERN_USER, SYSTEM_TENANT_ID, "user.created");
    await appendEvents(LEGACY_USER, LEGACY_TENANT, "user.created");

    expect(await backfillUserStreamTenants(stack.db)).toMatchObject({ aggregatesMigrated: 1 });
    expect(await backfillUserStreamTenants(stack.db)).toMatchObject({
      aggregatesMigrated: 0,
      eventsMigrated: 0,
    });
    expect(await streamOf(MODERN_USER)).toEqual([[SYSTEM_TENANT_ID, 1, "user.created"]]);
  });

  test("drops stale snapshots and moves the archive marker to SYSTEM", async () => {
    const client = asRawClient(stack.db);
    await appendEvents(LEGACY_USER, LEGACY_TENANT, "user.created");
    await client.unsafe(
      `INSERT INTO kumiko_snapshots (aggregate_id, aggregate_type, tenant_id, version, state)
       VALUES ($1::uuid, 'user', $2::uuid, 1, '{}'::jsonb)`,
      [LEGACY_USER, LEGACY_TENANT],
    );
    await client.unsafe(
      `INSERT INTO kumiko_archived_streams (tenant_id, aggregate_id, aggregate_type, archived_by)
       VALUES ($1::uuid, $2::uuid, 'user', 'test')`,
      [LEGACY_TENANT, LEGACY_USER],
    );

    expect((await backfillUserStreamTenants(stack.db)).failed).toEqual([]);

    expect(await client.unsafe(`SELECT aggregate_id FROM kumiko_snapshots`)).toHaveLength(0);
    const archived = await client.unsafe(
      `SELECT tenant_id, aggregate_id FROM kumiko_archived_streams`,
    );
    expect([...archived]).toEqual([{ tenant_id: SYSTEM_TENANT_ID, aggregate_id: LEGACY_USER }]);
  });
});

// Only the scan for candidates retries; the migration itself runs in a transaction.
describe("the scan for candidates on a closed connection", () => {
  let closedConnection: unknown;
  beforeAll(async () => {
    closedConnection = await captureClosedConnectionError();
  });

  function clientFailing(times: number) {
    const failures = Array.from({ length: times }, () => closedConnection);
    const client = {
      calls: 0,
      options: { max: 1 },
      unsafe: async () => {
        client.calls++;
        if (failures.length > 0) throw failures.shift();
        return [];
      },
      begin: () => {
        throw new Error("not used in test");
      },
    };
    return client;
  }

  test("is tried again once and completes", async () => {
    const db = clientFailing(1);
    expect(await backfillUserStreamTenants(db as never)).toEqual({
      aggregatesMigrated: 0,
      eventsMigrated: 0,
      failed: [],
    });
    expect(db.calls).toBe(2);
  });

  test("gives up after three calls with a pool of one", async () => {
    const db = clientFailing(3);
    await expect(backfillUserStreamTenants(db as never)).rejects.toBe(closedConnection);
    expect(db.calls).toBe(3);
  });
});
