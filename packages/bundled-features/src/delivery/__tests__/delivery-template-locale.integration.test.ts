// An in-app template renders once per recipient, in that recipient's locale, with the app's
// translations; templates that take only the data keep working.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createTenantSettingsFeature, TenantSettingsConfig } from "../../tenant-settings/index.ts";
import { createUserFeature, userEntity } from "../../user/index.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

type RoutedMessage = { readonly title: unknown; readonly locale: string | undefined };
const routed: RoutedMessage[] = [];

// A channel addressed only through `route`, so the template runs without any user profile.
const routeCapture = defineFeature("route-capture", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "capture",
    mode: "inline",
    addressKind: "connection-name",
    send: async (_address, message) => {
      routed.push({ title: message.data?.["title"], locale: message.locale });
      return { status: "sent" };
    },
  });
});

const probe = defineFeature("locale-probe", (r) => {
  r.requires({ features: ["delivery", "channel-in-app"] });
  r.translations({
    keys: {
      "locale-probe.warning": {
        en: "{name} needs attention",
        de: "{name} braucht Aufmerksamkeit",
      },
    },
  });
  r.notification({
    name: "warning",
    templates: {
      inApp: (data, { t }) => ({ title: t("locale-probe.warning", { name: data["name"] }) }),
    },
  });
  r.notification({
    name: "fragile",
    templates: {
      inApp: (data, { t, locale }) => {
        if (locale === "de") throw new Error("template failed");
        return { title: t("locale-probe.warning", { name: data["name"] }) };
      },
    },
  });
  r.notification({
    name: "routed",
    templates: {
      capture: (data, { t }) => ({ title: t("locale-probe.warning", { name: data["name"] }) }),
    },
  });
  r.notification({
    name: "plain",
    templates: { inApp: (data) => ({ title: `plain ${String(data["name"])}` }) },
  });
});

const tenantId: TenantId = testTenantId(61);
const system = createSystemUser(tenantId);

let stack: TestStack;
let deliveryService: DeliveryService;

beforeAll(async () => {
  const resolver = createConfigResolver();
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createTenantSettingsFeature(),
      createUserFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      routeCapture,
      probe,
    ],
    extraContext: (deps) => {
      const accessorFactory = createConfigAccessorFactory(deps.registry, resolver);
      const ctx = createDeliveryTestContext(deps, {
        tenantConfigFor: (id) => {
          const systemUser = createSystemUser(id);
          return accessorFactory({
            user: { id: systemUser.id, tenantId: id },
            db: createTenantDb({ db: deps.db, tenantId: id }),
          });
        },
      });
      deliveryService = scopedForTest(ctx.deliveryService);
      return { ...ctx, configResolver: resolver, configAccessorFactory: accessorFactory };
    },
  });
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    inAppMessagesTable,
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

async function seedRecipient(email: string, locale: string | undefined): Promise<string> {
  const { id } = await seedUser(stack.db, {
    email,
    displayName: email,
    ...(locale !== undefined && { locale }),
  });
  return id;
}

async function titlesOf(userId: string): Promise<readonly string[]> {
  const rows = await selectMany(stack.db, inAppMessagesTable, { userId });
  return rows.map((row) => String(row["title"]));
}

describe("in-app template locale", () => {
  test("two recipients get the text in their own language", async () => {
    const german = await seedRecipient("de@locale.test", "de");
    const english = await seedRecipient("en@locale.test", "en");

    await deliveryService.notify(
      "locale-probe:notify:warning",
      { to: [german, english], data: { name: "Pumpe 3" }, immediate: true },
      system,
      tenantId,
    );

    expect(await titlesOf(german)).toEqual(["Pumpe 3 braucht Aufmerksamkeit"]);
    expect(await titlesOf(english)).toEqual(["Pumpe 3 needs attention"]);
  });

  test("without a user locale the notify locale applies, then the app default", async () => {
    const unset = await seedRecipient("unset@locale.test", undefined);
    const asked = await seedRecipient("asked@locale.test", undefined);

    await deliveryService.notify(
      "locale-probe:notify:warning",
      { to: unset, data: { name: "A" }, immediate: true },
      system,
      tenantId,
    );
    await deliveryService.notify(
      "locale-probe:notify:warning",
      { to: asked, data: { name: "B" }, locale: "de", immediate: true },
      system,
      tenantId,
    );

    expect(await titlesOf(unset)).toEqual(["A needs attention"]);
    expect(await titlesOf(asked)).toEqual(["B braucht Aufmerksamkeit"]);
  });

  test("a failing template for one recipient fails that delivery and the others still arrive", async () => {
    const good = await seedRecipient("good@locale.test", "en");
    const bad = await seedRecipient("bad@locale.test", "de");

    const result = await deliveryService.notify(
      "locale-probe:notify:fragile",
      { to: [bad, good], data: { name: "C" }, immediate: true },
      system,
      tenantId,
    );

    expect(await titlesOf(bad)).toEqual([]);
    expect(await titlesOf(good)).toEqual(["C needs attention"]);
    expect(result.deliveries.map((d) => d.status).sort()).toEqual(["failed", "sent"]);
  });

  test("a template that takes only the data renders as before", async () => {
    const recipient = await seedRecipient("plain@locale.test", "de");

    await deliveryService.notify(
      "locale-probe:notify:plain",
      { to: recipient, data: { name: "x" }, immediate: true },
      system,
      tenantId,
    );

    expect(await titlesOf(recipient)).toEqual(["plain x"]);
  });
});

describe("template locale from the tenant setting and for direct routes", () => {
  const germanTenantId: TenantId = testTenantId(62);
  const germanTenantSystem = createSystemUser(germanTenantId);

  beforeAll(async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TenantSettingsConfig.locale, value: "de", scope: "tenant" },
      createTestUser({ id: 6201, tenantId: germanTenantId, roles: ["TenantAdmin"] }),
    );
  });

  test("a recipient without a locale gets the tenant's locale setting, not the app default", async () => {
    const recipient = await seedRecipient("tenant-de@locale.test", undefined);

    await deliveryService.notify(
      "locale-probe:notify:warning",
      { to: recipient, data: { name: "Pumpe 4" }, immediate: true },
      germanTenantSystem,
      germanTenantId,
    );

    expect(await titlesOf(recipient)).toEqual(["Pumpe 4 braucht Aufmerksamkeit"]);
  });

  test("a direct route renders with the notify locale, then the tenant's locale, without a profile lookup", async () => {
    routed.length = 0;
    const route = { capture: "ops" };

    await deliveryService.notify(
      "locale-probe:notify:routed",
      { route, data: { name: "R1" }, locale: "en", immediate: true },
      germanTenantSystem,
      germanTenantId,
    );
    await deliveryService.notify(
      "locale-probe:notify:routed",
      { route, data: { name: "R2" }, immediate: true },
      germanTenantSystem,
      germanTenantId,
    );

    expect(routed).toEqual([
      { title: "R1 needs attention", locale: "en" },
      { title: "R2 braucht Aufmerksamkeit", locale: "de" },
    ]);
  });
});
