import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  selectMany,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { FORGOTTEN_KEYS_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createTenantDb,
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
  resetTestTables,
  runJob,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { type Account, storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers, AuthQueries } from "../../auth-email-password/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigResolver } from "../../config/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import {
  eraseOnlyRecordKey,
  eraseUserKey,
  readableEventsOf,
  snapshotCountOf,
  snapshotFeature,
  storeSnapshot,
} from "../../shared/__tests__/readable-events.ts";
import {
  TenantHandlers,
  TenantQueries,
  tenantInvitationEntity,
  tenantInvitationsTable,
} from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { userTable } from "../../user/index.ts";
import { createUserDataRightsDefaultsFeature } from "../feature.ts";
import { tenantInvitationDeleteHook } from "../index.ts";

const JOB = "user-data-rights-defaults:job:erase-keys-of-forgotten-invitations";
const INVITATION_ENTITY = "tenant-invitation";
const ADA = "ada@example.test";
const GRACE = "grace@example.test";
const pseudonymOf = (id: string) => `forgotten-${id}@anonymized.invalid`;

const transport = createInMemoryTransport();
const invitationExecutor = createEventStoreExecutor(
  tenantInvitationsTable,
  tenantInvitationEntity,
  { entityName: INVITATION_ENTITY },
);

let activeTenantIds: SessionUser["tenantId"][] = [];
const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    ...userDataRightsFeatures(),
    createFilesFeature(),
    ...authMailRendererFeatures(),
    createDeliveryFeature(),
    createChannelEmailFeature({ transport, resolveEmail: async () => "unused@example.test" }),
    createAuthEmailPasswordFeature({
      invite: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/invite/accept" },
    }),
    createUserDataRightsDefaultsFeature(),
    snapshotFeature,
  ],
  extraContext: (deps) => ({
    ...createDeliveryTestContext(deps, { addressCipher: createTestEnvelopeCipher() }),
    configResolver: createConfigResolver(),
  }),
  systemHooks: ["sse", "search", "forgotten-keys"],
  jobs: {
    scheduleCronJobs: false,
    consumerLane: "worker",
    getActiveTenantIds: async () => activeTenantIds,
  },
  authConfig: {
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
    invite: {
      acceptHandler: AuthHandlers.inviteAccept,
      acceptWithLoginHandler: AuthHandlers.inviteAcceptWithLogin,
      signupCompleteHandler: AuthHandlers.inviteSignupComplete,
      infoHandler: AuthQueries.inviteInfo,
    },
  },
}));
const keys = subjectKeysForEachTest();
const destroyForgottenKeys = () => drainEventConsumers(stack, [FORGOTTEN_KEYS_CONSUMER_NAME]);
let admin: Account;

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  await seedAuthMailTemplates(stack);
});
afterAll(() => resetBlindIndexKeyForTests());
beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    tenantInvitationsTable,
    eventsTable,
  ]);
  transport.sent.length = 0;
  admin = await storedAccount(stack, {
    roles: ["TenantAdmin"],
    tenants: [await storedTenant(stack)],
  });
  activeTenantIds = [admin.tenantId];
});

async function invite(email: string, by: SessionUser = admin): Promise<string> {
  const { invitationId } = await stack.http.writeOk<{ invitationId: string }>(
    AuthHandlers.inviteCreate,
    { email, role: "User" },
    by,
  );
  await stack.drainJobs();
  return invitationId;
}

const tenantDb = (tenantId = admin.tenantId) =>
  createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test erases invitations of its tenant",
  });

const forgetRequestOf = (userId: string, email: string): UserDataHookCtx => ({
  db: tenantDb(),
  registry: stack.registry,
  tenantId: admin.tenantId,
  userId,
  userEmailBeforeDelete: email,
});

const forgetInvitee = (email: string, strategy: "delete" | "anonymize") =>
  tenantInvitationDeleteHook(forgetRequestOf(crypto.randomUUID(), email), strategy);

const readable = (id: string) => readableEventsOf(stack.db, id);
const storedInvitations = (id: string) => selectMany(stack.db, tenantInvitationsTable, { id });
const emailKey = (id: string) => keys.keyState({ kind: "user", userId: id });

/** The address each pending invitation shows, in the invitation list and in the team list. */
async function shownEmails() {
  const invitations = await stack.http.queryOk<{ id: string; email: string }[]>(
    TenantQueries.invitations,
    {},
    admin,
  );
  const team = await stack.http.queryOk<{ rows: { id: string; email: string; status: string }[] }>(
    TenantQueries.teamList,
    {},
    admin,
  );
  const addressesOf = (rows: readonly { id: string; email: string }[]) =>
    Object.fromEntries(rows.map((row) => [row.id, row.email]));
  return {
    invitations: addressesOf(invitations),
    team: addressesOf(team.rows.filter((row) => row.status === "pending")),
  };
}

const shownInBoth = (emails: Record<string, string>) => ({ invitations: emails, team: emails });

describe("the invitation of a forgotten person", () => {
  test.each(["delete", "anonymize"] as const)(
    "is unreadable in its events after %s, other invitations stay readable",
    async (strategy) => {
      const ada = await invite(ADA);
      const grace = await invite(GRACE);
      expect(await readable(ada)).toContain(ADA);

      await forgetInvitee(ADA, strategy);
      if (strategy === "delete") await destroyForgottenKeys();

      expect(await readable(ada)).not.toMatch(/ada@/i);
      expect(await storedInvitations(ada)).toHaveLength(strategy === "delete" ? 0 : 1);
      expect(await readable(grace)).toContain(GRACE);
      expect(await emailKey(grace)).toBe("usable");
    },
  );

  test("leaves no snapshot behind, other invitations keep theirs", async () => {
    const ada = await invite(ADA);
    const grace = await invite(GRACE);
    await storeSnapshot(stack, admin, INVITATION_ENTITY, ada);
    await storeSnapshot(stack, admin, INVITATION_ENTITY, grace);

    await forgetInvitee(ADA, "anonymize");

    expect(await snapshotCountOf(stack.db, ada)).toBe(0);
    expect(await snapshotCountOf(stack.db, grace)).toBe(1);
  });

  test("keeps its pseudonym in both admin lists and can still be withdrawn", async () => {
    const ada = await invite(ADA);
    const grace = await invite(GRACE);

    await forgetInvitee(ADA, "anonymize");

    expect(await shownEmails()).toEqual(shownInBoth({ [ada]: pseudonymOf(ada), [grace]: GRACE }));
    await stack.http.writeOk(TenantHandlers.cancelInvitation, { invitationId: ada }, admin);
    expect(await shownEmails()).toEqual(shownInBoth({ [grace]: GRACE }));
  });

  test("shows its pseudonym on the invitation page as well", async () => {
    const ada = await invite(ADA);
    const token = transport.sent[0]?.text?.match(/[?&]token=([^&"'<\s\]]+)/)?.[1];
    if (!token) throw new Error("no invitation link was mailed");

    await forgetInvitee(ADA, "anonymize");

    const page = await stack.http.raw("POST", "/api/auth/invite-info", {
      token: decodeURIComponent(token),
    });
    expect(await page.json()).toMatchObject({ email: pseudonymOf(ada) });
  });

  test("is not reused when the same address is invited again", async () => {
    const forgotten = await invite(ADA);
    await forgetInvitee(ADA, "anonymize");

    const again = await invite(ADA);

    expect(again).not.toBe(forgotten);
    expect(await shownEmails()).toEqual(
      shownInBoth({ [forgotten]: pseudonymOf(forgotten), [again]: ADA }),
    );
    await runJob(stack, JOB, { tenantId: admin.tenantId });
    expect(await readable(again)).toContain(ADA);
  });
});

test("forgetting the inviter leaves the address of the invited person readable", async () => {
  const colleague = await storedAccount(stack, {
    roles: ["TenantAdmin"],
    tenants: [admin.tenantId],
  });
  const grace = await invite(GRACE, colleague);

  await tenantInvitationDeleteHook(forgetRequestOf(colleague.id, colleague.email), "delete");
  await runJob(stack, JOB, { tenantId: admin.tenantId });

  expect(await readable(grace)).toContain(GRACE);
  expect(await emailKey(grace)).toBe("usable");
  expect(await shownEmails()).toEqual(shownInBoth({ [grace]: GRACE }));
});

describe("a second run after the first was rolled back with the key already gone", () => {
  test.each(["delete", "anonymize"] as const)("completes %s", async (strategy) => {
    const ada = await invite(ADA);
    await eraseUserKey(ada);

    await forgetInvitee(ADA, strategy);

    expect(await shownEmails()).toEqual(
      shownInBoth(strategy === "delete" ? {} : { [ada]: pseudonymOf(ada) }),
    );
    const stillFoundByAddress = { tenantId: admin.tenantId, email: ADA };
    expect(await selectMany(stack.db, tenantInvitationsTable, stillFoundByAddress)).toEqual([]);
  });

  test("completes for two people of the same tenant", async () => {
    const ada = await invite(ADA);
    const grace = await invite(GRACE);
    await eraseUserKey(ada);
    await eraseUserKey(grace);

    await forgetInvitee(ADA, "anonymize");
    await forgetInvitee(GRACE, "anonymize");

    const lookup = { tenantId: admin.tenantId, email: { in: [ADA, GRACE] } };
    expect(await selectMany(stack.db, tenantInvitationsTable, lookup)).toEqual([]);
    expect(await readable(ada)).not.toMatch(/ada@/i);
    expect(await readable(grace)).not.toMatch(/grace@/i);
  });
});

describe("the one-off job for invitations pseudonymized earlier", () => {
  async function pseudonymizeTheOldWay(id: string, tenantId = admin.tenantId): Promise<void> {
    const pseudonymized = await invitationExecutor.update(
      { id, changes: { email: pseudonymOf(id) } },
      createSystemUser(tenantId),
      tenantDb(tenantId),
      { skipOptimisticLock: true, writePurpose: WritePurposes.erasure },
    );
    expect(pseudonymized.isSuccess).toBe(true);
  }

  test("destroys their keys, only those, and changes nothing when it runs again", async () => {
    const pseudonymized = await invite(ADA);
    const grace = await invite(GRACE);
    await invite(GRACE);
    await pseudonymizeTheOldWay(pseudonymized);
    expect(await readable(pseudonymized)).toContain(ADA);

    const expectOnlyAdaUnreadable = async () => {
      expect(await readable(pseudonymized)).not.toContain(ADA);
      expect(await readable(grace)).toContain(GRACE);
      expect(await emailKey(grace)).toBe("usable");
      expect(await shownEmails()).toEqual(
        shownInBoth({ [pseudonymized]: pseudonymOf(pseudonymized), [grace]: GRACE }),
      );
    };
    await runJob(stack, JOB, { tenantId: admin.tenantId });
    await expectOnlyAdaUnreadable();
    await runJob(stack, JOB, { tenantId: admin.tenantId });
    await expectOnlyAdaUnreadable();
  });

  test("reaches every active tenant and the system tenant when it starts by itself", async () => {
    const operator = { ...admin, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] };
    const ofTenant = await invite(ADA);
    const ofOperator = await invite(ADA, operator);
    await pseudonymizeTheOldWay(ofTenant);
    await pseudonymizeTheOldWay(ofOperator, SYSTEM_TENANT_ID);

    await runJob(stack, JOB);

    expect(await emailKey(ofTenant)).toBe("erased");
    expect(await emailKey(ofOperator)).toBe("erased");
  });

  test("keeps the key of an invitation that was never forgotten", async () => {
    const ada = await invite(ADA);
    await eraseOnlyRecordKey(INVITATION_ENTITY, ada);

    await runJob(stack, JOB, { tenantId: admin.tenantId });

    expect(await readable(ada)).toContain(ADA);
  });
});
