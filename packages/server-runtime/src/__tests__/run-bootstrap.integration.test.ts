// The worker-shaped boot, the delivery notify wiring and the composed invite flow together mail a
// real invitation; a second run is a no-op. Accept/login/403: bootstrap.integration.test.ts in
// bundled-features.

import { beforeAll, expect, test } from "bun:test";
import { AuthHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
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
import { tenantInvitationsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf } from "@cosmicdrift/kumiko-testing/stack";
import { buildComposeAuthOptions, composeFeatures } from "../compose-features.ts";
import { runBootstrap } from "../run-bootstrap.ts";

const DB_NAME = `kumiko_runbootstrap_${Date.now().toString(36)}`;
const ROOT_EMAIL = "root@example.com";
const ACCEPT_URL = "https://app.example.com/invite/accept";
const tenantAdmin = userOfNewTenant();
const TENANT_ID = tenantAdmin.tenantId;

const { sent, ...transport } = createInMemoryTransport();
const appFeatures = [
  createTemplateResolverFeature(),
  createRendererFoundationFeature(),
  createRendererMailHtmlFeature(),
  createDeliveryFeature(),
  createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
];
const auth = { invite: { appUrl: ACCEPT_URL, tokenTtlMinutes: 5 } };

const stack = setupTestStackForSuite(() => ({
  features: composeFeatures(appFeatures, {
    includeBundled: true,
    authOptions: buildComposeAuthOptions(auth) ?? {},
  }),
  dbName: DB_NAME,
  // The role-mismatch test's invite mails via ctx.notify.
  extraContext: (deps) => ({
    ...createDeliveryTestContext(deps),
    configResolver: createConfigResolver(),
  }),
}));

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
});

const bootstrap = (adminEmail: string) =>
  runBootstrap({
    rowLevelSecurity: "on",
    features: appFeatures,
    migrations: false,
    allowPlaintextPii: "integration test",
    envSource: {
      // Row level security is on, so bootstrap connects as the application role like production.
      DATABASE_URL: applicationRoleUrlOf(process.env["TEST_DATABASE_URL"] ?? "", DB_NAME),
      REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
      JWT_SECRET: "test-runbootstrap-secret-32-chars-min!",
    },
    auth,
    tenants: [{ id: TENANT_ID, key: `acme-${TENANT_ID.slice(0, 8)}`, name: "Acme" }],
    systemAdmins: [{ email: adminEmail, tenantId: TENANT_ID, role: "TenantAdmin" }],
  });

test("creates the tenant and mails the SystemAdmin invitation once", async () => {
  const tenant = { id: TENANT_ID, seeded: false, configApplied: [] };
  const first = await bootstrap(ROOT_EMAIL);
  expect(first?.tenants).toEqual([{ ...tenant, outcome: "created" }]);
  expect(first?.invites.map(({ outcome }) => outcome)).toEqual(["invited"]);
  expect(sent).toMatchObject([
    {
      to: ROOT_EMAIL,
      text: expect.stringContaining(`${ACCEPT_URL}?token=`),
      html: expect.stringContaining(`${ACCEPT_URL}?token&#x3D;`),
    },
  ]);
  expect(await selectMany(stack.db, tenantTable, { id: TENANT_ID })).toHaveLength(1);
  const [invitation] = await selectMany(stack.db, tenantInvitationsTable, { email: ROOT_EMAIL });
  expect(parseRoles(invitation?.["globalRoles"])).toEqual(["SystemAdmin"]);

  const second = await bootstrap(ROOT_EMAIL);
  expect(second?.tenants).toEqual([{ ...tenant, outcome: "exists" }]);
  expect(second?.invites.map(({ outcome }) => outcome)).toEqual(["pending"]);
  expect(sent).toHaveLength(1);
});

test("a SystemAdmin invite that lost its global role fails the run", async () => {
  const email = "locked-out@example.com";
  await bootstrap(email);
  await stack.http.writeOk(AuthHandlers.inviteCreate, { email, role: "User" }, tenantAdmin);
  await expect(bootstrap(email)).rejects.toThrow(/role-mismatch/);
});
