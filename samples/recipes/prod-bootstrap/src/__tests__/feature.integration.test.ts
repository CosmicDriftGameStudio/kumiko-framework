import { beforeAll, describe, expect, test } from "bun:test";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createConfigResolver } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import {
  buildComposeAuthOptions,
  composeFeatures,
} from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf } from "@cosmicdrift/kumiko-testing/stack";
import { bootstrapAcme } from "../bootstrap";

const DB_NAME = `kumiko_recipe_bootstrap_${Date.now().toString(36)}`;
const { sent, ...transport } = createInMemoryTransport();
const features = [
  createTemplateResolverFeature(),
  createRendererFoundationFeature(),
  createRendererMailHtmlFeature(),
  createDeliveryFeature(),
  createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
];
const auth = { invite: { appUrl: "https://app.example.com/invite/accept", tokenTtlMinutes: 5 } };

const stack = setupTestStackForSuite(() => ({
  features: composeFeatures(features, {
    includeBundled: true,
    authOptions: buildComposeAuthOptions(auth) ?? {},
  }),
  dbName: DB_NAME,
  extraContext: (deps) => ({
    ...createDeliveryTestContext(deps),
    configResolver: createConfigResolver(),
  }),
}));

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
});

const bootstrap = () =>
  bootstrapAcme({
    features,
    auth,
    migrations: false,
    rowLevelSecurity: "on",
    allowPlaintextPii: "integration test",
    envSource: {
      DATABASE_URL: applicationRoleUrlOf(process.env["TEST_DATABASE_URL"] ?? "", DB_NAME),
      REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
      JWT_SECRET: "test-bootstrap-secret-32-characters!",
    },
  });

describe("production bootstrap recipe", () => {
  test("creates the tenant and invites both admins once", async () => {
    const first = await bootstrap();
    expect(first?.tenants).toMatchObject([{ outcome: "created" }]);
    expect(sent.map((mail) => mail.to).sort()).toEqual([
      "office@acme.example",
      "ops@example.com",
    ]);

    const second = await bootstrap();
    expect(second?.tenants).toMatchObject([{ outcome: "exists" }]);
    expect(second?.invites.map((invite) => invite.outcome)).toEqual(["pending", "pending"]);
    expect(sent).toHaveLength(2);
  });
});
