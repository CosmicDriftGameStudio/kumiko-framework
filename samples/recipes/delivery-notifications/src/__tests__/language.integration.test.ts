// The same ticket notification, read by a German and by an English account.

import { beforeAll, expect, test } from "bun:test";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  createChannelInAppFeature,
  inAppMessagesTable,
} from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import {
  createChannelPushFeature,
  createInMemoryPushTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-push";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { supportFeature } from "../feature";

const TENANT = testTenantId(1);
const admin = createTestUser({ id: 1, roles: ["Admin"], tenantId: TENANT });

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    createChannelInAppFeature(),
    createChannelEmailFeature({
      transport: createInMemoryTransport(),
      resolveEmail: async (userId) => `${userId}@example.com`,
    }),
    createChannelPushFeature({
      transport: createInMemoryPushTransport(),
      resolveToken: async (userId) => `push-token-${userId}`,
    }),
    supportFeature,
  ],
  extraContext: (deps) =>
    createDeliveryTestContext(deps, {
      idempotencyRedis: deps.redis,
      addressCipher: createTestEnvelopeCipher(),
    }),
}));

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  await seedTenant(stack.db, { id: TENANT, key: "acme", name: "Acme" });
});

async function titleReadBy(locale: "de" | "en") {
  const { id } = await seedUser(stack.db, {
    email: `${locale}@example.com`,
    displayName: locale,
    passwordHash: "x",
    emailVerified: true,
    locale,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT, roles: ["Support"] });
  await stack.http.writeOk(
    "support:write:ticket:create",
    { title: "Printer", priority: "normal", assigneeId: id },
    admin,
  );
  const inbox = await selectMany<{ title: string }>(stack.db, inAppMessagesTable, { userId: id });
  return inbox.map((message) => message.title);
}

test("each recipient reads the title in the language of the account", async () => {
  expect(await titleReadBy("de")).toEqual(["Neues Ticket: Printer"]);
  expect(await titleReadBy("en")).toEqual(["New ticket: Printer"]);
});
