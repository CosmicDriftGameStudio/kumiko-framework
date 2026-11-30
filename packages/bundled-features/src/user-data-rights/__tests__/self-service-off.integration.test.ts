// Switching the self-service off (selfService: false) removes the member's own start of an export
// or deletion; admin requests, cancelling and downloading keep working.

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
import { createUserDataRightsFeature } from "../feature.ts";
import type { SendDeletionRequestedEmailFn } from "../handlers/request-deletion.write.ts";
import type { SendExportReadyEmailFn } from "../run-export-jobs.ts";
import { exportDownloadTokenEntity } from "../schema/download-token.ts";
import { exportJobEntity, exportJobsTable } from "../schema/export-job.ts";
import { UserDataRightsHandlers, UserDataRightsQueries } from "../web/constants.ts";

const TENANT_A = testTenantId(1);

const admin = TestUsers.admin;
const alice = createTestUser({ id: testUserId(40), tenantId: TENANT_A, roles: ["Member"] });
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
        selfService: false,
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

describe("createUserDataRightsFeature({ selfService: false })", () => {
  test("registers no privacy-center screen and no self-start handlers, but keeps the rest", () => {
    const feature = createUserDataRightsFeature({ selfService: false });
    expect(Object.keys(feature.screens)).not.toContain("privacy-center");
    const handlerNames = Object.keys(feature.writeHandlers);
    expect(handlerNames).not.toContain("request-export");
    expect(handlerNames).not.toContain("request-deletion");
    expect(handlerNames).not.toContain("request-deletion-by-email");
    expect(handlerNames).not.toContain("confirm-deletion-by-token");
    expect(handlerNames).toEqual(
      expect.arrayContaining([
        "request-export-for-user",
        "request-deletion-for-user",
        "cancel-deletion",
        "cancel-deletion-by-token",
        "restrict-account",
      ]),
    );
    expect(Object.keys(createUserDataRightsFeature().screens)).toContain("privacy-center");
  });

  test("the member's own export and deletion requests are rejected", async () => {
    const exportErr = await stack.http.writeErr(UserDataRightsHandlers.requestExport, {}, alice);
    expect(exportErr.httpStatus).toBeGreaterThanOrEqual(400);
    expect(await selectMany(stack.db, exportJobsTable, {})).toHaveLength(0);

    const deletionErr = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletion,
      {},
      alice,
    );
    expect(deletionErr.httpStatus).toBeGreaterThanOrEqual(400);
    expect(await aliceStatus()).toBe(USER_STATUS.Active);
  });

  test("the anonymous email-verified deletion is rejected too", async () => {
    const byEmailErr = await stack.http.writeErr(
      UserDataRightsHandlers.requestDeletionByEmail,
      { email: ALICE_EMAIL },
      alice,
    );
    expect(byEmailErr.httpStatus).toBeGreaterThanOrEqual(400);
    const confirmErr = await stack.http.writeErr(
      UserDataRightsHandlers.confirmDeletionByToken,
      { token: "irrelevant" },
      alice,
    );
    expect(confirmErr.httpStatus).toBeGreaterThanOrEqual(400);
    expect(await aliceStatus()).toBe(USER_STATUS.Active);
  });

  test("an admin export still reaches the member, who sees the job status", async () => {
    await stack.http.writeOk(
      UserDataRightsHandlers.requestExportForUser,
      { userId: alice.id },
      admin,
    );
    await stack.drainJobs();
    expect(exportMails).toHaveLength(1);
    const status = await stack.http.queryOk<{ hasJob: boolean }>(
      UserDataRightsQueries.exportStatus,
      {},
      alice,
    );
    expect(status.hasJob).toBe(true);
  });

  test("an admin deletion still arms the grace period and the member can cancel it", async () => {
    await stack.http.writeOk(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      admin,
    );
    expect(await aliceStatus()).toBe(USER_STATUS.DeletionRequested);
    expect(deletionMails).toHaveLength(1);

    await stack.http.writeOk(UserDataRightsHandlers.cancelDeletion, {}, alice);
    expect(await aliceStatus()).toBe(USER_STATUS.Active);
  });
});
