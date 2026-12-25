// An app that configured no platform brand keeps its security mails in the administration's look, and a
// mail rendered for the nameless system tenant carries the app name its sender passed.

import { beforeAll, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { BRANDING_QN, createBrandingFeature } from "../../branding/index.ts";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "../../config/index.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { createTemplateMailRenderer, isPlatformNotification } from "../../delivery/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/index.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/feature.ts";
import { createTemplateResolverFeature } from "../../template-resolver/index.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { createTenantSettingsFeature } from "../../tenant-settings/index.ts";

const OWN_TITLE = "Hausverwaltung Berger";
const APP_NAME = "Hausbuch";
const SLUG = "sender-demo:notify:account-news";

const senderDemo = defineFeature("sender-demo", (r) => {
  r.notification({
    name: "account-news",
    template: { de: { body: "<p>Hinweis</p>" } },
    meta: { de: { subject: "Hinweis" } },
    catalog: {
      kind: "security",
      category: "operator-account",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
});

const admin = userOfNewTenant();
const configResolver = createConfigResolver();

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createTenantSettingsFeature(),
    createBrandingFeature(),
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    senderDemo,
  ],
  extraContext: ({ registry }) => ({
    configResolver,
    configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
  }),
}));

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: BRANDING_QN.title, value: OWN_TITLE, scope: "tenant" },
    admin,
  );
});

async function htmlFor(tenantId: TenantId): Promise<string> {
  const { db, registry } = stack;
  const configOf = (id: TenantId) =>
    createConfigAccessorFactory(
      registry,
      configResolver,
    )({
      user: { id: createSystemUser(id).id, tenantId: id },
      db: createTenantDb({ db, tenantId: id }),
    });
  const render = createTemplateMailRenderer(
    db,
    registry,
    tenantId,
    configOf(tenantId),
    configOf(SYSTEM_TENANT_ID),
  );
  return (await render({ slug: SLUG, locale: "de", variables: { appName: APP_NAME } })).html;
}

test.each([
  {
    title: "an account's mail names its administration",
    tenantId: admin.tenantId,
    name: OWN_TITLE,
  },
  {
    title: "a mail without administration names the app",
    tenantId: SYSTEM_TENANT_ID,
    name: APP_NAME,
  },
])("$title", async ({ tenantId, name }) => {
  expect(isPlatformNotification(stack.registry, SLUG)).toBe(false);
  const html = await htmlFor(tenantId);
  expect(html).toContain(name);
  expect(html).not.toContain(">System<");
});
