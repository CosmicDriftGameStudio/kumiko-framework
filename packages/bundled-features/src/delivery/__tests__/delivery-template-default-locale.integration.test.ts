// The app default language applies to recipients without a stored locale when no tenant setting does.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createUserFeature, userEntity } from "../../user/index.ts";
import { seedUser } from "../../user/seeding.ts";
import { createDeliveryFeature } from "../feature.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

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
    name: "plain",
    templates: { inApp: (data) => ({ title: `plain ${String(data["name"])}` }) },
  });
});

const tenantId: TenantId = testTenantId(62);
const system = createSystemUser(tenantId);

let stack: TestStack;
let deliveryService: DeliveryService;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      probe,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, { defaultLocale: "de" });
      deliveryService = scopedForTest(ctx.deliveryService);
      return ctx;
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

describe("defaultLocale option", () => {
  test("a recipient without a locale gets the app default language", async () => {
    const { id } = await seedUser(stack.db, { email: "nolocale@default.test", displayName: "x" });

    await deliveryService.notify(
      "locale-probe:notify:warning",
      { to: id, data: { name: "Pumpe 3" }, immediate: true },
      system,
      tenantId,
    );

    const rows = await selectMany(stack.db, inAppMessagesTable, { userId: id });
    expect(rows.map((row) => String(row["title"]))).toEqual(["Pumpe 3 braucht Aufmerksamkeit"]);
  });
});
