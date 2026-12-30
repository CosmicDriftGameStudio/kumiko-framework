// A signed "mailbox not found" report arrives, and the next mail to that address is not sent.

import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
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
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { mailFeedbackRoutes, shopFeature } from "../feature";
import { certificates, signedReport } from "./scaleway-stand-in";

const TENANT = testTenantId(1);
const admin = createTestUser({ id: 1, roles: ["Admin"], tenantId: TENANT });
const transport = createInMemoryTransport();

configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport,
      resolveEmail: async () => "gone@example.com",
    }),
    shopFeature,
  ],
  extraRoutes: mailFeedbackRoutes({
    trustedCaPems: certificates.root,
    fetchCertificate: async () => certificates.leaf,
  }),
  extraContext: (deps) =>
    createDeliveryTestContext(deps, {
      idempotencyRedis: deps.redis,
      addressCipher: createTestEnvelopeCipher(),
    }),
}));

let customerId: string;

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  await seedTenant(stack.db, { id: TENANT, key: "acme", name: "Acme" });
  ({ id: customerId } = await seedUser(stack.db, {
    email: "gone@example.com",
    displayName: "Customer",
    passwordHash: "x",
    emailVerified: true,
  }));
  await seedTenantMembership(stack.db, { userId: customerId, tenantId: TENANT, roles: ["User"] });
});

afterAll(() => {
  configureBlindIndexKey(undefined);
});

const ship = (orderId: string) =>
  stack.http.writeOk("shop:write:order:ship", { orderId, customerId }, admin);

test("a missing mailbox is recorded and gets no more mail", async () => {
  await ship("A-1");
  const attemptId = transport.sent[0]?.headers?.["X-Kumiko-Attempt"] ?? "";

  const response = await stack.app.request("/api/mail-feedback/scaleway", {
    method: "POST",
    body: signedReport(attemptId),
  });
  expect(await response.json()).toEqual({ status: "recorded" });

  await ship("A-2");
  expect(transport.sent).toHaveLength(1);
});
