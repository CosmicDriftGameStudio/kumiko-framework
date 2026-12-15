// invite-create is limited per tenant (INVITE_CREATE_TENANT_RATE_LIMIT) and per invited address
// within a tenant (INVITE_CREATE_RECIPIENT_RATE_LIMIT); system-invite-create stays unlimited.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import {
  INVITE_CREATE_RECIPIENT_RATE_LIMIT,
  INVITE_CREATE_TENANT_RATE_LIMIT,
} from "../handlers/invite-create.write.ts";
import { seedUser } from "../seeding.ts";
import { AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const APP_ACCEPT_URL = "https://app.example.com/invite/accept";
const CAROL_EMAIL = "carol@example.com";
const CAROL_PLUS_EMAIL = "carol+team@example.com";
const DAVE_EMAIL = "dave@example.com";
const RECIPIENT_LIMIT = INVITE_CREATE_RECIPIENT_RATE_LIMIT.limit;
const TENANT_LIMIT = INVITE_CREATE_TENANT_RATE_LIMIT.limit;

const emailTransport = createInMemoryTransport();

let stack: TestStack;
let tenantAId: TenantId;
let tenantBId: TenantId;
let adminA: SessionUser;
let adminB: SessionUser;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthEmailPasswordFeature({
        invite: { tokenTtlMinutes: 60, appUrl: APP_ACCEPT_URL },
      }),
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

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantInvitationEntity);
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

async function seedAdminOf(tenantId: TenantId, email: string): Promise<SessionUser> {
  const { id } = await seedUser(stack.db, {
    email,
    displayName: email,
    passwordHash: await hashPassword("admin-pw-1234"),
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Admin"] });
  return { id, tenantId, roles: ["Admin"] };
}

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    tenantInvitationsTable,
    tenantTable,
    eventsTable,
  ]);
  emailTransport.sent.length = 0;
  await stack.redis.flushNamespace();

  tenantAId = crypto.randomUUID() as TenantId;
  tenantBId = crypto.randomUUID() as TenantId;
  await seedTenant(stack.db, {
    id: tenantAId,
    key: `tenant-a-${tenantAId.slice(0, 8)}`,
    name: "Tenant A",
  });
  await seedTenant(stack.db, {
    id: tenantBId,
    key: `tenant-b-${tenantBId.slice(0, 8)}`,
    name: "Tenant B",
  });
  adminA = await seedAdminOf(tenantAId, "admin-a@example.com");
  adminB = await seedAdminOf(tenantBId, "admin-b@example.com");
});

async function invite(email: string, user: SessionUser): Promise<void> {
  await stack.http.writeOk(AuthHandlers.inviteCreate, { email, role: "User" }, user);
}

async function expectRateLimited(email: string, user: SessionUser): Promise<void> {
  const err = await stack.http.writeErr(AuthHandlers.inviteCreate, { email, role: "User" }, user);
  expect(err.code).toBe("rate_limited");
  expect(err.httpStatus).toBe(429);
}

function mailsTo(email: string): number {
  return emailTransport.sent.filter((mail) => mail.to === email).length;
}

describe("invite-create per-address limit", () => {
  test("the same address is invited up to the limit, then a plus variant is rejected without a mail", async () => {
    for (let i = 0; i < RECIPIENT_LIMIT; i += 1) await invite(CAROL_EMAIL, adminA);
    expect(emailTransport.sent).toHaveLength(RECIPIENT_LIMIT);

    await expectRateLimited(CAROL_PLUS_EMAIL, adminA);
    expect(emailTransport.sent).toHaveLength(RECIPIENT_LIMIT);
    expect(
      await selectMany(stack.db, tenantInvitationsTable, { email: CAROL_PLUS_EMAIL }),
    ).toHaveLength(0);
  });

  test("another address in the same tenant still goes through after a blocked one", async () => {
    for (let i = 0; i < RECIPIENT_LIMIT; i += 1) await invite(CAROL_EMAIL, adminA);
    await expectRateLimited(CAROL_PLUS_EMAIL, adminA);

    await invite(DAVE_EMAIL, adminA);
    expect(mailsTo(DAVE_EMAIL)).toBe(1);
    expect(emailTransport.sent).toHaveLength(RECIPIENT_LIMIT + 1);
  });

  test("the same address from a second tenant is not blocked by the first tenant's bucket", async () => {
    for (let i = 0; i < RECIPIENT_LIMIT; i += 1) await invite(CAROL_EMAIL, adminA);
    await expectRateLimited(CAROL_EMAIL, adminA);

    await invite(CAROL_EMAIL, adminB);
    expect(mailsTo(CAROL_EMAIL)).toBe(RECIPIENT_LIMIT + 1);
  });
});

describe("invite-create per-tenant limit", () => {
  test("the invitation after the daily allowance is rejected while another tenant can still invite", async () => {
    for (let i = 0; i < TENANT_LIMIT; i += 1) await invite(`member-${i}@example.com`, adminA);
    expect(emailTransport.sent).toHaveLength(TENANT_LIMIT);

    await expectRateLimited(`member-${TENANT_LIMIT}@example.com`, adminA);
    expect(emailTransport.sent).toHaveLength(TENANT_LIMIT);

    await invite("member-other-tenant@example.com", adminB);
    expect(emailTransport.sent).toHaveLength(TENANT_LIMIT + 1);
  });
});

describe("invite-create by a member without the right to invite", () => {
  test("rejected calls do not use up the tenant's invitations", async () => {
    const member: SessionUser = { ...adminA, roles: ["User"] };
    for (let i = 0; i < TENANT_LIMIT + 1; i += 1) {
      const err = await stack.http.writeErr(
        AuthHandlers.inviteCreate,
        { email: CAROL_EMAIL, role: "User" },
        member,
      );
      expect(err.httpStatus).toBe(403);
    }

    await invite(CAROL_EMAIL, adminA);
    expect(mailsTo(CAROL_EMAIL)).toBe(1);
  });
});

describe("system-invite-create", () => {
  test("stays unlimited for the same address", async () => {
    const callsOverRecipientLimit = RECIPIENT_LIMIT + 1;
    for (let i = 0; i < callsOverRecipientLimit; i += 1) {
      const result = await stack.dispatcher.write(
        AuthHandlers.systemInviteCreate,
        { email: CAROL_EMAIL, role: "User" },
        createSystemUser(tenantAId),
      );
      expect(result.isSuccess).toBe(true);
    }
    expect(mailsTo(CAROL_EMAIL)).toBe(callsOverRecipientLimit);
  });
});
