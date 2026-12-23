// Forget-cleanup runner integration test.
//
// User requirement: after the deletion period, no data should remain, including
// across tenants. This test runs the pipeline and verifies:
//   - Expired grace period + DeletionRequested → user row anonymized,
//     status=Deleted, and all of the user's file_refs removed in ALL tenants.
//   - Cross-tenant: Alice belongs to Tenant A + B, so Forget iterates both
//     memberships.
//   - Future grace period: a user with gracePeriodEnd > now remains untouched.
//   - Other-user isolation: Bob (active) loses no data.
//   - Idempotency: the second run is a no-op.
//
// Strategy mapping (retention.strategy → UserDataDeleteStrategy) is pinned in
// the unit test (policy-to-strategy.test.ts), not here. This covers only the
// end-to-end default path (delete).

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createFilesFeature, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { createTzContext, getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  deleteRowViaEventStore,
  resetPiiSubjectKmsForTests,
  resetTestTables,
  seedRowViaEventStore,
  setupTestStackForSuite,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../../tenant/membership-table.ts";
import {
  createUserFeature,
  USER_ANONYMIZED_DISPLAY_NAME,
  USER_DELETED_DISPLAY_NAME,
  USER_STATUS,
  UserHandlers,
  userEntity,
  userTable,
} from "../../user/index.ts";
import { seedUser as seedUserViaExecutor } from "../../user/seeding.ts";
import { createUserDataRightsDefaultsFeature } from "../../user-data-rights-defaults/index.ts";
import { updateUserLifecycle } from "../lib/update-user-lifecycle.ts";
import { runForgetCleanup } from "../run-forget-cleanup.ts";
import { UserDataRightsHandlers, UserDataRightsJobs } from "../web/constants.ts";
import {
  decryptEmail,
  emailsIn,
  expectEmailsShredded,
  setupSubjectKmsForTest,
} from "./forget-shredding-test-helpers.ts";

const TENANT_A = "00000000-0000-4000-8000-00000000000a";
const TENANT_B = "00000000-0000-4000-8000-00000000000b";

// Deterministic UUIDs for tests — uses the same helper as
// user-data-rights-defaults.
function uuid(suffix: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${suffix.toString(16).padStart(12, "0")}`;
}

const ALICE_ID = uuid(1);
const BOB_ID = uuid(2);
const FUTURE_USER_ID = uuid(3);

const stack = setupTestStackForSuite(() => ({
  features: [
    createUserFeature(),
    createFilesFeature(),
    ...userDataRightsFeatures(),
    createUserDataRightsDefaultsFeature(),
  ],
  jobs: { consumerLane: "worker" },
}));

beforeAll(async () => {
  // The tenant feature is not in this stack, so create the membership table
  // directly from its entity.
  await unsafeCreateEntityTable(stack.db, tenantMembershipEntity);
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    "read_tenant_memberships",
    fileRefsTable,
    eventsTable,
  ]);
});

type Instant = InstanceType<ReturnType<typeof getTemporal>["Instant"]>;

function instantFromOffsetMs(offsetMs: number): Instant {
  return getTemporal().Instant.fromEpochMilliseconds(Date.now() + offsetMs);
}

const NOW = (): Instant => getTemporal().Now.instant();

type UserOverrides = {
  status?: string;
  gracePeriodEnd?: Instant | null;
  email?: string;
  displayName?: string;
};

async function seedUser(id: string, overrides: UserOverrides = {}): Promise<void> {
  await seedRowViaEventStore(stack.db, userTable, {
    id,
    email: overrides.email ?? `user-${id}@example.com`,
    passwordHash: "hashed",
    displayName: overrides.displayName ?? `User ${id}`,
    locale: "de",
    emailVerified: true,
    roles: '["Member"]',
    status: overrides.status ?? USER_STATUS.Active,
    gracePeriodEnd: overrides.gracePeriodEnd ?? null,
  });
}

async function seedMembership(userId: string, tenantId: string): Promise<void> {
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
    tenantId,
    userId,
    roles: '["Member"]',
  });
}

// A user whose deletion grace period expired 1min ago, member of `tenants`.
async function seedDueUser(
  id: string,
  overrides: UserOverrides = {},
  tenants: readonly string[] = [TENANT_A],
): Promise<void> {
  await seedUser(id, {
    status: USER_STATUS.DeletionRequested,
    gracePeriodEnd: instantFromOffsetMs(-60 * 1000),
    ...overrides,
  });
  for (const tenantId of tenants) await seedMembership(id, tenantId);
}

async function rawRows<T>(query: string, params: readonly unknown[]): Promise<T[]> {
  const result = await asRawClient(stack.db).unsafe(query, [...params]);
  // biome-ignore lint/suspicious/noExplicitAny: drizzle execute typing
  return ((result as any).rows ?? result) as T[];
}

async function seedFileRef(
  id: string,
  tenantId: string,
  insertedById: string | null,
  fileName: string,
): Promise<void> {
  await rawRows(
    `INSERT INTO file_refs (id, tenant_id, storage_key, file_name, mime_type, size, inserted_by_id)
     VALUES ($1, $2, $3, $4, 'application/pdf', 1024, $5) ON CONFLICT (id) DO NOTHING`,
    [id, tenantId, `storage/${id}`, fileName, insertedById],
  );
}

async function fetchUser(id: string) {
  const rows = await rawRows<{
    email: string;
    display_name: string;
    password_hash: string | null;
    status: string;
    deleted_at: string | null;
  }>(
    "SELECT email, display_name, password_hash, status, deleted_at FROM read_users WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}

const fetchFileRefsForUser = (tenantId: string, userId: string) =>
  rawRows("SELECT id FROM file_refs WHERE tenant_id = $1 AND inserted_by_id = $2", [
    tenantId,
    userId,
  ]);

function runForget(overrides: Partial<Parameters<typeof runForgetCleanup>[0]> = {}) {
  return runForgetCleanup({ db: stack.db, registry: stack.registry, now: NOW(), ...overrides });
}

type DeleteOutcome = undefined | { status: "ok" } | { status: "incomplete"; reason: string };
type DeleteHook = (
  ctx: { userId: string; tenantId: string; db: unknown },
  strategy: string,
) => Promise<DeleteOutcome>;

// The registry is shared across tests, so the patched user delete hook is always restored.
async function withUserDeleteHook<T>(
  patch: (original: DeleteHook) => DeleteHook,
  run: () => Promise<T>,
): Promise<T> {
  const usages = stack.registry.getExtensionUsages("userData");
  const userUsage = usages.find((u) => u.entityName === "user");
  if (!userUsage?.options) throw new Error("user usage not found");
  const options = userUsage.options as { delete: DeleteHook };
  const original = options.delete;
  options.delete = patch(original);
  try {
    return await run();
  } finally {
    options.delete = original;
  }
}

describe("runForgetCleanup :: happy path (Cross-Tenant Account-Deletion)", () => {
  test("Alice (DeletionRequested + grace expired) → user anonymized + files weg in beiden Tenants", async () => {
    await seedDueUser(ALICE_ID, { email: "alice@example.com", displayName: "Alice" }, [
      TENANT_A,
      TENANT_B,
    ]);
    await seedFileRef(uuid(101), TENANT_A, ALICE_ID, "alice-a-doc.pdf");
    await seedFileRef(uuid(102), TENANT_A, ALICE_ID, "alice-a-other.pdf");
    await seedFileRef(uuid(103), TENANT_B, ALICE_ID, "alice-b-doc.pdf");
    // Negative control: Bob is active, his data must remain untouched.
    await seedUser(BOB_ID);
    await seedMembership(BOB_ID, TENANT_A);
    await seedFileRef(uuid(201), TENANT_A, BOB_ID, "bob-a-doc.pdf");

    const result = await runForget();

    expect(result.processedUserIds).toContain(ALICE_ID);
    expect(result.errors).toEqual([]);
    const aliceRow = await fetchUser(ALICE_ID);
    expect(aliceRow).not.toBeNull();
    expect(aliceRow?.status).toBe(USER_STATUS.Deleted);
    // The essential GDPR assertion: the original PII is gone, replaced by pseudonyms.
    expect(aliceRow?.email).not.toContain("alice@example.com");
    expect(aliceRow?.email).toContain("anonymized.invalid");
    expect([USER_DELETED_DISPLAY_NAME, USER_ANONYMIZED_DISPLAY_NAME]).toContain(
      aliceRow!.display_name,
    );
    expect(aliceRow?.password_hash).toBeNull();
    expect(await fetchFileRefsForUser(TENANT_A, ALICE_ID)).toHaveLength(0);
    expect(await fetchFileRefsForUser(TENANT_B, ALICE_ID)).toHaveLength(0);
    expect(await fetchFileRefsForUser(TENANT_A, BOB_ID)).toHaveLength(1);
    const bobUser = await fetchUser(BOB_ID);
    expect(bobUser?.status).toBe(USER_STATUS.Active);
    expect(bobUser?.email).toBe(`user-${BOB_ID}@example.com`);
  });
});

describe("runForgetCleanup :: soft-deleted account", () => {
  test("a soft-deleted account with a due request is anonymized and reaches Deleted", async () => {
    const userId = uuid(8);
    await seedDueUser(userId, { email: "soft-deleted@example.com", displayName: "Soft Deleted" });
    await deleteRowViaEventStore(
      stack.db,
      { table: userTable, entity: userEntity, entityName: "user" },
      { id: userId },
    );

    const result = await runForget();

    expect(result.errors).toEqual([]);
    expect(result.processedUserIds).toContain(userId);
    const row = await fetchUser(userId);
    expect(row?.status).toBe(USER_STATUS.Deleted);
    expect(row?.email).toContain("anonymized.invalid");
  });
});

describe("run-forget-cleanup :: registered cron (autonomous Art.17)", () => {
  // Drives the registered job through a real JobContext: without the r.job registration
  // deletion would never run after the grace period.
  async function runRegisteredJob(): Promise<string[]> {
    const job = stack.registry.getJob(UserDataRightsJobs.runForgetCleanup);
    expect(job).toBeTruthy();
    const warns: string[] = [];
    const log: JobContext["obs"]["log"] = {
      info() {},
      warn(message: string) {
        warns.push(message);
      },
      error() {},
      debug() {},
      child(): JobContext["obs"]["log"] {
        return this;
      },
    };
    await job?.handler({}, {
      db: createTenantDb({
        db: stack.db,
        tenantId: TENANT_A,
        mode: "tenant",
        grants: {
          unsafeRaw: {
            reason: "executes overdue Art.17 forget requests across every tenant",
            grants: ["unsafeRaw"],
          },
        },
      }),
      registry: stack.registry,
      services: { extensions: {} },
      lifecycle: {},
      obs: { log },
      systemUser: createSystemUser(TENANT_A),
      tz: createTzContext(),
    } as unknown as JobContext);
    return warns;
  }

  test("registered job exists + erases through the real JobContext", async () => {
    const cronUserId = uuid(7);
    await seedDueUser(cronUserId, {
      email: "cron-delete@example.com",
      displayName: "CronDelete",
    });

    await runRegisteredJob();

    const row = await fetchUser(cronUserId);
    expect(row?.status).toBe(USER_STATUS.Deleted);
    expect(row?.email).not.toContain("cron-delete@example.com");
    expect(row?.email).toContain("anonymized.invalid");
  });

  test("the job dispatched through the job runner erases past the irreversible-operation gate", async () => {
    const runnerUserId = uuid(8);
    await seedDueUser(runnerUserId, {
      email: "runner-delete@example.com",
      displayName: "RunnerDelete",
    });
    const kms = new InMemoryKmsAdapter();
    await kms.createKey({ kind: "user", userId: runnerUserId });
    configurePiiSubjectKms(kms);

    try {
      await stack.jobRunner?.dispatch(UserDataRightsJobs.runForgetCleanup, {});
      await waitFor(async () => {
        expect((await fetchUser(runnerUserId))?.status).toBe(USER_STATUS.Deleted);
      });
      await expect(kms.getKey({ kind: "user", userId: runnerUserId })).rejects.toThrow(
        "Subject key erased",
      );
    } finally {
      resetPiiSubjectKmsForTests();
    }
  });

  test("incomplete hooks are written to ctx.obs.log (job-run audit trail)", async () => {
    await seedDueUser(ALICE_ID);

    const warns = await withUserDeleteHook(
      (original) => async (ctx, strategy) => {
        if (ctx.userId === ALICE_ID) {
          return { status: "incomplete", reason: "synthetic partial cleanup for alice" };
        }
        return original(ctx, strategy);
      },
      runRegisteredJob,
    );

    const hit = warns.find((w) => w.includes("incomplete hook") && w.includes(ALICE_ID));
    expect(hit).toBeDefined();
    expect(hit).toContain("entityName=user");
    expect(hit).toContain("rolledBack=false");
    expect(hit).toContain("reason=synthetic partial cleanup for alice");
    expect((await fetchUser(ALICE_ID))?.status).toBe(USER_STATUS.Deleted);
  });
});

describe("runForgetCleanup :: time-window guards", () => {
  test("User with a future grace period is NOT processed", async () => {
    await seedDueUser(FUTURE_USER_ID, {
      gracePeriodEnd: instantFromOffsetMs(7 * 24 * 60 * 60 * 1000), // +7d
    });

    const result = await runForget();

    expect(result.processedUserIds).toEqual([]);
    expect(result.hookCallsAttempted).toBe(0);
    const userRow = await fetchUser(FUTURE_USER_ID);
    expect(userRow?.status).toBe(USER_STATUS.DeletionRequested);
    expect(userRow?.email).toBe(`user-${FUTURE_USER_ID}@example.com`);
  });

  test("Active user (no forget request) is NOT processed", async () => {
    await seedUser(ALICE_ID, { status: USER_STATUS.Active });
    await seedMembership(ALICE_ID, TENANT_A);

    const result = await runForget();

    expect(result.processedUserIds).toEqual([]);
    const aliceRow = await fetchUser(ALICE_ID);
    expect(aliceRow?.status).toBe(USER_STATUS.Active);
    expect(aliceRow?.email).toBe(`user-${ALICE_ID}@example.com`);
  });
});

describe("runForgetCleanup :: idempotenz", () => {
  test("second run after cleanup is a no-op", async () => {
    await seedDueUser(ALICE_ID);
    await seedFileRef(uuid(301), TENANT_A, ALICE_ID, "alice-doc.pdf");

    const firstRun = await runForget();
    expect(firstRun.processedUserIds).toContain(ALICE_ID);

    const secondRun = await runForget();
    expect(secondRun.processedUserIds).toEqual([]);
    expect(secondRun.hookCallsAttempted).toBe(0);
  });
});

describe("runForgetCleanup :: PII audit after cleanup", () => {
  test("after cleanup, NO original PII (email + displayName) remains in DB", async () => {
    const originalEmail = "alice.unique.audit@example.com";
    const originalName = "Alice Audit Mueller";
    await seedDueUser(ALICE_ID, { email: originalEmail, displayName: originalName });
    await seedFileRef(uuid(401), TENANT_A, ALICE_ID, "alice-medical-record.pdf");

    await runForget();

    const userMatches = await rawRows(
      "SELECT id FROM read_users WHERE email = $1 OR display_name = $2",
      [originalEmail, originalName],
    );
    expect(userMatches).toHaveLength(0);
    const fileRows = await rawRows("SELECT id FROM file_refs WHERE tenant_id = $1", [TENANT_A]);
    expect(fileRows).toHaveLength(0);
  });
});

describe("runForgetCleanup :: 0-Memberships orphan-Pfad", () => {
  // The orphan path once flipped status=Deleted without userDeleteHook, keeping all PII.
  test("User without memberships → PII is still anonymized (no empty status flip)", async () => {
    const originalEmail = "orphan.unique@example.com";
    const originalName = "Orphan Original";
    await seedDueUser(ALICE_ID, { email: originalEmail, displayName: originalName }, []);

    const result = await runForget();

    expect(result.processedUserIds).toContain(ALICE_ID);
    expect(result.errors).toEqual([]);
    const aliceRow = await fetchUser(ALICE_ID);
    expect(aliceRow?.status).toBe(USER_STATUS.Deleted);
    expect(aliceRow?.email).not.toBe(originalEmail);
    expect(aliceRow?.email).toContain("anonymized.invalid");
    expect(aliceRow?.display_name).not.toBe(originalName);
    expect(aliceRow?.password_hash).toBeNull();
  });
});

describe("runForgetCleanup :: sendDeletionExecutedEmail callback (Atom 5b)", () => {
  test("happy: callback fires with userEmail before tx + tenantIds + executedAt after success", async () => {
    const originalEmail = "alice.callback@example.com";
    await seedDueUser(ALICE_ID, { email: originalEmail }, [TENANT_A, TENANT_B]);
    const calls: {
      userId: string;
      userEmail: string;
      tenantIds: readonly string[];
      executedAt: string;
    }[] = [];

    const result = await runForget({
      sendDeletionExecutedEmail: async (args) => {
        calls.push(args);
      },
    });

    expect(result.processedUserIds).toContain(ALICE_ID);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.userId).toBe(ALICE_ID);
    // Cached before the transaction: the original email, not the hook's pseudonym.
    expect(calls[0]?.userEmail).toBe(originalEmail);
    expect(calls[0]?.tenantIds).toHaveLength(2);
    expect(calls[0]?.tenantIds).toContain(TENANT_A);
    expect(calls[0]?.tenantIds).toContain(TENANT_B);
    expect(calls[0]?.executedAt).toBeTruthy();
    const aliceRow = await fetchUser(ALICE_ID);
    expect(aliceRow?.email).not.toBe(originalEmail);
    expect(aliceRow?.email).toContain("anonymized.invalid");
  });

  test("no optional callback → success without crash, processedUserIds contains user", async () => {
    await seedDueUser(ALICE_ID);

    const result = await runForget();

    expect(result.processedUserIds).toContain(ALICE_ID);
    expect(result.errors).toEqual([]);
  });

  test("failed sub-tx (synthetic hook throw) → callback not fired", async () => {
    await seedDueUser(ALICE_ID);
    const calls: string[] = [];

    const result = await withUserDeleteHook(
      () => async () => {
        throw new Error("synthetic hook failure");
      },
      () =>
        runForget({
          sendDeletionExecutedEmail: async (args) => {
            calls.push(args.userId);
          },
        }),
    );

    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.processedUserIds).not.toContain(ALICE_ID);
    // A mail about a deletion that did not happen would be a GDPR mismatch.
    expect(calls).toHaveLength(0);
  });

  test("best-effort: callback throw for User A does NOT stop the batch — User B is still processed", async () => {
    // A's sub-tx is already committed, so a retry would never send B's mail if the job failed.
    await seedDueUser(ALICE_ID, { email: "alice.throws@example.com" });
    await seedDueUser(BOB_ID, { email: "bob.success@example.com" });
    const calls: string[] = [];

    const result = await runForget({
      sendDeletionExecutedEmail: async (args) => {
        calls.push(args.userId);
        if (args.userId === ALICE_ID) {
          throw new Error("synthetic email transport failure for alice");
        }
      },
    });

    expect(result.processedUserIds).toContain(ALICE_ID);
    expect(result.processedUserIds).toContain(BOB_ID);
    expect(result.errors).toEqual([]);
    expect(calls.sort()).toEqual([ALICE_ID, BOB_ID].sort());
    expect((await fetchUser(ALICE_ID))?.status).toBe(USER_STATUS.Deleted);
    expect((await fetchUser(BOB_ID))?.status).toBe(USER_STATUS.Deleted);
  });

  test("User without email field (NULL) → callback is NOT fired (skip without crash)", async () => {
    // E.g. an earlier user hook or an external migration emptied the column.
    await seedDueUser(ALICE_ID, { email: "", displayName: "Alice" });
    const calls: string[] = [];

    const result = await runForget({
      sendDeletionExecutedEmail: async (args) => {
        calls.push(args.userId);
      },
    });

    expect(result.processedUserIds).toContain(ALICE_ID);
    expect(calls).toHaveLength(0);
  });
});

describe("runForgetCleanup :: per-User-Sub-Tx-Isolation (advisor-pinned Architektur)", () => {
  // Removing the sub-transaction from run-forget-cleanup.ts must make this test fail.
  test("failing hook for User A → User B is still cleaned, A remains in DeletionRequested", async () => {
    const originalAEmail = "alice.failing.hook@example.com";
    const originalBEmail = "bob.success.hook@example.com";
    await seedDueUser(ALICE_ID, { email: originalAEmail });
    await seedDueUser(BOB_ID, { email: originalBEmail });

    const result = await withUserDeleteHook(
      (original) => async (ctx, strategy) => {
        if (ctx.userId === ALICE_ID) throw new Error("synthetic hook failure for alice");
        return original(ctx, strategy);
      },
      () => runForget(),
    );

    expect(result.processedUserIds).toContain(BOB_ID);
    expect(result.processedUserIds).not.toContain(ALICE_ID);
    expect(result.errors.some((e) => e.userId === ALICE_ID)).toBe(true);
    // Alice rolled back: PII and status remain for a retry.
    const aliceRow = await fetchUser(ALICE_ID);
    expect(aliceRow?.status).toBe(USER_STATUS.DeletionRequested);
    expect(aliceRow?.email).toBe(originalAEmail);
    const bobRow = await fetchUser(BOB_ID);
    expect(bobRow?.status).toBe(USER_STATUS.Deleted);
    expect(bobRow?.email).not.toBe(originalBEmail);
    expect(bobRow?.email).toContain("anonymized.invalid");
    const aliceError = result.errors.find((e) => e.userId === ALICE_ID);
    expect(aliceError?.tenantId).toBe(TENANT_A);
    expect(aliceError?.entityName).toBe("user");
  });

  test("Hook reports {status:'incomplete'} → no rollback, user still Deleted, collected in result.incomplete", async () => {
    await seedDueUser(ALICE_ID);

    const result = await withUserDeleteHook(
      (original) => async (ctx, strategy) => {
        if (ctx.userId === ALICE_ID) {
          return { status: "incomplete", reason: "synthetic partial cleanup for alice" };
        }
        return original(ctx, strategy);
      },
      () => runForget(),
    );

    expect(result.processedUserIds).toContain(ALICE_ID);
    expect(result.errors.some((e) => e.userId === ALICE_ID)).toBe(false);
    expect(result.incomplete.find((i) => i.userId === ALICE_ID)).toMatchObject({
      reason: "synthetic partial cleanup for alice",
      tenantId: TENANT_A,
      entityName: "user",
      rolledBack: false,
    });
    expect((await fetchUser(ALICE_ID))?.status).toBe(USER_STATUS.Deleted);
  });

  test("hook incomplete on one tenant, then throws on a later tenant → the incomplete report survives, flagged rolledBack", async () => {
    await seedDueUser(ALICE_ID, {}, [TENANT_A, TENANT_B]);

    const result = await withUserDeleteHook(
      (original) => async (ctx, strategy) => {
        if (ctx.userId === ALICE_ID && ctx.tenantId === TENANT_A) {
          return { status: "incomplete", reason: "synthetic partial cleanup for alice (tenant A)" };
        }
        if (ctx.userId === ALICE_ID && ctx.tenantId === TENANT_B) {
          throw new Error("synthetic hook failure for alice (tenant B)");
        }
        return original(ctx, strategy);
      },
      () => runForget(),
    );

    // Tenant A's report describes a non-transactional side effect a DB rollback cannot undo,
    // so it must still reach the operator, marked rolledBack.
    expect(result.incomplete.find((i) => i.userId === ALICE_ID)?.rolledBack).toBe(true);
    expect(result.errors.some((e) => e.userId === ALICE_ID)).toBe(true);
    expect(result.processedUserIds).not.toContain(ALICE_ID);
    expect((await fetchUser(ALICE_ID))?.status).toBe(USER_STATUS.DeletionRequested);
  });

  test("hook returns {status:'ok'} → treated as a clean completion, not incomplete", async () => {
    await seedDueUser(ALICE_ID);

    const result = await withUserDeleteHook(
      (original) => async (ctx, strategy) => {
        if (ctx.userId === ALICE_ID) return { status: "ok" };
        return original(ctx, strategy);
      },
      () => runForget(),
    );

    expect(result.processedUserIds).toContain(ALICE_ID);
    expect(result.errors.some((e) => e.userId === ALICE_ID)).toBe(false);
    expect(result.incomplete.some((i) => i.userId === ALICE_ID)).toBe(false);
    expect((await fetchUser(ALICE_ID))?.status).toBe(USER_STATUS.Deleted);
  });
});

// eraseKey never fails in the in-memory adapter, so the rollback test
// overrides it to simulate a KMS outage.
class FailingEraseKms extends InMemoryKmsAdapter {
  override async eraseKey(): Promise<void> {
    throw new Error("kms unavailable");
  }
}

describe("runForgetCleanup :: crypto-shredding (subject key erase)", () => {
  test("successful forget erases the user's subject key", async () => {
    await seedDueUser(ALICE_ID);

    const kms = new InMemoryKmsAdapter();
    await kms.createKey({ kind: "user", userId: ALICE_ID });

    const result = await runForget({ kms });

    expect(result.processedUserIds).toEqual([ALICE_ID]);
    expect(result.errors).toHaveLength(0);
    await expect(kms.getKey({ kind: "user", userId: ALICE_ID })).rejects.toThrow(
      "Subject key erased",
    );
  });

  test("user without a subject key: erase is a no-op, forget still completes", async () => {
    await seedDueUser(ALICE_ID);

    const result = await runForget({ kms: new InMemoryKmsAdapter() });

    expect(result.processedUserIds).toEqual([ALICE_ID]);
    expect(result.errors).toHaveLength(0);
  });

  test("eraseKey failure rolls back the user's sub-tx (stays DeletionRequested, PII intact)", async () => {
    await seedDueUser(ALICE_ID, { email: "alice.erase-fail@example.com" });

    const result = await runForget({ kms: new FailingEraseKms() });

    expect(result.processedUserIds).toHaveLength(0);
    expect(result.errors.length).toBeGreaterThanOrEqual(1);
    expect(result.errors[0]?.message).toContain("kms unavailable");

    // Sub-tx rollback: the anonymize hooks ran but must be undone — a user
    // whose key survives must keep retrying, not sit half-forgotten.
    const alice = await fetchUser(ALICE_ID);
    expect(alice?.status).toBe(USER_STATUS.DeletionRequested);
    expect(alice?.email).toBe("alice.erase-fail@example.com");
  });
});

// The manual operator trigger (agent.risk "high") must erase a real subject key
// through configuredPiiSubjectKms(), not a directly-injected args.kms that bypasses the wrapper.
describe("run-forget-cleanup write handler (manual, risk high) via configuredPiiSubjectKms", () => {
  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  test("erases the subject key through the gated KMS wrapper", async () => {
    await seedDueUser(ALICE_ID);

    const kms = new InMemoryKmsAdapter();
    await kms.createKey({ kind: "user", userId: ALICE_ID });
    configurePiiSubjectKms(kms);

    await stack.http.writeOk(UserDataRightsHandlers.runForgetCleanup, {}, TestUsers.systemAdmin);

    const aliceRow = await fetchUser(ALICE_ID);
    expect(aliceRow?.status).toBe(USER_STATUS.Deleted);
    await expect(kms.getKey({ kind: "user", userId: ALICE_ID })).rejects.toThrow(
      "Subject key erased",
    );
  });
});

// user.updated carries the old values of the changed keys in `previous`. With a subject KMS the
// executor encrypts them under the user's key, so the forget run's eraseKey must
// shred every historical copy of the address, including the one an earlier
// email change left behind.
describe("forget shreds user.updated.previous (email change before deletion)", () => {
  const OLD_EMAIL = "alice.old-address@example.com";
  const NEW_EMAIL = "alice.new-address@example.com";
  const DISPLAY_NAME = "Alice Previous Shred";

  const getKms = setupSubjectKmsForTest();

  beforeEach(async () => {
    await resetTestTables(stack.db, [eventsTable]);
  });

  async function loadUserUpdatedPayloads(userId: string): Promise<Record<string, unknown>[]> {
    const events = await selectMany<{ type: string; payload: Record<string, unknown> }>(
      stack.db,
      eventsTable,
      { aggregateId: userId },
    );
    return events.filter((event) => event.type === "user.updated").map((event) => event.payload);
  }

  test("previous.email of an earlier email change is unreadable after the forget run", async () => {
    const { id: userId } = await seedUserViaExecutor(stack.db, {
      email: OLD_EMAIL,
      displayName: DISPLAY_NAME,
      passwordHash: "hashed",
      emailVerified: true,
    });
    await seedMembership(userId, TENANT_A);

    await stack.http.writeOk(
      UserHandlers.update,
      { id: userId, version: 1, changes: { email: NEW_EMAIL } },
      TestUsers.systemAdmin,
    );

    // Positive control: before the erase the key still opens the history.
    const beforeForget = emailsIn(await loadUserUpdatedPayloads(userId), "previous");
    expect(beforeForget).toHaveLength(1);
    const [earlierEmail] = beforeForget;
    if (earlierEmail === undefined) throw new Error("expected one previous email");
    expect(isPiiCiphertext(earlierEmail)).toBe(true);
    expect(await decryptEmail(getKms(), earlierEmail)).toBe(OLD_EMAIL);

    await updateUserLifecycle(stack.db, userId, {
      status: USER_STATUS.DeletionRequested,
      gracePeriodEnd: instantFromOffsetMs(-60 * 1000),
    });

    await stack.http.writeOk(UserDataRightsHandlers.runForgetCleanup, {}, TestUsers.systemAdmin);

    expect((await fetchUser(userId))?.status).toBe(USER_STATUS.Deleted);

    const events = await selectMany(stack.db, eventsTable, { aggregateId: userId });
    const serialized = JSON.stringify(events, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    expect(serialized).not.toContain(OLD_EMAIL);
    expect(serialized).not.toContain(NEW_EMAIL);
    expect(serialized).not.toContain(DISPLAY_NAME);

    const payloads = await loadUserUpdatedPayloads(userId);
    const emails = [...emailsIn(payloads, "changes"), ...emailsIn(payloads, "previous")];
    // Email change `changes` and `previous` plus the anonymization `previous` (the old email) are ciphertexts.
    expect(emails.filter((email) => isPiiCiphertext(email)).length).toBeGreaterThanOrEqual(3);
    await expectEmailsShredded(emails, getKms(), userId);
  });
});

describe("runForgetCleanup :: user stored before the KMS existed", () => {
  const getKms = setupSubjectKmsForTest();

  beforeEach(async () => {
    await resetTestTables(stack.db, [eventsTable]);
  });

  test("the follow-up writes after eraseKey finish and the update event carries the erased sentinel", async () => {
    await seedDueUser(ALICE_ID, { email: "legacy-alice@example.com", displayName: "Legacy Alice" });
    await getKms().eraseKey({ kind: "user", userId: ALICE_ID });

    const result = await runForget();

    expect(result.errors).toEqual([]);
    expect(result.processedUserIds).toContain(ALICE_ID);
    expect((await fetchUser(ALICE_ID))?.status).toBe(USER_STATUS.Deleted);
    const events = await selectMany<{ type: string; payload: Record<string, unknown> }>(
      stack.db,
      eventsTable,
      { aggregateId: ALICE_ID },
    );
    const payloads = events.filter((e) => e.type === "user.updated").map((e) => e.payload);
    expect(emailsIn(payloads, "previous")).toContain(PII_ERASED_SENTINEL);
    await expectEmailsShredded(
      [...emailsIn(payloads, "changes"), ...emailsIn(payloads, "previous")],
      getKms(),
      ALICE_ID,
    );
  });
});
