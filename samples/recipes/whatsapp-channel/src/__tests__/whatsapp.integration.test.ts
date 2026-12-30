// A signed message from Meta is stored, and the reply leaves with the tenant's own token.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { WHATSAPP_SECRET_KEYS } from "@cosmicdrift/kumiko-bundled-features/channel-whatsapp";
import {
  createInMemoryMeta,
  deliverMetaWebhook,
  metaTextMessage,
  metaWebhookPayload,
} from "@cosmicdrift/kumiko-bundled-features/channel-whatsapp/testing";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  SecretsHandlers,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestMasterKeyProvider,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createReplyFeature, createWhatsappSetup } from "../feature";

const admin = createTestUser({ id: 1, roles: ["TenantAdmin"], tenantId: testTenantId(1) });
const meta = createInMemoryMeta();
const whatsapp = createWhatsappSetup({ transport: meta.transport });
const masterKeyProvider = createTestMasterKeyProvider();

configurePiiSubjectKms(new InMemoryKmsAdapter());
configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createComplianceProfilesFeature(),
    createTenantLifecycleFeature(),
    createSecretsFeature(),
    whatsapp.feature,
    createReplyFeature(whatsapp.client),
  ],
  extraRoutes: whatsapp.extraRoutes,
  masterKeyProvider,
  extraContext: ({ db, registry }) => ({
    secrets: createSecretsContext({ db, registry, masterKeyProvider }),
  }),
}));

beforeAll(async () => {
  for (const [key, value] of [
    [WHATSAPP_SECRET_KEYS.accessToken, "fake access token"],
    [WHATSAPP_SECRET_KEYS.appSecret, "fake app secret"],
    [WHATSAPP_SECRET_KEYS.verifyToken, "fake verify token"],
  ]) {
    await stack.http.writeOk(SecretsHandlers.set, { key, value }, admin);
  }
});

afterAll(() => {
  configureBlindIndexKey(undefined);
  resetPiiSubjectKmsForTests();
});

const inbound = metaWebhookPayload({
  phoneNumberId: "109876543210",
  messages: [metaTextMessage({ from: "4915100000001", wamid: "wamid.in1", text: "Hello?" })],
});

test("a signed message is stored, a wrong signature is rejected", async () => {
  const deliver = (appSecret: string) =>
    deliverMetaWebhook(stack.app, { tenantId: admin.tenantId, appSecret, payload: inbound });

  expect((await deliver("wrong secret")).status).toBe(401);
  expect(await (await deliver("fake app secret")).json()).toMatchObject({ stored: 1 });
});

test("a reply reaches Meta with the tenant's token", async () => {
  await stack.http.writeOk(
    "support:write:reply",
    { phoneNumberId: "109876543210", to: "+4915100000001", text: "We are on it." },
    admin,
  );

  expect(meta.sent[0]?.authorization).toBe("Bearer fake access token");
  expect(meta.sent[0]?.body).toMatchObject({ type: "text", text: { body: "We are on it." } });
});
