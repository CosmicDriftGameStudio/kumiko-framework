// The platform tenant has people too: the collected mail runs for it through the real job runner's
// fan-out and names it "Platform" in the subject.

import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { createDeliveryFeature } from "../feature.ts";
import {
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const REPORT = "system-probe:notify:report";
const probe = defineFeature("system-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.reports.label": { en: "Reports" },
      "delivery.category.reports.hint": { en: "Finished reports." },
    },
  });
  r.notification({
    name: "report",
    catalog: {
      kind: "notice",
      category: "reports",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 7 * 24 * 60,
    },
  });
});

const cipher = createTestEnvelopeCipher();
const transport = createInMemoryTransport();

let stack: TestStack;
let service: DeliveryService;

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createJobsFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createPlainFallbackEmailFeature({
        transport,
        resolveEmail: async (userId: string) => `${userId}@mail.test`,
      }),
      ...authMailRendererFeatures(),
      probe,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        // The send jobs run through the real runner once it exists.
        jobRunner: {
          dispatch: async (name: string, payload: Record<string, unknown>) =>
            (await stack.jobRunner?.dispatch(name, payload)) ?? "none",
        } as never, // @cast-boundary test-seam — the service only calls dispatch()
        idempotencyRedis: deps.redis,
        addressCipher: cipher,
      });
      service = scopedForTest(ctx.deliveryService);
      const resolver = createConfigResolver();
      return {
        ...ctx,
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
      };
    },
    jobs: { consumerLane: "worker", queueNamePrefix: testRunQueueNamePrefix("collected-system") },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    notificationAddressBlocksTable,
    inAppMessagesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  setSystemTime();
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

describe("the platform tenant", () => {
  test("a person who chose the combined email there gets it, with the platform named in the subject", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "platform-admin@example.com",
      displayName: "Platform Admin",
      passwordHash: "x",
      emailVerified: true,
      roles: ["SystemAdmin"],
    });
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: REPORT, channel: "email", mode: "collected" },
      createTestUser({ id: userId, tenantId: SYSTEM_TENANT_ID, roles: ["Member"] }),
    );
    setSystemTime(new Date("2026-06-10T04:00:00Z"));
    await service.notify(
      REPORT,
      { to: userId, data: { title: "Backup finished", body: "All good" } },
      createSystemUser(SYSTEM_TENANT_ID),
      SYSTEM_TENANT_ID,
    );
    await stack.drainJobs();
    setSystemTime(new Date("2026-06-10T07:30:00Z"));
    await stack.jobRunner?.dispatch("delivery:job:collected-mail", {});
    await stack.drainJobs();
    // The send job of the combined email is queued by the collection run itself.
    await stack.drainJobs();

    const mail = transport.sent.find((m) => m.to === `${userId}@mail.test`);
    expect(mail?.subject).toBe("1 new notification in Platform");
    expect(mail?.html).toContain("Backup finished");
  });
});
