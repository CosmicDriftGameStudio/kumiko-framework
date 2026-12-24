// The default mail resolver inside a real handler: ctx.db is the tenant-scoped connection the
// email channel hands to resolveEmail.

import { beforeAll, beforeEach, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createInMemoryTransport } from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createMailFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/mail-foundation";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import {
  createTenantFeature,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  createUserFeature,
  USER_STATUS,
  userTable,
} from "@cosmicdrift/kumiko-bundled-features/user";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { defineFeature, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import {
  resetTestTables,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { resolveMailOption, resolveStoredUserEmail } from "../mail-option.ts";

const TENANT_A = testTenantId(1);
const member = createTestUser({ id: 42, tenantId: TENANT_A, roles: ["Member"] });
const OUTSIDER_ID = "22222222-2222-4222-8222-222222222222";
const SYSADMIN_ID = "33333333-3333-4333-8333-333333333333";
const emailOf = (userId: string) => `${userId}@example.com`;

const mailProbeFeature = defineFeature("mail-probe", (r) => {
  r.writeHandler({
    name: "resolve",
    schema: z.object({ userId: z.string(), scope: z.enum(["membership", "any"]).optional() }),
    access: { openToAll: { reason: "test probe" } },
    handler: async ({ payload, user }, { db }) => {
      const target = { db, tenantId: user.tenantId };
      const email = await resolveStoredUserEmail(payload.userId, target, payload.scope);
      return { isSuccess: true as const, data: { email } };
    },
  });
});

const transport = createInMemoryTransport();
const configResolver = createConfigResolver();
const mail = resolveMailOption(
  { transport },
  { envSource: {}, isProduction: false, authMailFrom: undefined },
);

const stack = setupTestStackForSuite(() => ({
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
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    mail.feature,
    createUserDataRightsFeature({ mailDefaults: { appName: "Acme" } }),
    localeDe(),
    createUserDataRightsDefaultsFeature(),
    mailProbeFeature,
  ],
  extraContext: (deps) => ({
    ...createDeliveryTestContext(deps),
    configResolver,
    configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
  }),
}));

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
});

beforeEach(async () => {
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, eventsTable]);
  transport.sent.length = 0;
  for (const [id, role] of [
    [member.id, "Member"],
    [OUTSIDER_ID, "Member"],
    [SYSADMIN_ID, "SystemAdmin"],
  ] as const) {
    await seedRowViaEventStore(stack.db, userTable, {
      id,
      email: emailOf(id),
      passwordHash: "hashed",
      displayName: id,
      locale: "de",
      emailVerified: true,
      roles: JSON.stringify([role]),
      status: USER_STATUS.Active,
    });
  }
  // The outsider's membership in another tenant must not open tenant A to them.
  for (const [userId, tenantId] of [
    [member.id, TENANT_A],
    [OUTSIDER_ID, testTenantId(2)],
  ] as const) {
    const roles = '["Member"]';
    await seedRowViaEventStore(stack.db, tenantMembershipsTable, { tenantId, userId, roles });
  }
});

const reachable = (userId: string) => ({ email: emailOf(userId) });

test.each([
  ["a member of the notifying tenant", member.id, {}, TENANT_A, reachable(member.id)],
  ["not a member of another tenant only", OUTSIDER_ID, {}, TENANT_A, { email: null }],
  ["not an unknown user", crypto.randomUUID(), {}, TENANT_A, { email: null }],
  ["a SystemAdmin without membership", SYSADMIN_ID, {}, TENANT_A, reachable(SYSADMIN_ID)],
  ["everyone from the system tenant", OUTSIDER_ID, {}, SYSTEM_TENANT_ID, reachable(OUTSIDER_ID)],
  ["a non-member at scope any", OUTSIDER_ID, { scope: "any" }, TENANT_A, reachable(OUTSIDER_ID)],
])("the default resolver reaches %s", async (_case, userId, options, tenantId, expected) => {
  const caller = createTestUser({ id: 9, tenantId, roles: ["Member"] });
  const payload = { userId, ...options };
  expect(await stack.http.writeOk("mail-probe:write:resolve", payload, caller)).toEqual(expected);
});

// The membership scope of the resolver must not swallow the confirmation.
test("the deletion-requested mail reaches the member who asked", async () => {
  await stack.http.writeOk("user-data-rights:write:request-deletion", {}, member);
  expect(transport.sent.map(({ to }) => to)).toEqual([emailOf(String(member.id))]);
});
