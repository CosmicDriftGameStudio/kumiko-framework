// Admin-triggered GDPR requests (Art. 15/20 export and Art. 17 deletion) for a member of the
// admin's tenant, for apps that switch the privacy self-service off. The subject receives the
// mail and may cancel; the admin is only the actor in the audit trail.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createTestUser,
  TestUsers,
  testTenantId,
  testUserId,
} from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import {
  configValuesTable,
  createConfigFeature,
  createConfigResolver,
} from "../../config/index.ts";
import { createDataRetentionFeature } from "../../data-retention/index.ts";
import { createFileFoundationFeature } from "../../file-foundation/index.ts";
import { createFileProviderInMemoryFeature } from "../../file-provider-inmemory/index.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createUserFeature, USER_STATUS, userEntity, userTable } from "../../user/index.ts";
import { DELETION_REQUESTED_FOR_USER_EVENT_QN } from "../events.ts";
import { createUserDataRightsFeature } from "../feature.ts";
import type { SendDeletionRequestedEmailFn } from "../handlers/request-deletion.write.ts";
import type { SendExportReadyEmailFn } from "../run-export-jobs.ts";
import { exportDownloadTokenEntity } from "../schema/download-token.ts";
import { EXPORT_JOB_STATUS, exportJobEntity, exportJobsTable } from "../schema/export-job.ts";
import { UserDataRightsHandlers } from "../web/constants.ts";

const TENANT_A = testTenantId(1);
const TENANT_B = testTenantId(2);
const TENANT_C = testTenantId(3);

const admin = TestUsers.admin;
const systemAdmin = TestUsers.systemAdmin;
const otherTenantAdmin = createTestUser({
  id: testUserId(30),
  tenantId: TENANT_C,
  roles: ["Admin"],
});
const alice = createTestUser({ id: testUserId(40), tenantId: TENANT_A, roles: ["Member"] });
const OWNER_ID = testUserId(41);
const ALICE_EMAIL = "alice.admin-request@example.test";

const exportMails: Parameters<SendExportReadyEmailFn>[0][] = [];
const deletionMails: Parameters<SendDeletionRequestedEmailFn>[0][] = [];

const configResolver = createConfigResolver({
  appOverrides: new Map([["file-foundation:config:provider", "inmemory"]]),
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createDataRetentionFeature(),
      createComplianceProfilesFeature(),
      createFileFoundationFeature(),
      createFileProviderInMemoryFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createUserDataRightsFeature({
        appExportDownloadUrl: "https://app.example.test/export",
        sendExportReadyEmail: async (args) => {
          exportMails.push(args);
        },
        sendDeletionRequestedEmail: async (args) => {
          deletionMails.push(args);
        },
      }),
    ],
    extraContext: (deps) => ({
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
    }),
    jobs: { consumerLane: "worker" },
  });
  await unsafePushTables(stack.db, { configValuesTable });
  await unsafeCreateEntityTable(stack.db, exportJobEntity);
  await unsafeCreateEntityTable(stack.db, exportDownloadTokenEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantMembershipEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  exportMails.length = 0;
  deletionMails.length = 0;
  await resetTestTables(stack.db, [
    exportJobsTable,
    userTable,
    tenantMembershipsTable,
    eventsTable,
  ]);
  await seedRowViaEventStore(stack.db, userTable, {
    id: alice.id,
    email: ALICE_EMAIL,
    passwordHash: "hashed",
    displayName: "Alice",
    locale: "de",
    emailVerified: true,
    roles: '["Member"]',
    status: USER_STATUS.Active,
  });
  await seedMembership(alice.id, TENANT_A);
});

async function seedMembership(userId: string, tenantId: string): Promise<void> {
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
    tenantId,
    userId,
    roles: '["Member"]',
  });
}

async function aliceStatus(): Promise<string | undefined> {
  const [row] = await selectMany<{ status: string }>(stack.db, userTable, { id: alice.id });
  return row?.status;
}

function reasonOf(err: { details?: unknown }): string | undefined {
  return (err.details as { reason?: string } | undefined)?.reason;
}

type ExportResponse = { jobId: string; status: string; isExisting: boolean };
type DeletionResponse = { userId: string; status: string; gracePeriodEnd: string };

describe("request-export-for-user", () => {
  test("admin export queues the job for the member, mails the member, and names the admin as actor", async () => {
    const result = await stack.http.writeOk<ExportResponse>(
      UserDataRightsHandlers.requestExportForUser,
      { userId: alice.id },
      admin,
    );
    expect(Object.keys(result).sort()).toEqual(["isExisting", "jobId", "status"]);
    expect(result.isExisting).toBe(false);

    const jobs = await selectMany<{ userId: string; requestedFromTenantId: string }>(
      stack.db,
      exportJobsTable,
      {},
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.userId).toBe(alice.id);
    expect(jobs[0]?.requestedFromTenantId).toBe(TENANT_A);

    const created = (await selectMany(stack.db, eventsTable, {})).filter(
      (e) => e["type"] === "export-job.created",
    );
    expect(created).toHaveLength(1);
    expect(created[0]?.["createdBy"]).toBe(admin.id);
    expect(JSON.stringify(created[0]?.["payload"])).not.toContain("token");

    await stack.drainJobs();

    const [done] = await selectMany<{ status: string }>(stack.db, exportJobsTable, {
      id: result.jobId,
    });
    expect(done?.status).toBe(EXPORT_JOB_STATUS.Done);
    expect(exportMails).toHaveLength(1);
    expect(exportMails[0]?.userId).toBe(alice.id);
    expect(exportMails[0]?.userEmail).toBe(ALICE_EMAIL);
    expect(exportMails[0]?.downloadUrl).toContain("https://app.example.test/export");
  });

  test("a member without admin role is refused", async () => {
    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestExportForUser,
      { userId: alice.id },
      alice,
    );
    expect(err.httpStatus).toBe(403);
    expect(await selectMany(stack.db, exportJobsTable, {})).toHaveLength(0);
  });

  test("an admin of another tenant is refused and no job is created", async () => {
    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestExportForUser,
      { userId: alice.id },
      otherTenantAdmin,
    );
    expect(err.httpStatus).toBe(403);
    expect(reasonOf(err)).toBe("target_user_not_in_admin_tenant");
    expect(await selectMany(stack.db, exportJobsTable, {})).toHaveLength(0);
  });
});

describe("request-deletion-for-user", () => {
  test("admin deletion arms the grace period, mails the member, member can cancel, event names the admin", async () => {
    const result = await stack.http.writeOk<DeletionResponse>(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      admin,
    );
    expect(result.userId).toBe(alice.id);
    expect(result.status).toBe(USER_STATUS.DeletionRequested);
    expect(await aliceStatus()).toBe(USER_STATUS.DeletionRequested);

    expect(deletionMails).toHaveLength(1);
    expect(deletionMails[0]?.userId).toBe(alice.id);
    expect(deletionMails[0]?.userEmail).toBe(ALICE_EMAIL);
    expect(deletionMails[0]?.gracePeriodEnd).toBe(result.gracePeriodEnd);

    const audit = (await selectMany(stack.db, eventsTable, {})).filter(
      (e) => e["type"] === DELETION_REQUESTED_FOR_USER_EVENT_QN,
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.["createdBy"]).toBe(admin.id);
    expect(audit[0]?.["payload"]).toEqual({
      userId: alice.id,
      requestedBy: admin.id,
      tenantId: TENANT_A,
      gracePeriodEnd: result.gracePeriodEnd,
    });
    expect(JSON.stringify(audit[0]?.["payload"])).not.toContain(ALICE_EMAIL);

    await stack.http.writeOk(UserDataRightsHandlers.cancelDeletion, {}, alice);
    expect(await aliceStatus()).toBe(USER_STATUS.Active);
  });

  test("a member without admin role is refused", async () => {
    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      alice,
    );
    expect(err.httpStatus).toBe(403);
    expect(await aliceStatus()).toBe(USER_STATUS.Active);
  });

  test("an admin of another tenant is refused", async () => {
    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      otherTenantAdmin,
    );
    expect(err.httpStatus).toBe(403);
    expect(await aliceStatus()).toBe(USER_STATUS.Active);
    expect(deletionMails).toHaveLength(0);
  });

  test("a member of a second tenant is refused with member_of_other_tenants", async () => {
    await seedMembership(alice.id, TENANT_B);

    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      admin,
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err)).toBe("member_of_other_tenants");
    expect(await aliceStatus()).toBe(USER_STATUS.Active);
    expect(deletionMails).toHaveLength(0);
  });

  test("a target who outranks the admin gets the reach error, not member_of_other_tenants", async () => {
    await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
      tenantId: TENANT_A,
      userId: OWNER_ID,
      roles: '["TenantAdmin"]',
    });
    await seedMembership(OWNER_ID, TENANT_B);

    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: OWNER_ID },
      admin,
    );
    expect(err.httpStatus).toBe(403);
    expect(reasonOf(err)).toBe("target_user_outranks_actor");
  });

  test("a restricted member is refused with restricted_member and gets no mail", async () => {
    await stack.http.writeOk(UserDataRightsHandlers.restrictAccount, { userId: alice.id }, admin);

    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      admin,
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err)).toBe("restricted_member");
    expect(await aliceStatus()).toBe(USER_STATUS.Restricted);
    expect(deletionMails).toHaveLength(0);
    const audit = (await selectMany(stack.db, eventsTable, {})).filter(
      (e) => e["type"] === DELETION_REQUESTED_FOR_USER_EVENT_QN,
    );
    expect(audit).toHaveLength(0);
  });

  test("lifting the restriction over HTTP lets the admin start the deletion", async () => {
    await stack.http.writeOk(UserDataRightsHandlers.restrictAccount, { userId: alice.id }, admin);
    await stack.http.writeOk(UserDataRightsHandlers.liftRestriction, { userId: alice.id }, admin);
    expect(await aliceStatus()).toBe(USER_STATUS.Active);

    const result = await stack.http.writeOk<DeletionResponse>(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      admin,
    );
    expect(result.status).toBe(USER_STATUS.DeletionRequested);
    expect(deletionMails).toHaveLength(1);
  });

  test("lifting a restriction on an unrestricted member is refused with not_restricted", async () => {
    const err = await stack.http.writeErr(
      UserDataRightsHandlers.liftRestriction,
      { userId: alice.id },
      admin,
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err)).toBe("not_restricted");
  });

  test("the member-of-other-tenants answer is not leaked to an admin outside the member's tenants", async () => {
    await seedMembership(alice.id, TENANT_B);

    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      otherTenantAdmin,
    );
    expect(err.httpStatus).toBe(403);
    expect(reasonOf(err)).toBe("target_user_not_in_admin_tenant");
  });

  test("a SystemAdmin is refused for a member of several tenants too", async () => {
    await seedMembership(alice.id, TENANT_B);

    const err = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      systemAdmin,
    );
    expect(reasonOf(err)).toBe("member_of_other_tenants");
    expect(await aliceStatus()).toBe(USER_STATUS.Active);
  });
});
