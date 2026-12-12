// A notification with requiresOptIn reaches a user only through an explicit enabled preference
// row for the channel: no row, a wildcard row, or an address-only route never counts as consent.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetBlindIndexKeyForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createDeliveryFeature } from "../feature.ts";
import { notificationAddressOptOutsTable, notificationPreferencesTable } from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import { createUnsubscribeRoutes } from "../unsubscribe.ts";
import { upsertPreference } from "../upsert-preference.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const UNSUBSCRIBE_SECRET = "requires-opt-in-test-secret-at-least-32-chars";
const BASE_URL = "https://app.example";
const BIDX_KEY = Buffer.alloc(32, 7).toString("base64");

const transport = createInMemoryTransport();
const tenantId: TenantId = testTenantId(711);

const NEWS = "optin-probe:notify:news";
const probe = defineFeature("optin-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({ name: "news", unsubscribe: true, requiresOptIn: true });
});

let stack: TestStack;
let deliveryService: DeliveryService;

beforeAll(async () => {
  configureBlindIndexKey(BIDX_KEY);
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createPlainFallbackEmailFeature({
        transport,
        resolveEmail: async (userId) => `${userId}@users.test`,
      }),
      probe,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        unsubscribeLinks: { secret: UNSUBSCRIBE_SECRET, baseUrl: BASE_URL },
      });
      deliveryService = scopedForTest(ctx.deliveryService);
      return ctx;
    },
    extraRoutes: [...createUnsubscribeRoutes({ secret: UNSUBSCRIBE_SECRET })],
  });
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationAddressOptOutsTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
  resetBlindIndexKeyForTests();
});

const mailsTo = (address: string) => transport.sent.filter((mail) => mail.to === address);

function sendNews(userId: string, priority?: "critical") {
  return deliveryService.notify(
    NEWS,
    { to: userId, ...(priority && { priority }), data: { title: "News", body: "Hello" } },
    createSystemUser(tenantId),
    tenantId,
  );
}

// The user consents themselves, exactly as a settings screen or signup confirmation does.
const grant = (userId: string) =>
  stack.http.writeOk(
    "delivery:write:set-preference",
    { notificationType: NEWS, channel: "email", enabled: true },
    createTestUser({ id: userId, tenantId }),
  );

describe("requiresOptIn notifications", () => {
  test("no preference row: no mail", async () => {
    await sendNews("nobody");
    expect(mailsTo("nobody@users.test")).toHaveLength(0);
  });

  test("set-preference consent delivers the mail with List-Unsubscribe, and is idempotent", async () => {
    await grant("granted");
    await grant("granted");
    await sendNews("granted");
    const [mail] = mailsTo("granted@users.test");
    expect(mailsTo("granted@users.test")).toHaveLength(1);
    expect(mail?.headers?.["List-Unsubscribe"]).toStartWith(
      `<${BASE_URL}/api/delivery/unsubscribe?token=`,
    );
  });

  test("after the user unsubscribes the next send is suppressed again", async () => {
    await grant("leaver");
    await sendNews("leaver");
    const [mail] = mailsTo("leaver@users.test");
    const url = new URL((mail?.headers?.["List-Unsubscribe"] ?? "").slice(1, -1));
    const res = await stack.app.request(`${url.pathname}${url.search}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });
    expect(res.status).toBe(200);

    await sendNews("leaver");
    expect(mailsTo("leaver@users.test")).toHaveLength(1);
  });

  test("unsubscribe then resubscribe brings the mail back", async () => {
    await grant("flipper");
    const system = createTestUser({ id: 9, tenantId, roles: ["SystemAdmin"] });
    const target = { userId: "flipper", notificationType: NEWS, channel: "email" };
    await stack.http.writeOk("delivery:write:unsubscribe-user", target, system);
    await sendNews("flipper");
    expect(mailsTo("flipper@users.test")).toHaveLength(0);

    await stack.http.writeOk("delivery:write:resubscribe-user", target, system);
    await sendNews("flipper");
    expect(mailsTo("flipper@users.test")).toHaveLength(1);
  });

  test("a wildcard preference is not consent", async () => {
    for (const [notificationType, channel, userId] of [
      ["*", "email", "wild-type"],
      [NEWS, "*", "wild-channel"],
    ] as const) {
      const result = await upsertPreference(
        createTenantDb({ db: stack.db, tenantId }),
        createSystemUser(tenantId),
        { tenantId, userId, notificationType, channel, enabled: true },
      );
      expect(result.isSuccess).toBe(true);
      await sendNews(userId);
      expect(mailsTo(`${userId}@users.test`)).toHaveLength(0);
    }
  });

  test("critical priority does not bypass the consent", async () => {
    await sendNews("critical-nobody", "critical");
    expect(mailsTo("critical-nobody@users.test")).toHaveLength(0);
  });

  test("an address-only route never receives it", async () => {
    await deliveryService.notify(
      NEWS,
      { route: { email: "stranger@external.test" }, data: { title: "News", body: "Hello" } },
      createSystemUser(tenantId),
      tenantId,
    );
    expect(mailsTo("stranger@external.test")).toHaveLength(0);
  });
});
