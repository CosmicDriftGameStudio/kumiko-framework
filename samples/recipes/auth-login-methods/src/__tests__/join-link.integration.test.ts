import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  AuthHandlers,
  AuthQueries,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import type { JoinLinkData } from "@cosmicdrift/kumiko-bundled-features/auth-join-link";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  notificationPreferencesTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import {
  createTenantFeature,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { joinLinkFeatures } from "../join-link.ts";

const TENANT = testTenantId(1);
const emailTransport = createInMemoryTransport();
let stack: TestStack;

beforeAll(async () => {
  configureEntityFieldEncryption(createTestEnvelopeCipher());
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature({ joinLink: true }),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      ...joinLinkFeatures("recipe-join-link-secret-0123456789abcdef"),
    ],
    extraContext: (deps) => createDeliveryTestContext(deps),
    anonymousAccess: { defaultTenantId: TENANT },
    authConfig: { membershipQuery: "tenant:query:memberships" },
  });
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedNotificationTemplates(stack.db, stack.registry);
});

afterAll(async () => {
  await stack.cleanup();
  configureEntityFieldEncryption(undefined);
  resetBlindIndexKeyForTests();
});

test("a person asks through the link and gets an invitation once let in", async () => {
  await seedTenant(stack.db, { id: TENANT, key: "club", name: "Club" });
  const { id } = await seedUser(stack.db, {
    email: "coach@example.com",
    displayName: "Coach",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT, roles: ["Admin"] });
  const coach = { id, tenantId: TENANT, roles: ["Admin"] };

  await stack.http.writeOk(AuthHandlers.joinLinkCreate, {}, coach);
  const { link } = await stack.http.queryOk<JoinLinkData>(AuthQueries.joinLink, {}, coach);
  const asked = await stack.http.raw("POST", "/api/write", {
    type: AuthHandlers.joinRequest,
    payload: { token: link?.token, name: "Anna", email: "anna@example.com" },
  });
  expect(asked.status).toBe(200);

  const { requests } = await stack.http.queryOk<JoinLinkData>(AuthQueries.joinLink, {}, coach);
  await stack.http.writeOk(AuthHandlers.joinRequestAdmit, { id: requests[0]?.id }, coach);

  expect(emailTransport.sent.filter((mail) => mail.to === "anna@example.com")).toHaveLength(1);
});
