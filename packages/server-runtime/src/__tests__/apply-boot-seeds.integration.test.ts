// applyBootSeeds is what runDevApp and runProdApp call at start: config seeds and the mail
// templates that notifications declare.

import { beforeEach, expect, test } from "bun:test";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import {
  createTemplateResolverFeature,
  type TemplateResourceRow,
  templateResourcesTable,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createRegistry,
  createSystemConfig,
  createSystemSeed,
  createTenantConfig,
  createTenantSeed,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { applyBootSeeds } from "../boot/apply-boot-seeds.ts";

const bootSeedsFeature = defineFeature("boot-seeds-test", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      siteName: createTenantConfig("text", {
        default: "DEFAULT_SITE",
        read: access.all,
        write: access.all,
      }),
      maintenance: createSystemConfig("boolean", {
        default: false,
        read: access.all,
        write: access.systemAdmin,
      }),
    },
    seeds: {
      siteName: createTenantSeed({ value: "from-seed" }),
      maintenance: createSystemSeed({ value: true }),
    },
  });
});

const mailer = defineFeature("boot-mailer", (r) => {
  r.writeHandler({
    name: "create",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
  r.notification({
    name: "hello",
    trigger: { on: "create" },
    recipient: () => null,
    data: () => ({}),
    template: { de: { body: "<p>Hallo</p>" } },
    meta: { de: { subject: "Hallo" } },
  });
});

const SITE_KEY = "boot-seeds-test:config:site-name";
const MAINTENANCE_KEY = "boot-seeds-test:config:maintenance";
const admin = TestUsers.systemAdmin;
const resolver = createConfigResolver();

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    bootSeedsFeature,
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    mailer,
  ],
  extraContext: ({ registry }) => ({
    configResolver: resolver,
    configAccessorFactory: createConfigAccessorFactory(registry, resolver),
  }),
}));
emptyStackBeforeEachTest(stack);

const boot = (registry = stack.registry) => applyBootSeeds({ registry, db: stack.db });

async function resolved(key: string) {
  const definition = stack.registry.getConfigKey(key);
  if (!definition) throw new Error(`config key ${key} is not registered`);
  return resolver.get(key, definition, admin.tenantId, admin.id, stack.db);
}

beforeEach(() => boot());

test("the first boot writes one row per config seed", async () => {
  expect(await selectMany(stack.db, configValuesTable)).toHaveLength(2);
  expect(await resolved(SITE_KEY)).toBe("from-seed");
  expect(await resolved(MAINTENANCE_KEY)).toBe(true);
});

test("a re-boot adds no rows", async () => {
  await boot();
  expect(await selectMany(stack.db, configValuesTable)).toHaveLength(2);
});

test("a re-boot keeps the value an admin set on top of the seed", async () => {
  await stack.http.writeOk(
    "config:write:set",
    { key: SITE_KEY, value: "admin-override", scope: "tenant" },
    admin,
  );
  await boot();

  expect(await resolved(SITE_KEY)).toBe("admin-override");
  // The seed row belongs to the system tenant; the admin's tenant gets its own row beside it.
  expect(await selectMany(stack.db, configValuesTable)).toHaveLength(3);
});

test("seeds the mail row declared by a notification", async () => {
  const row = await fetchOne<TemplateResourceRow>(stack.db, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug: "boot-mailer:notify:hello",
    kind: "mail",
    locale: "de",
  });
  expect(row?.content).toBe("<p>Hallo</p>");
});

test("throws when no mail renderer plugin is mounted", async () => {
  const withoutMailRenderer = createRegistry([
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    mailer,
  ]);
  await expect(boot(withoutMailRenderer)).rejects.toThrow(/renderer plugin for kind "mail"/);
});

test("throws when the template-resolver feature is not mounted", async () => {
  await expect(boot(createRegistry([mailer]))).rejects.toThrow(/template-resolver/);
});
