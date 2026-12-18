// A notification whose catalog says sender "platform" wears the operator's look in the mail, whatever
// brand the recipient's administration has stored; an ordinary notification of the same tenant keeps its own.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { BRANDING_QN, createBrandingFeature } from "@cosmicdrift/kumiko-bundled-features/branding";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  createTemplateResolverFeature,
  templateResourceEntity,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { createTenantSettingsFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-settings";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createTemplateMailRenderer, isPlatformNotification } from "../../delivery/index.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/feature.ts";

const PLATFORM_TITLE = "Plattform Status";
const PLATFORM_ACCENT = "#7a3cff";
const OWN_TITLE = "Hausverwaltung Berger";
const OWN_ACCENT = "#0a7d4f";
const OWN_LOGO = "https://berger.example/logo.png";
const PLATFORM_SLUG = "sender-demo:notify:operator-news";
const TENANT_SLUG = "sender-demo:notify:own-news";

const catalog = (sender?: "platform") => ({
  kind: "notice" as const,
  category: "operator-news",
  channels: { email: "on" as const },
  timeToLiveMinutes: 60,
  ...(sender !== undefined && { sender }),
});

const senderDemo = defineFeature("sender-demo", (r) => {
  r.writeHandler({
    name: "create",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
  for (const [name, sender] of [
    ["operator-news", "platform"],
    ["own-news", undefined],
  ] as const) {
    r.notification({
      name,
      catalog: catalog(sender),
      templates: undefined,
      template: { de: { body: "<p>Hinweis</p>" } },
      meta: { de: { subject: "Hinweis" } },
    });
  }
});

const ownTenant: TenantId = testTenantId(71);
const ownAdmin = createTestUser({ id: 72, roles: ["TenantAdmin"], tenantId: ownTenant });
const resolver = createConfigResolver();
let stack: TestStack;

beforeAll(async () => {
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantSettingsFeature(),
      createBrandingFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature({
        platformBrand: { title: PLATFORM_TITLE, accentColor: PLATFORM_ACCENT },
      }),
      senderDemo,
    ],
    {
      includeBundled: false,
      extraContext: ({ registry }) => ({
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      }),
    },
  );
  await unsafeCreateEntityTable(stack.db, templateResourceEntity, "template-resource");
  await unsafePushTables(stack.db, { configValuesTable });
  await seedNotificationTemplates(stack.db, stack.registry);
  for (const [key, value] of [
    [BRANDING_QN.title, OWN_TITLE],
    [BRANDING_QN.accentColor, OWN_ACCENT],
    [BRANDING_QN.logoUrl, OWN_LOGO],
  ] as const) {
    await stack.http.writeOk("config:write:set", { key, value, scope: "tenant" }, ownAdmin);
  }
});

afterAll(async () => {
  await stack.cleanup();
});

function configOf(tenantId: TenantId) {
  const systemUser = createSystemUser(tenantId);
  return createConfigAccessorFactory(
    stack.registry,
    resolver,
  )({
    user: { id: systemUser.id, tenantId },
    db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  });
}

async function renderFor(slug: string): Promise<string> {
  const render = createTemplateMailRenderer(
    stack.db,
    stack.registry,
    ownTenant,
    configOf(ownTenant),
    configOf(SYSTEM_TENANT_ID),
  );
  return (await render({ slug, locale: "de", variables: {} })).html;
}

describe("mail sender of a notification", () => {
  test("the helper tells which types come from the platform", () => {
    expect(isPlatformNotification(stack.registry, PLATFORM_SLUG)).toBe(true);
    expect(isPlatformNotification(stack.registry, TENANT_SLUG)).toBe(false);
  });

  test("a platform notification wears the platform look and nothing of the administration", async () => {
    const html = await renderFor(PLATFORM_SLUG);
    expect(html).toContain(PLATFORM_TITLE);
    expect(html).toContain(PLATFORM_ACCENT);
    expect(html).not.toContain(OWN_TITLE);
    expect(html).not.toContain(OWN_ACCENT);
    expect(html).not.toContain(OWN_LOGO);
  });

  test("an ordinary notification of the same administration keeps its own look", async () => {
    const html = await renderFor(TENANT_SLUG);
    expect(html).toContain(OWN_TITLE);
    expect(html).toContain(OWN_ACCENT);
    expect(html).not.toContain(PLATFORM_TITLE);
    expect(html).not.toContain(PLATFORM_ACCENT);
  });
});
