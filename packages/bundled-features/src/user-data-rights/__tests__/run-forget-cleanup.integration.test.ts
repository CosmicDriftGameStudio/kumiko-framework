// The run that deletes the accounts whose grace period is over.
import { describe, expect, test } from "bun:test";
import {
  configuredPiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEntity,
  createTextField,
  defineFeature,
  EXT_USER_DATA,
  type UserDataDeleteHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { deleteRowViaEventStore, runJob } from "@cosmicdrift/kumiko-testing/helpers";
import {
  USER_ANONYMIZED_DISPLAY_NAME,
  USER_DELETED_DISPLAY_NAME,
  USER_STATUS,
  UserHandlers,
  userEntity,
  userTable,
} from "../../user/index.ts";
import { seedUser } from "../../user/seeding.ts";
import { updateUserLifecycle } from "../lib/update-user-lifecycle.ts";
import type { SendDeletionExecutedEmailFn } from "../run-forget-cleanup.ts";
import { UserDataRightsHandlers, UserDataRightsJobs } from "../web/constants.ts";
import {
  aMinuteAgo,
  dataRightsSuite,
  encryptedAccounts,
  inDays,
  newTenantId,
} from "./data-rights-stage.ts";

const { Active, DeletionRequested, Deleted } = USER_STATUS;

// Registered last, so it runs when the hooks of the platform have already changed the account.
let lastHook: UserDataDeleteHook = async () => {};
const lastHookFeature = defineFeature("last-hook", (r) => {
  const text = createTextField({ personal: false, reason: "technical_reference" });
  r.entity(createEntity({ name: "probe", table: "read_forget_last_hook", fields: { text } }));
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "probe",
    export: async () => null,
    delete: (ctx, strategy) => lastHook(ctx, strategy),
  });
});

const suite = dataRightsSuite({
  fileStore: createInMemoryFileProvider(),
  features: [lastHookFeature],
  jobs: { consumerLane: "worker" },
});
const { stack, member, dueMember, rowOf, statusOf, storedFile, storedFiles, runForget } = suite;

async function withLastHook<T>(hook: UserDataDeleteHook, run: () => Promise<T>): Promise<T> {
  lastHook = hook;
  try {
    return await run();
  } finally {
    lastHook = async () => {};
  }
}
async function expectForgotten(user: { readonly id: string; readonly email: string }) {
  const { email, displayName, passwordHash, status } = await rowOf(user);
  expect({ passwordHash, status }).toEqual({ passwordHash: null, status: Deleted });
  expect(email).toContain("anonymized.invalid");
  expect(email).not.toContain(user.email);
  expect([USER_DELETED_DISPLAY_NAME, USER_ANONYMIZED_DISPLAY_NAME]).toContain(displayName);
}

describe("which accounts", () => {
  test("one that is due loses person and files in every tenant, once; others keep all", async () => {
    const [here, there] = [newTenantId(), newTenantId()];
    const alice = await dueMember({ tenants: [here, there], displayName: "Alice Original" });
    const bob = await member({ tenants: [here] });
    await storedFile(alice, here);
    await storedFile(alice, there);
    const { id: bobsFile } = await storedFile(bob);
    const bobBefore = await rowOf(bob);
    expect(await storedFiles()).toHaveLength(3);

    const buildStorageProvider = suite.storageOf();
    expect(await runForget({ buildStorageProvider })).toMatchObject({
      processedUserIds: [alice.id],
      errors: [],
    });
    await expectForgotten(alice);
    expect(await storedFiles()).toEqual([{ id: bobsFile, owner: bob.id, isDeleted: false }]);
    expect(await rowOf(bob)).toEqual(bobBefore);
    expect(await runForget()).toMatchObject({ processedUserIds: [], hookCallsAttempted: 0 });
  });

  test("one without any membership", async () => {
    const orphan = await dueMember({ tenants: [] });
    expect((await runForget()).processedUserIds).toEqual([orphan.id]);
    await expectForgotten(orphan);
  });

  test("one whose row is already marked as deleted", async () => {
    const alice = await dueMember();
    const user = { table: userTable, entity: userEntity, entityName: "user" };
    await deleteRowViaEventStore(stack.db, user, { id: alice.id });
    expect((await runForget()).processedUserIds).toEqual([alice.id]);
    await expectForgotten(alice);
  });

  test.each([
    ["still in the grace period", DeletionRequested, inDays(1)],
    ["active", Active, null],
  ])("none that is %s", async (_case, status, gracePeriodEnd) => {
    const alice = await member({ status, gracePeriodEnd, tenants: [newTenantId()] });
    const before = await rowOf(alice);
    expect(await runForget()).toMatchObject({ processedUserIds: [], hookCallsAttempted: 0 });
    expect(await rowOf(alice)).toEqual(before);
  });
});

describe("a hook of a feature", () => {
  test("that fails undoes this account only", async () => {
    const [alice, bob] = [await dueMember(), await dueMember()];
    const before = await rowOf(alice);
    const failForAlice: UserDataDeleteHook = async ({ userId }) => {
      if (userId === alice.id) throw new Error("hook down");
    };
    const { processedUserIds, errors } = await withLastHook(failForAlice, runForget);
    expect(processedUserIds).toEqual([bob.id]);
    expect(errors).toMatchObject([
      { userId: alice.id, tenantId: alice.tenantId, entityName: "probe" },
    ]);
    expect(errors[0]?.message).toContain("hook down");
    expect(await rowOf(alice)).toEqual(before);
    await expectForgotten(bob);
  });

  test("that did not finish is reported, the account is deleted all the same", async () => {
    const alice = await dueMember();
    const { id: userId, tenantId } = alice;
    const reason = "partner has no delete call";
    const result = await withLastHook(async () => ({ status: "incomplete", reason }), runForget);
    const incomplete = [{ userId, tenantId, entityName: "probe", reason, rolledBack: false }];
    expect(result).toMatchObject({ processedUserIds: [userId], errors: [] });
    expect(result.incomplete).toEqual(incomplete);
    await expectForgotten(alice);
  });

  test("that did not finish before another tenant's failed is marked as undone", async () => {
    const tenants = [newTenantId(), newTenantId()];
    const alice = await dueMember({ tenants });
    let calls = 0;
    const result = await withLastHook(async () => {
      calls += 1;
      if (calls > 1) throw new Error("hook down");
      return { status: "incomplete", reason: "half" };
    }, runForget);
    expect(result.processedUserIds).toEqual([]);
    expect(result.incomplete).toMatchObject([{ entityName: "probe", rolledBack: true }]);
    expect(result.errors).toMatchObject([{ userId: alice.id, entityName: "probe" }]);
    expect(await statusOf(alice)).toBe(DeletionRequested);
  });

  test("that says ok leaves nothing to report", async () => {
    const alice = await dueMember();
    const result = await withLastHook(async () => ({ status: "ok" }), runForget);
    expect(result).toMatchObject({ processedUserIds: [alice.id], errors: [], incomplete: [] });
  });
});

describe("the mail about the deletion", () => {
  type Mail = Parameters<SendDeletionExecutedEmailFn>[0];
  function collecting(fail?: (mail: Mail) => boolean) {
    const mails: Mail[] = [];
    const sendDeletionExecutedEmail = async (mail: Mail) => {
      mails.push(mail);
      if (fail?.(mail)) throw new Error("mail server down");
    };
    return { mails, sendDeletionExecutedEmail };
  }

  test("goes once to the address the account had", async () => {
    const tenantIds = [newTenantId(), newTenantId()];
    const alice = await dueMember({ tenants: tenantIds });
    const { mails, sendDeletionExecutedEmail } = collecting();
    await runForget({ sendDeletionExecutedEmail });
    expect(mails).toHaveLength(1);
    const { userId, userEmail, userLocale, executedAt } = mails[0] ?? {};
    expect({ userId, userEmail, userLocale }).toEqual({
      userId: alice.id,
      userEmail: alice.email,
      userLocale: "de",
    });
    expect([...(mails[0]?.tenantIds ?? [])].sort()).toEqual([...tenantIds].sort());
    expect(Number.isNaN(Date.parse(String(executedAt)))).toBe(false);
  });

  test("that cannot be sent stops neither this deletion nor the next", async () => {
    const [alice, bob] = [await dueMember(), await dueMember()];
    const { mails, sendDeletionExecutedEmail } = collecting(({ userId }) => userId === alice.id);
    expect((await runForget({ sendDeletionExecutedEmail })).errors).toEqual([]);
    expect(mails.map(({ userId }) => userId).sort()).toEqual([alice.id, bob.id].sort());
    expect([await statusOf(alice), await statusOf(bob)]).toEqual([Deleted, Deleted]);
  });

  test("is not sent for a failed deletion", async () => {
    await dueMember();
    const { mails, sendDeletionExecutedEmail } = collecting();
    const fail: UserDataDeleteHook = async () => {
      throw new Error("hook down");
    };
    const { errors } = await withLastHook(fail, () => runForget({ sendDeletionExecutedEmail }));
    expect(errors).toHaveLength(1);
    expect(mails).toEqual([]);
  });

  test("is not sent without an address", async () => {
    const alice = await dueMember({ email: "" });
    const { mails, sendDeletionExecutedEmail } = collecting();
    await runForget({ sendDeletionExecutedEmail });
    expect(await statusOf(alice)).toBe(Deleted);
    expect(mails).toEqual([]);
  });
});

test("the job logs a hook that did not finish", async () => {
  const alice = await dueMember();
  const reason = "partner has no delete call";
  const incomplete: UserDataDeleteHook = async () => ({ status: "incomplete", reason });
  const warnings = (await withLastHook(incomplete, suite.runForgetJob)).join("\n");
  for (const part of ["incomplete hook", alice.id, "entityName=probe", "rolledBack=false"]) {
    expect(warnings).toContain(part);
  }
  expect(warnings).toContain(`reason=${reason}`);
  await expectForgotten(alice);
});

describe("the key of the user", () => {
  const { keyState, decrypted, expectShredded } = encryptedAccounts();
  const byCommand = () =>
    stack.http.writeOk(UserDataRightsHandlers.runForgetCleanup, {}, TestUsers.systemAdmin);

  test.each([
    ["the job", () => runJob(stack, UserDataRightsJobs.runForgetCleanup)],
    ["the admin's command", byCommand],
  ])("is erased by %s", async (_case, run) => {
    const alice = await dueMember();
    const subject = { kind: "user", userId: alice.id } as const;
    expect(await keyState(subject)).toBe("usable");
    await run();
    expect(await statusOf(alice)).toBe(Deleted);
    expect(await keyState(subject)).toBe("erased");
  });

  test("a key store that is down keeps the account as it was, for the next run", async () => {
    class FailingErase extends InMemoryKmsAdapter {
      override async eraseKey(): Promise<void> {
        throw new Error("kms unavailable");
      }
    }
    const alice = await dueMember();
    const before = await rowOf(alice);
    const { processedUserIds, errors } = await runForget({ kms: new FailingErase() });
    expect(processedUserIds).toEqual([]);
    expect(errors[0]?.message).toContain("kms unavailable");
    expect(await rowOf(alice)).toEqual(before);
  });

  test("takes every address with it, also one changed long before", async () => {
    const [oldEmail, newEmail] = ["alice.old@example.com", "alice.new@example.com"];
    const displayName = "Alice Previous Shred";
    const account = { email: oldEmail, displayName, passwordHash: "hashed", emailVerified: true };
    const alice = await seedUser(stack.db, account);
    const change = { id: alice.id, version: 1, changes: { email: newEmail } };
    await stack.http.writeOk(UserHandlers.update, change, TestUsers.systemAdmin);
    const [recorded = ""] = (await suite.recordedEmails(alice)).previous;
    expect(isPiiCiphertext(recorded)).toBe(true);
    expect(await decrypted(recorded)).toBe(oldEmail);

    const due = { status: DeletionRequested, gracePeriodEnd: aMinuteAgo() };
    await updateUserLifecycle(stack.db, alice.id, due);
    await byCommand();
    expect(await statusOf(alice)).toBe(Deleted);
    const events = await suite.storedText({ aggregateId: alice.id });
    expect(events).toContain(recorded);
    for (const plain of [oldEmail, newEmail, displayName]) expect(events).not.toContain(plain);
    const { changes, previous } = await suite.recordedEmails(alice);
    const emails = [...changes, ...previous];
    // Both sides of the change and the address the anonymizing replaced.
    expect(emails.filter(isPiiCiphertext).length).toBeGreaterThanOrEqual(3);
    await expectShredded(emails, alice.id);
  });

  test("already erased: an account from before the encryption is still forgotten", async () => {
    const alice = await dueMember();
    await configuredPiiSubjectKms()?.eraseKey(
      { kind: "user", userId: alice.id },
      { requestId: "test" },
    );
    expect(await runForget()).toMatchObject({ errors: [], processedUserIds: [alice.id] });
    expect(await statusOf(alice)).toBe(Deleted);
    const { changes, previous } = await suite.recordedEmails(alice);
    expect(previous).toContain(PII_ERASED_SENTINEL);
    await expectShredded([...changes, ...previous], alice.id);
  });
});
