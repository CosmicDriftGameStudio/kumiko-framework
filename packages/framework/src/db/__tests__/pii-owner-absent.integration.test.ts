// Entity PII field `personal: { of: "ownerId", whenAbsent: "tenant" }` with a
// nullable owner: rows without an owner stay editable, deletable and
// rebuildable with KMS on, encrypted under the tenant key instead of failing
// with SubjectResolutionError. Real HTTP + setupTestStack; the DB is only read
// for the raw-storage asserts.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore, setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { configureBlindIndexKey, resetBlindIndexKeyForTests } from "../../crypto/blind-index.ts";
import { InMemoryKmsAdapter } from "../../crypto/in-memory-kms-adapter.ts";
import {
  configurePiiSubjectKms,
  PII_CIPHERTEXT_PREFIX,
  PII_ERASED_SENTINEL,
} from "../../crypto/pii-field-encryption.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { append } from "../../event-store/index.ts";
import { runPiiEventBackfill } from "../../migrations/pii-event-backfill.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { asRawClient } from "../query.ts";
import { CountingKmsAdapter } from "./counting-kms-adapter.ts";

const admin = TestUsers.admin;
const OWNER = generateId();

const itemEntity = createEntity({
  name: "item",
  table: "pii_owner_absent_items",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    name: createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
  },
});

const feature = defineFeature("ownerabsent", (r) => {
  r.entity(itemEntity);
  r.crud(itemEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["Admin"] } },
  });
});

const CREATE = "ownerabsent:write:item:create";
const UPDATE = "ownerabsent:write:item:update";
const DELETE = "ownerabsent:write:item:delete";
const DETAIL = "ownerabsent:query:item:detail";
const LIST = "ownerabsent:query:item:list";
const PROJECTION = "ownerabsent:projection:item-entity";
const TENANT_PREFIX = `${PII_CIPHERTEXT_PREFIX}tenant:${admin.tenantId}:`;
const USER_PREFIX = `${PII_CIPHERTEXT_PREFIX}user:${OWNER}:`;

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [feature] });
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(async () => {
  resetPiiSubjectKmsForTests();
  await resetEventStore(stack, ["pii_owner_absent_items"]);
});

function enableKms(): void {
  configurePiiSubjectKms(new InMemoryKmsAdapter());
}

async function createRow(fields: Record<string, unknown>): Promise<string> {
  const { id } = await stack.http.writeOk<{ id: string }>(CREATE, fields, admin);
  return id;
}

// The Klartext-era row from the issue: created before the KMS was on, no owner.
async function seedOwnerlessPlaintextRow(): Promise<string> {
  resetPiiSubjectKmsForTests();
  const id = await createRow({ name: "plain name" });
  enableKms();
  await rebuildProjection(PROJECTION, { db: stack.db, registry: stack.registry });
  return id;
}

async function detail(id: string): Promise<Record<string, unknown>> {
  return stack.http.queryOk<Record<string, unknown>>(DETAIL, { id }, admin);
}

async function update(id: string, changes: Record<string, unknown>) {
  const row = await detail(id);
  return stack.http.write(UPDATE, { id, version: row["version"], changes }, admin);
}

async function lastEventNames(
  id: string,
): Promise<{ changesName: string | null; previousName: string | null }> {
  const rows = await asRawClient(stack.db).unsafe<{
    changes_name: string | null;
    previous_name: string | null;
  }>(
    `SELECT payload->'changes'->>'name' AS changes_name, payload->'previous'->>'name' AS previous_name
     FROM kumiko_events WHERE aggregate_id = $1 ORDER BY version DESC LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error(`no event for ${id}`);
  return { changesName: row.changes_name, previousName: row.previous_name };
}

async function lastEventPreviousKeys(id: string): Promise<readonly string[]> {
  const rows = await asRawClient(stack.db).unsafe<{ keys: string[] }>(
    `SELECT ARRAY(SELECT jsonb_object_keys(payload->'previous')) AS keys
     FROM kumiko_events WHERE aggregate_id = $1 ORDER BY version DESC LIMIT 1`,
    [id],
  );
  return rows[0]?.keys ?? [];
}

async function projectionColumns(id: string): Promise<Record<string, unknown>> {
  const rows = await asRawClient(stack.db).unsafe<Record<string, unknown>>(
    `SELECT name, owner_id, version FROM pii_owner_absent_items WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error(`no row ${id}`);
  return row;
}

async function listedNames(): Promise<unknown[]> {
  const page = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(LIST, {}, admin);
  return page.rows.map((row) => row["name"]).sort();
}

describe("key lookups of one list read", () => {
  test("rows of the same subject share one lookup, a later list looks up again", async () => {
    const kms = new CountingKmsAdapter();
    configurePiiSubjectKms(kms);
    for (const name of ["a", "b", "c"]) await createRow({ name });
    await createRow({ name: "owned", ownerId: OWNER });
    kms.keyLookups = 0;

    expect(await listedNames()).toEqual(["a", "b", "c", "owned"]);
    expect(kms.keyLookups).toBe(2);

    await listedNames();
    expect(kms.keyLookups).toBe(4);
  });

  test("a key erased between two lists reads as erased, other subjects stay readable", async () => {
    const kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
    await createRow({ name: "a" });
    await createRow({ name: "owned", ownerId: OWNER });
    expect(await listedNames()).toEqual(["a", "owned"]);

    await kms.eraseKey({ kind: "user", userId: OWNER });

    expect(await listedNames()).toEqual([PII_ERASED_SENTINEL, "a"].sort());
  });
});

describe("entity PII whenAbsent: tenant", () => {
  test("update of an ownerless row encrypts under the tenant key; rebuild equals live", async () => {
    const id = await seedOwnerlessPlaintextRow();

    const res = await update(id, { name: "new name" });
    expect(res.status).toBeLessThan(300);

    const events = await lastEventNames(id);
    expect(events.changesName).toStartWith(TENANT_PREFIX);
    expect(events.previousName).toStartWith(TENANT_PREFIX);
    expect(await lastEventPreviousKeys(id)).toEqual(["name"]);

    const live = await projectionColumns(id);
    await rebuildProjection(PROJECTION, { db: stack.db, registry: stack.registry });
    expect(await projectionColumns(id)).toEqual(live);
    expect((await detail(id))["name"]).toBe("new name");
  });

  test("delete of an ownerless row succeeds and keeps the personal field out of previous", async () => {
    const id = await seedOwnerlessPlaintextRow();
    const row = await detail(id);

    const res = await stack.http.write(DELETE, { id, version: row["version"] }, admin);
    expect(res.status).toBeLessThan(300);

    const previousKeys = await lastEventPreviousKeys(id);
    expect(previousKeys).toContain("id");
    expect(previousKeys).not.toContain("name");
  });

  test("backfill encrypts a legacy delete event's plaintext previous of an ownerless row under the tenant key", async () => {
    resetPiiSubjectKmsForTests();
    const id = await createRow({ name: "plain name" });
    const row = await detail(id);
    // Legacy shape: old releases wrote personal fields in plaintext into the delete event's previous.
    await append(stack.db, {
      aggregateId: id,
      aggregateType: "item",
      tenantId: admin.tenantId,
      expectedVersion: Number(row["version"]),
      type: "item.deleted",
      payload: { previous: { id, name: "plain name" } },
      metadata: { userId: admin.id },
    });
    expect((await lastEventNames(id)).previousName).toBe("plain name");

    await asRawClient(stack.db).unsafe(
      `DROP TABLE IF EXISTS "kumiko_pii_backfill_state", "kumiko_pending_rebuilds"`,
    );
    resetBlindIndexKeyForTests();
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    enableKms();
    const result = await runPiiEventBackfill(stack.db, stack.registry);
    expect(result.status).toBe("ran");
    if (result.status === "ran") expect(result.failures).toEqual([]);

    expect((await lastEventNames(id)).previousName).toStartWith(TENANT_PREFIX);
    resetBlindIndexKeyForTests();
  });

  test("setting the owner in the same update keeps previous and changes under the user key", async () => {
    const id = await seedOwnerlessPlaintextRow();

    const res = await update(id, { ownerId: OWNER, name: "owned name" });
    expect(res.status).toBeLessThan(300);

    const events = await lastEventNames(id);
    expect(events.changesName).toStartWith(USER_PREFIX);
    expect(events.previousName).toStartWith(USER_PREFIX);
  });

  test("clearing the owner: previous stays under the user key, changes move to the tenant key", async () => {
    enableKms();
    const id = await createRow({ ownerId: OWNER, name: "owned name" });

    const res = await update(id, { ownerId: null, name: "anonymous name" });
    expect(res.status).toBeLessThan(300);

    const events = await lastEventNames(id);
    expect(events.previousName).toStartWith(USER_PREFIX);
    expect(events.changesName).toStartWith(TENANT_PREFIX);
    expect((await detail(id))["name"]).toBe("anonymous name");
  });
});
