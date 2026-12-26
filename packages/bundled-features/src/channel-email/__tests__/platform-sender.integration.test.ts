// A notification whose catalog says sender "platform" wears the operator's look in the mail, whatever
// brand the recipient's administration has stored; an ordinary notification of the same tenant keeps its own.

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

const PLATFORM = { title: "Plattform Status", accentColor: "#7a3cff" };
const OWN = { title: "Hausverwaltung Berger", accentColor: "#0a7d4f" };
const OWN_LOGO = "https://berger.example/logo.png";

const senderDemo = defineFeature("sender-demo", (r) => {
  const news = {
    template: { de: { body: "<p>Hinweis</p>" } },
    meta: { de: { subject: "Hinweis" } },
  };
  const catalog = {
    kind: "notice",
    category: "operator-news",
    channels: { email: "on" },
    timeToLiveMinutes: 60,
  } as const;
  r.notification({ ...news, name: "operator-news", catalog: { ...catalog, sender: "platform" } });
  r.notification({ ...news, name: "own-news", catalog });
  const security = { ...catalog, kind: "security", category: "operator-account" } as const;
  r.notification({ ...news, name: "account-news", catalog: security });
  r.notification({
    ...news,
    name: "address-news",
    catalog: { ...security, audience: "address" },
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
    createRendererMailHtmlFeature({ platformBrand: PLATFORM }),
    senderDemo,
  ],
  extraContext: ({ registry }) => ({
    configResolver,
    configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
  }),
}));

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  for (const [key, value] of [
    [BRANDING_QN.title, OWN.title],
    [BRANDING_QN.accentColor, OWN.accentColor],
    [BRANDING_QN.logoUrl, OWN_LOGO],
  ]) {
    await stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "tenant" }, admin);
  }
});

async function htmlOf(slug: string): Promise<string> {
  const { db, registry } = stack;
  const configOf = (tenantId: TenantId) =>
    createConfigAccessorFactory(
      registry,
      configResolver,
    )({
      user: { id: createSystemUser(tenantId).id, tenantId },
      db: createTenantDb({ db, tenantId }),
    });
  const render = createTemplateMailRenderer(
    db,
    registry,
    admin.tenantId,
    configOf(admin.tenantId),
    configOf(SYSTEM_TENANT_ID),
  );
  return (await render({ slug, locale: "de", variables: {} })).html;
}

test.each([
  {
    title: "a platform notification wears the platform look and nothing of the administration",
    slug: "sender-demo:notify:operator-news",
    fromPlatform: true,
    shown: [PLATFORM.title, PLATFORM.accentColor],
    absent: [OWN.title, OWN.accentColor, OWN_LOGO],
  },
  {
    title: "an ordinary notification of the same administration keeps its own look",
    slug: "sender-demo:notify:own-news",
    fromPlatform: false,
    shown: [OWN.title, OWN.accentColor],
    absent: [PLATFORM.title, PLATFORM.accentColor],
  },
  {
    title: "a security mail to an account wears the platform look without saying so",
    slug: "sender-demo:notify:account-news",
    fromPlatform: true,
    shown: [PLATFORM.title, PLATFORM.accentColor],
    absent: [OWN.title, OWN_LOGO],
  },
  {
    title: "a security mail to an address without account keeps the administration's look",
    slug: "sender-demo:notify:address-news",
    fromPlatform: false,
    shown: [OWN.title, OWN.accentColor],
    absent: [PLATFORM.title],
  },
])("$title", async ({ slug, fromPlatform, shown, absent }) => {
  expect(isPlatformNotification(stack.registry, slug)).toBe(fromPlatform);
  const html = await htmlOf(slug);
  for (const text of shown) expect(html).toContain(text);
  for (const text of absent) expect(html).not.toContain(text);
});
