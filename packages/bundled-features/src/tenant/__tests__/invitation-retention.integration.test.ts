// The invitation entity keeps rows for 1y after creation; this proves the sweep leaves a
// fresh row alone, hard-deletes an old one and erases the key of its encrypted email.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  KeyErasedError,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { resetPiiSubjectKmsForTests, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import {
  createDataRetentionFeature,
  tenantRetentionOverrideEntity,
} from "../../data-retention/feature.ts";
import { runRetentionCleanup } from "../../data-retention/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createSessionsFeature, userSessionEntity } from "../../sessions/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../invitation-table.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { tenantEntity, tenantTable } from "../schema/tenant.ts";
import { seedTenant } from "../seeding.ts";

const emailTransport = createInMemoryTransport();
let stack: TestStack;
let kms: InMemoryKmsAdapter;
let tenantId: TenantId;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature({ inviteScreen: true }),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthEmailPasswordFeature({
        invite: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/invite/accept" },
      }),
      createDataRetentionFeature(),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      invite: {
        acceptHandler: AuthHandlers.inviteAccept,
        acceptWithLoginHandler: AuthHandlers.inviteAcceptWithLogin,
        signupCompleteHandler: AuthHandlers.inviteSignupComplete,
      },
    },
  });
  for (const entity of [
    userEntity,
    tenantEntity,
    tenantInvitationEntity,
    userSessionEntity,
    tenantRetentionOverrideEntity,
  ]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [tenantInvitationsTable, tenantTable, eventsTable]);
  await stack.redis.flushNamespace();
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
  tenantId = crypto.randomUUID() as TenantId;
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId.slice(0, 8)}`, name: "Tenant" });
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

const admin = (): SessionUser => ({ id: crypto.randomUUID(), tenantId, roles: ["TenantAdmin"] });

function sweepAfterMonths(months: number) {
  return runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId,
    preloadedTenantPreset: null,
    now: Temporal.Now.instant().add({ hours: months * 30 * 24 }),
  });
}

describe("tenant invitation retention", () => {
  test("keeps an invitation at 11 months, deletes it at 13 months and erases the email key", async () => {
    await stack.http.writeOk(
      AuthHandlers.inviteCreate,
      { email: "new@example.com", role: "User" },
      admin(),
    );
    const [row] = await selectMany(stack.db, tenantInvitationsTable, {});
    const id = String(row?.["id"]);
    const subject = { kind: "user", userId: id } as const;
    await expect(kms.getKey(subject)).resolves.toBeInstanceOf(Buffer);

    await sweepAfterMonths(11);
    expect(await selectMany(stack.db, tenantInvitationsTable, {})).toHaveLength(1);
    await expect(kms.getKey(subject)).resolves.toBeInstanceOf(Buffer);

    const result = await sweepAfterMonths(13);
    expect(result.hardDeleted).toBe(1);
    expect(await selectMany(stack.db, tenantInvitationsTable, {})).toHaveLength(0);
    await expect(kms.getKey(subject)).rejects.toThrow(KeyErasedError);
  });
});
