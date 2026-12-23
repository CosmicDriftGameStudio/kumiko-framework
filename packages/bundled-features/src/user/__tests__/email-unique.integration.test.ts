// The database alone keeps an email unique, without the pre-flight check of user:create. With a
// blind-index key the email column holds ciphertext and the index over email_bidx decides, without
// one the plain index does; both leave soft-deleted rows out.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  computeBlindIndex,
  configureBlindIndexKey,
  decodeBlindIndexKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient, createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  createTenantDb,
  emptyStackBeforeEachTest,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createUserFeature } from "../feature.ts";
import { userEntity, userTable } from "../schema/user.ts";

const EMAIL = "taken@example.com";
const KEY = Buffer.alloc(32, 9).toString("base64");
const EMAIL_BIDX = computeBlindIndex(decodeBlindIndexKey(KEY), EMAIL);

const executor = createEventStoreExecutor(userTable, userEntity, { entityName: "user" });
const systemUser = createSystemUser(SYSTEM_TENANT_ID);
const stack = setupTestStackForSuite(() => ({ features: [createUserFeature()] }));
emptyStackBeforeEachTest(stack);

const systemDb = () =>
  createTenantDb({
    db: stack.db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "test reads the tenant-agnostic user rows",
  });

const create = () => executor.create({ email: EMAIL, displayName: "Max" }, systemUser, systemDb());
const restore = (id: string) => executor.restore({ id }, systemUser, systemDb());

async function createdId(): Promise<string> {
  const result = await create();
  if (!result.isSuccess) throw new Error(`create was refused: ${result.error.code}`);
  return String(result.data.id);
}

async function createAndSoftDelete(): Promise<string> {
  const id = await createdId();
  const { isSuccess } = await executor.delete({ id }, systemUser, systemDb());
  if (!isSuccess) throw new Error("soft delete was refused");
  return id;
}

const storedRows = async () => [
  ...(await asRawClient(stack.db).unsafe(
    `SELECT id, is_deleted, email, email_bidx FROM read_users ORDER BY is_deleted`,
  )),
];

const refusedBy = (constraintName: string) => ({
  isSuccess: false,
  error: { code: "unique_violation", httpStatus: 409, details: { constraintName } },
});

describe("with a blind-index key", () => {
  subjectKeysForEachTest();
  beforeEach(() => configureBlindIndexKey(KEY));
  afterEach(() => resetBlindIndexKeyForTests());

  test("of two creates at once one wins, the blind index refuses the other", async () => {
    const results = await Promise.all([create(), create()]);
    const winners = results.flatMap((result) => (result.isSuccess ? [result.data] : []));
    expect(results.filter(({ isSuccess }) => !isSuccess)).toMatchObject([
      refusedBy("read_users_email_unique_bidx"),
    ]);
    expect(await storedRows()).toMatchObject([{ id: winners[0]?.id, email_bidx: EMAIL_BIDX }]);
  });

  test("the email of a soft-deleted user is free again, both rows keep its index", async () => {
    const deleted = await createAndSoftDelete();
    const live = await createdId();
    expect(await storedRows()).toMatchObject([
      { id: live, is_deleted: false, email_bidx: EMAIL_BIDX },
      { id: deleted, is_deleted: true, email_bidx: EMAIL_BIDX },
    ]);
  });
});

describe("without a blind-index key", () => {
  // Keys left behind by another file in this process would exercise the other index.
  beforeEach(() => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  });
  const plainRow = (id: string, isDeleted: boolean) => ({
    id,
    is_deleted: isDeleted,
    email: EMAIL,
    email_bidx: null,
  });

  test("the email of a soft-deleted user is free again", async () => {
    const deleted = await createAndSoftDelete();
    const live = await createdId();
    expect(await storedRows()).toEqual([plainRow(live, false), plainRow(deleted, true)]);
  });

  test("a second live user is refused", async () => {
    const live = await createdId();
    expect(await create()).toMatchObject(refusedBy("read_users_email_unique"));
    expect(await storedRows()).toEqual([plainRow(live, false)]);
  });

  test("a soft-deleted user whose email was taken again cannot be restored", async () => {
    const deleted = await createAndSoftDelete();
    const live = await createdId();
    expect(await restore(deleted)).toMatchObject(refusedBy("read_users_email_unique"));
    expect(await storedRows()).toEqual([plainRow(live, false), plainRow(deleted, true)]);
  });

  test("a soft-deleted user whose email is still free can be restored", async () => {
    const id = await createAndSoftDelete();
    expect(await restore(id)).toMatchObject({ isSuccess: true });
    expect(await storedRows()).toEqual([plainRow(id, false)]);
  });
});
