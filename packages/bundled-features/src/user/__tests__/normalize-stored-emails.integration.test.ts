// Accounts created before emails were lower-cased keep the address as typed, encrypted, with a
// blind index over that raw value; every lookup lower-cases its input and misses them. The legacy
// rows are written through the executor without the handler's normalization, as 0.424 did.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  alignLiveRowVersionsWithStreams,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createTenantDb,
  emptyStackBeforeEachTest,
  resetBlindIndexKeyForTests,
  storedEvents,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { PASSWORD } from "../../__tests__/account-stage.ts";
import {
  answerOf,
  authStackForSuite,
  REFUSED,
} from "../../auth-email-password/__tests__/auth-stage.ts";
import { hashPassword } from "../../shared/index.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { normalizeStoredUserEmails } from "../normalize-stored-emails.ts";
import { userEntity, userTable } from "../schema/user.ts";

// A domain event on the user stream, the shape an app feature appends on a user aggregate.
const userNotesFeature = defineFeature("user-notes", (r) => {
  r.defineEvent("noted", z.object({ note: z.string() }), { piiFields: "none" });
});

const legacyUserExecutor = createEventStoreExecutor(userTable, userEntity, { entityName: "user" });
const { stack, login, signIn } = authStackForSuite({ features: [userNotesFeature] });
emptyStackBeforeEachTest(stack);
subjectKeysForEachTest();
beforeEach(() => configureBlindIndexKey(Buffer.alloc(32, 21).toString("base64")));
afterEach(() => resetBlindIndexKeyForTests());

const NOTHING_FOUND = {
  rewrittenUserIds: [],
  duplicateUserIds: [],
  versionConflictUserIds: [],
  undecryptableUserIds: [],
  failedUsers: [],
};

async function createUserAsStoredBefore(email: string): Promise<string> {
  const by = createSystemUser(SYSTEM_TENANT_ID);
  const tdb = createTenantDb({
    db: stack.db,
    tenantId: by.tenantId,
    mode: "system",
    reason: "User is tenant-agnostic, the legacy row is written through a system-mode handle",
  });
  const user = { email, displayName: "Max", passwordHash: await hashPassword(PASSWORD) };
  const result = await legacyUserExecutor.create(user, by, tdb);
  if (!result.isSuccess) throw new Error(`legacy user insert failed: ${result.error.code}`);
  const userId = String(result.data["id"]);
  const membership = { userId, tenantId: crypto.randomUUID(), roles: ["User"] };
  await seedTenantMembership(stack.db, membership);
  return userId;
}

const signedInId = async (email: string) => (await signIn({ email })).user.id;

describe("normalizeStoredUserEmails", () => {
  test("lets an account stored in upper case sign in, and finds nothing the second time", async () => {
    const id = await createUserAsStoredBefore("Max@X.de");
    expect(await answerOf(await login("max@x.de"))).toBe(REFUSED);

    const first = await normalizeStoredUserEmails(stack.db);

    expect(first).toEqual({ ...NOTHING_FOUND, rewrittenUserIds: [id] });
    expect(await signedInId("max@x.de")).toBe(id);

    const events = await storedEvents(stack.db, { aggregateId: id });
    expect(await normalizeStoredUserEmails(stack.db)).toEqual(NOTHING_FOUND);
    expect(await storedEvents(stack.db, { aggregateId: id })).toEqual(events);
  });

  test("goes on beyond the first batch", async () => {
    await createUserAsStoredBefore("a1@x.de");
    const second = await createUserAsStoredBefore("A2@X.de");
    await createUserAsStoredBefore("a3@x.de");
    const fourth = await createUserAsStoredBefore("A4@X.de");
    const fifth = await createUserAsStoredBefore("A5@X.de");

    const { rewrittenUserIds } = await normalizeStoredUserEmails(stack.db, { batchSize: 2 });

    expect(rewrittenUserIds.toSorted()).toEqual([second, fourth, fifth].sort());
    expect(await signedInId("a5@x.de")).toBe(fifth);
  });

  test("only reports a duplicate, the lower-case account stays", async () => {
    const legacyId = await createUserAsStoredBefore("Dup@X.de");
    const lowerId = await createUserAsStoredBefore("dup@x.de");

    const result = await normalizeStoredUserEmails(stack.db);

    expect(result).toEqual({ ...NOTHING_FOUND, duplicateUserIds: [legacyId] });
    const users = await selectMany<{ id: string; version: number }>(stack.db, userTable);
    expect(users.map(({ id, version }) => `${id} v${version}`).sort()).toEqual(
      [`${legacyId} v1`, `${lowerId} v1`].sort(),
    );
    expect(await signedInId("dup@x.de")).toBe(lowerId);
  });

  test("reports a row behind its stream, and repairs it once aligned", async () => {
    const id = await createUserAsStoredBefore("Late@X.de");
    await append(stack.db, {
      aggregateId: id,
      aggregateType: "user",
      tenantId: SYSTEM_TENANT_ID,
      expectedVersion: 1,
      type: "user-notes:event:noted",
      payload: { note: "written by a release that left row.version behind" },
      metadata: { userId: "test-legacy" },
    });

    const beforeAlign = await normalizeStoredUserEmails(stack.db);
    expect(beforeAlign).toEqual({ ...NOTHING_FOUND, versionConflictUserIds: [id] });

    await alignLiveRowVersionsWithStreams(stack.db, userTable.tableName, ["user"], true);
    const afterAlign = await normalizeStoredUserEmails(stack.db);
    expect(afterAlign).toEqual({ ...NOTHING_FOUND, rewrittenUserIds: [id] });
    expect(await signedInId("late@x.de")).toBe(id);
  });

  test("reports a failing rewrite by code only and goes on with the next account", async () => {
    const kms = new KmsLostAfterFirstRead();
    configurePiiSubjectKms(kms);
    const brokenId = await createUserAsStoredBefore("Broken@X.de");
    const laterId = await createUserAsStoredBefore("Later@X.de");
    kms.lostUserId = brokenId;

    expect(await normalizeStoredUserEmails(stack.db)).toEqual({
      ...NOTHING_FOUND,
      failedUsers: [{ userId: brokenId, code: "EncryptionUnavailableError" }],
      rewrittenUserIds: [laterId],
    });
    expect(await signedInId("later@x.de")).toBe(laterId);
  });
});

// The subject key answers the decrypt, then the KMS is gone for that subject, so the rewrite throws.
class KmsLostAfterFirstRead extends InMemoryKmsAdapter {
  lostUserId: string | undefined;
  private readsOfLostUser = 0;

  override async getKey(subject: SubjectId): Promise<Buffer> {
    if (subject.kind === "user" && subject.userId === this.lostUserId) {
      this.readsOfLostUser += 1;
      if (this.readsOfLostUser > 1) throw new Error("KMS unavailable");
    }
    return super.getKey(subject);
  }
}
