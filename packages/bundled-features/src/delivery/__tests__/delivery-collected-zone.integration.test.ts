// The settings screen counts the next collection time in the zone the send job counts in, whether
// the tenant has no zone, a broken one or a real one.

import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTzContext, isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import { deleteRows, seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { collectedMailByTenant } from "../collected-mail-schedule.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable } from "../tables.ts";

const tenantId: TenantId = testTenantId(951);
const personId = "00000000-0000-4000-8000-000000000951";
const ZONE_KEY = "tenant:config:timezone";
const resolver = createConfigResolver();
let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
    ],
    extraContext: (deps) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
    }),
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    deliveryAttemptsTable,
  });
  await seedTenant(stack.db, { id: tenantId, key: "zone-acme", name: "Acme" });
});

afterAll(async () => {
  setSystemTime();
  await stack.cleanup();
});

// The zone the job runner gives a job: the tenant's config value if valid, else UTC.
async function zoneOfJob(): Promise<string> {
  const config = createConfigAccessorFactory(
    stack.registry,
    resolver,
  )({ user: { id: personId, tenantId }, db: stack.db, secrets: undefined });
  const zone = await config(ZONE_KEY);
  return typeof zone === "string" && isValidIanaTimeZone(zone) ? zone : "UTC";
}

async function zoneOnScreen(): Promise<string | undefined> {
  const view = await collectedMailByTenant({
    db: stack.db,
    registry: stack.registry,
    configResolver: resolver,
    tz: createTzContext({ tenant: "Asia/Tokyo" }),
    currentTenantId: testTenantId(952),
    userId: personId,
    tenantIds: [tenantId],
    collectingTenantIds: new Set(),
    hours: [9, 15],
  });
  return view.timeZoneByTenant[tenantId];
}

async function setZone(value: string | undefined): Promise<void> {
  await deleteRows(
    stack.db,
    configValuesTable,
    { tenantId, key: ZONE_KEY },
    { projectionOnly: "test resets the time zone of the tenant" },
  );
  if (value === undefined) return;
  await seedRow(
    stack.db,
    configValuesTable,
    {
      id: crypto.randomUUID(),
      tenantId,
      key: ZONE_KEY,
      value: JSON.stringify(value),
      userId: null,
    },
    { projectionOnly: "test gives the tenant a time zone" },
  );
}

describe("the zone of a tenant other than the current one", () => {
  test("a tenant without a zone of its own: screen and job both count in the default of the tenant feature", async () => {
    await setZone(undefined);
    expect(await zoneOfJob()).toBe("Europe/Berlin");
    expect(await zoneOnScreen()).toBe("Europe/Berlin");
  });

  test("a tenant with a broken zone: screen and job both fall back to UTC", async () => {
    await setZone("Mars/Olympus");
    expect(await zoneOfJob()).toBe("UTC");
    expect(await zoneOnScreen()).toBe("UTC");
  });

  test("a tenant with a zone: screen and job count in it", async () => {
    await setZone("Asia/Tokyo");
    expect(await zoneOfJob()).toBe("Asia/Tokyo");
    expect(await zoneOnScreen()).toBe("Asia/Tokyo");
  });
});
