// The plaintext `read_users_email_unique` index used to be a full
// unique index regardless of softDelete: a soft-deleted user permanently
// blocked reuse of its email whenever PII/blind-index wasn't configured
// (the *_bidx partial index only helps once a blind-index key is actually
// configured). buildEntityTable / deriveEntityTableMeta now attach
// `WHERE "is_deleted" = false` to any explicitly declared unique index on a
// softDelete entity that doesn't carry an author-provided `where` of its own
// — this proves the plaintext path directly, with no blind-index key
// configured at all.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  asRawClient,
  createEventStoreExecutor,
  withEsMaintenance,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { userEntity, userTable } from "../schema/user.ts";

let testDb: TestDb;
const executor = createEventStoreExecutor(userTable, userEntity, { entityName: "user" });

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, userEntity, "user");
});

const systemUser = createSystemUser(SYSTEM_TENANT_ID);

const systemDb = () =>
  createTenantDb({
    db: testDb.db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "test reads the tenant-agnostic user rows",
  });

const create = (email: string, displayName: string) =>
  executor.create({ email, displayName }, systemUser, systemDb());
const softDelete = (id: number | string) => executor.delete({ id }, systemUser, systemDb());
const restore = (id: number | string) => executor.restore({ id }, systemUser, systemDb());

function succeeded<T>(result: { isSuccess: true; data: T } | { isSuccess: false }, what: string) {
  if (!result.isSuccess) throw new Error(`expected ${what} to succeed`);
  return result.data;
}

function failure<E>(result: { isSuccess: true } | { isSuccess: false; error: E }, why: string) {
  if (result.isSuccess) throw new Error(why);
  return result.error;
}

const rowsByEmail = async (email: string) =>
  (await asRawClient(testDb.db).unsafe(
    `SELECT "id", "is_deleted" FROM "read_users" WHERE "email" = $1 ORDER BY "is_deleted"`,
    [email],
  )) as ReadonlyArray<{ id: string; is_deleted: boolean }>;

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_users RESTART IDENTITY CASCADE`),
  );
  // The premise of this file is "nothing configured" — global crypto state
  // from another test file running first in the same process must not leak
  // in and accidentally exercise the bidx path instead of the plaintext one.
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

describe("email unique constraint on the plaintext column (no blind index configured)", () => {
  test("a soft-deleted user's email is reusable when no blind index is configured", async () => {
    const email = "plaintext-soft-deleted@example.com";
    const created = succeeded(await create(email, "Departing Plaintext User"), "create");
    succeeded(await softDelete(created.id), "soft-delete");
    const reCreated = succeeded(
      await create(email, "Plaintext Squatter"),
      "re-create with the same email, once the original row is soft-deleted,",
    );
    expect(reCreated.id).not.toBe(created.id);

    // DB-proof: both rows survive under the plaintext email — the
    // soft-deleted original stays untouched, the new live row now also
    // carries the email, since the partial index only enforces uniqueness
    // among non-deleted rows.
    expect(await rowsByEmail(email)).toEqual([
      { id: String(reCreated.id), is_deleted: false },
      { id: String(created.id), is_deleted: true },
    ]);

    // Proves the plaintext path was actually exercised, not the bidx one:
    // no blind-index key is configured in this file, so email_bidx stays NULL.
    const plaintextRows = (await asRawClient(testDb.db).unsafe(
      `SELECT "email", "email_bidx" FROM "read_users" WHERE "id" = $1::uuid`,
      [reCreated.id],
    )) as ReadonlyArray<{ email: string; email_bidx: string | null }>;
    expect(plaintextRows[0]?.email).toBe(email);
    expect(plaintextRows[0]?.email_bidx).toBeNull();
  });

  test("a second live user with the same email is still rejected", async () => {
    const email = "plaintext-live-collision@example.com";
    succeeded(await create(email, "First Plaintext User"), "first create");
    const error = failure(
      await create(email, "Second Plaintext User"),
      "expected second create with the same live email to fail",
    );

    expect(error.code).toBe("unique_violation");
    expect(error.httpStatus).toBe(409);
    const details = error.details as { constraintName?: string };
    expect(details.constraintName).toBe("read_users_email_unique");

    // DB-proof: only the first row survives under that email.
    expect(await rowsByEmail(email)).toHaveLength(1);
  });

  test("restoring a soft-deleted user whose email was re-taken fails with unique_violation and changes nothing", async () => {
    const email = "plaintext-restore-conflict@example.com";
    const original = succeeded(await create(email, "Original Plaintext User"), "create");
    succeeded(await softDelete(original.id), "soft-delete");
    const successor = succeeded(await create(email, "Plaintext Successor"), "re-create");

    const error = failure(
      await restore(original.id),
      "expected restore to fail while a live row holds the same email",
    );
    expect(error.code).toBe("unique_violation");
    expect(error.httpStatus).toBe(409);

    expect(await rowsByEmail(email)).toEqual([
      { id: String(successor.id), is_deleted: false },
      { id: String(original.id), is_deleted: true },
    ]);
  });

  test("restoring a soft-deleted user succeeds when its email was not re-taken", async () => {
    const email = "plaintext-restore-free@example.com";
    const created = succeeded(await create(email, "Restorable Plaintext User"), "create");
    succeeded(await softDelete(created.id), "soft-delete");
    succeeded(await restore(created.id), "restore");

    expect(await rowsByEmail(email)).toEqual([{ id: String(created.id), is_deleted: false }]);
  });
});
