// With delivery + channel-email mounted, the deletion-executed default mail goes through
// the email channel like every other GDPR mail. A tenant that never picked a mail
// provider of its own still gets the confirmation over the app transport, and the
// send leaves no delivery-attempt row behind (the user is already erased).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createFilesFeature, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTzContext, getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { resetTestTables, seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "../../config/index.ts";
import {
  createDataRetentionFeature,
  tenantRetentionOverrideEntity,
} from "../../data-retention/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { deliveryAttemptsTable, notificationPreferencesTable } from "../../delivery/tables.ts";
import { createMailFoundationFeature, tenantMailTransport } from "../../mail-foundation/index.ts";
import {
  clearInbox,
  createMailTransportInMemoryFeature,
  getInbox,
} from "../../mail-transport-inmemory/index.ts";
import { createSessionsFeature, userSessionEntity } from "../../sessions/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createUserFeature, USER_STATUS, userEntity, userTable } from "../../user/index.ts";
import { createUserDataRightsDefaultsFeature } from "../../user-data-rights-defaults/index.ts";
import { createUserDataRightsFeature } from "../feature.ts";
import { makeDefaultDeletionExecutedEmail } from "../lib/default-mailers.ts";
import { UserDataRightsJobs } from "../web/constants.ts";
import { setupSubjectKmsForTest } from "./forget-shredding-test-helpers.ts";

const TENANT_WITHOUT_PROVIDER = "00000000-0000-4000-8000-0000000007a1";
const USER_ID = "00000000-0000-4000-8000-0000000007b1";
const ORIGINAL_EMAIL = "channel-delete@example.test";
const FORGET_JOB = UserDataRightsJobs.runForgetCleanup;

const appTransport = createInMemoryTransport();
// No provider override and no tenant row: the tenant has no mail provider of its own.
const configResolver = createConfigResolver();

let stack: TestStack;
setupSubjectKmsForTest();

type Instant = InstanceType<ReturnType<typeof getTemporal>["Instant"]>;
const past = (): Instant => getTemporal().Instant.fromEpochMilliseconds(Date.now() - 60_000);

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createFilesFeature(),
      createDataRetentionFeature(),
      createComplianceProfilesFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createMailFoundationFeature(),
      createMailTransportInMemoryFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: appTransport,
        tenantTransport: tenantMailTransport,
        resolveEmail: async () => null,
      }),
      createUserDataRightsFeature({ mailDefaults: { appName: "Acme" } }),
      localeDe(),
      createUserDataRightsDefaultsFeature(),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
    }),
  });

  await unsafePushTables(stack.db, {
    configValuesTable,
    notificationPreferencesTable,
    deliveryAttemptsTable,
  });
  await seedAuthMailTemplates(stack);
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, tenantRetentionOverrideEntity);
  await unsafeCreateEntityTable(stack.db, tenantMembershipEntity);
  await unsafePushTables(stack.db, { fileRefsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    "read_tenant_memberships",
    fileRefsTable,
    eventsTable,
    deliveryAttemptsTable,
  ]);
  appTransport.sent.length = 0;
  clearInbox(TENANT_WITHOUT_PROVIDER);
});

describe("deletion-executed default mail through the email channel", () => {
  test("a tenant without its own mail provider gets the mail over the app transport, with no attempt row", async () => {
    await seedRowViaEventStore(stack.db, userTable, {
      id: USER_ID,
      email: ORIGINAL_EMAIL,
      passwordHash: "hashed",
      displayName: "Channel Delete",
      locale: "de",
      emailVerified: true,
      roles: '["Member"]',
      status: USER_STATUS.DeletionRequested,
      gracePeriodEnd: past(),
    });
    await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
      tenantId: TENANT_WITHOUT_PROVIDER,
      userId: USER_ID,
      roles: '["Member"]',
    });

    const job = stack.registry.getJob(FORGET_JOB);
    expect(job).toBeDefined();
    const jobCtx = {
      db: createTenantDb({
        db: stack.db,
        tenantId: TENANT_WITHOUT_PROVIDER,
        mode: "tenant",
        grants: {
          unsafeRaw: {
            reason: "executes overdue Art.17 forget requests across every tenant",
            grants: ["unsafeRaw"],
          },
        },
      }),
      registry: stack.registry,
      services: { configResolver, extensions: {} },
      lifecycle: {},
      systemUser: createSystemUser(TENANT_WITHOUT_PROVIDER),
      tz: createTzContext(),
      obs: {
        log: {
          info() {},
          warn() {},
          error() {},
          debug() {},
          child() {
            return this;
          },
        },
      },
    };
    await job?.handler({}, jobCtx as never); // @cast-boundary hand-built job context, as in mail-default-bridge

    expect(appTransport.sent.map((message) => message.to)).toEqual([ORIGINAL_EMAIL]);
    expect(appTransport.sent[0]?.subject).toContain("Dein Konto wurde gelöscht");
    expect(getInbox(TENANT_WITHOUT_PROVIDER)).toHaveLength(0);
    expect(await selectMany(stack.db, deliveryAttemptsTable, {})).toHaveLength(0);
  });
});

describe("deletion-executed default mail: skipped and failed channel results", () => {
  function mailerOverRealChannel(isEmailStopped?: () => Promise<boolean>) {
    return makeDefaultDeletionExecutedEmail(
      {
        registry: stack.registry,
        db: stack.db,
        resolveTransport: async () => {
          throw new Error("transport fallback must not be used while the email channel is mounted");
        },
        configFor: () => undefined,
        ...(isEmailStopped && { isEmailStopped }),
      },
      { appName: "Acme" },
    );
  }

  const executedArgs = {
    userId: USER_ID,
    userLocale: "de",
    tenantIds: [TENANT_WITHOUT_PROVIDER as TenantId],
    executedAt: "2026-07-30T09:05:00Z",
  };

  test("a reserved .invalid address counts as done: no throw, no mail sent", async () => {
    await expect(
      mailerOverRealChannel()({ ...executedArgs, userEmail: "guest-1@guests.invalid" }),
    ).resolves.toBeUndefined();

    expect(appTransport.sent).toHaveLength(0);
  });

  test("an emergency stop of email sends nothing and does not fail the deletion", async () => {
    await expect(
      mailerOverRealChannel(async () => true)({ ...executedArgs, userEmail: ORIGINAL_EMAIL }),
    ).resolves.toBeUndefined();

    expect(appTransport.sent).toHaveLength(0);
  });

  test("a failing transport still makes the mailer throw", async () => {
    appTransport.failNext = { message: "smtp down" };

    await expect(
      mailerOverRealChannel()({ ...executedArgs, userEmail: ORIGINAL_EMAIL }),
    ).rejects.toThrow("smtp down");
  });
});
