// The soft-delete cleanup job reads the per-tenant grace period through the real config
// path (config:write:set + createConfigResolver), not a mocked resolver.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityListHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { runSeedWritesAt, SEED_MODE_ENV } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { waitFor, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigAccessorFactory, createConfigFeature } from "../feature.ts";
import { createConfigResolver } from "../resolver.ts";
import { configValuesTable } from "../table.ts";

const GRACE_DAYS_KEY = "soft-delete:config:grace-days";
const CLEANUP_JOB = "soft-delete:job:cleanup";

const thingEntity = createEntity({
  name: "thing",
  table: "sdgd_things",
  softDelete: true,
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
});
const thingTable = buildEntityTable(thingEntity);

const feature = defineFeature("sdgd", (r) => {
  r.entity(thingEntity);
  r.writeHandler(defineEntityCreateHandler("thing", thingEntity, { access: { roles: ["Admin"] } }));
  r.writeHandler(defineEntityDeleteHandler("thing", thingEntity, { access: { roles: ["Admin"] } }));
  r.queryHandler(defineEntityListHandler("thing", thingEntity, { access: { roles: ["Admin"] } }));
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createConfigFeature(), feature],
    extraContext: (deps) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
      };
    },
    jobs: {
      consumerLane: "worker",
      getActiveTenantIds: async () => [TestUsers.admin.tenantId, TestUsers.otherTenant.tenantId],
    },
  });
  await unsafePushTables(stack.db, { configValuesTable });
  await unsafeCreateEntityTable(stack.db, thingEntity, "thing");
});

afterAll(async () => {
  await stack.cleanup();
});

async function createDeletedThing(user: typeof TestUsers.admin, ageDays: number): Promise<string> {
  const deletedAt = getTemporal()
    .Now.instant()
    .subtract({ hours: ageDays * 24 });
  return withEnv({ [SEED_MODE_ENV]: "1" }, () =>
    runSeedWritesAt(deletedAt, async () => {
      const created = await stack.http.writeOk<{ id: string }>(
        "sdgd:write:thing:create",
        { label: "x" },
        user,
      );
      await stack.http.writeOk("sdgd:write:thing:delete", { id: created.id }, user);
      return created.id;
    }),
  );
}

describe("soft-delete cleanup honours the per-tenant grace days", () => {
  test("a tenant override shorter than the default purges its 10-day-old row; a tenant without override keeps its row", async () => {
    await stack.http.writeOk(
      "config:write:set",
      { key: GRACE_DAYS_KEY, value: 7 },
      TestUsers.systemAdmin,
    );
    const ownId = await createDeletedThing(TestUsers.admin, 10);
    const otherId = await createDeletedThing(TestUsers.otherTenant, 10);
    const jobRunner = stack.jobRunner;
    if (!jobRunner) throw new Error("setupTestStack({ jobs }) did not wire a jobRunner");

    await jobRunner.dispatch(CLEANUP_JOB, {});

    await waitFor(async () => {
      expect(await selectMany(stack.db, thingTable, { id: ownId })).toHaveLength(0);
    });
    expect(await selectMany(stack.db, thingTable, { id: otherId })).toHaveLength(1);
  });
});

describe("the trash list reports the tenant's grace days", () => {
  type TrashList = { rows: unknown[]; retentionDays?: number };

  test("a tenant override is returned with the onlyDeleted list, the default for a tenant without one, nothing for the live list", async () => {
    await stack.http.writeOk(
      "config:write:set",
      { key: GRACE_DAYS_KEY, value: 14 },
      TestUsers.systemAdmin,
    );

    const trash = await stack.http.queryOk<TrashList>(
      "sdgd:query:thing:list",
      { onlyDeleted: true },
      TestUsers.admin,
    );
    expect(trash.retentionDays).toBe(14);
    const otherTrash = await stack.http.queryOk<TrashList>(
      "sdgd:query:thing:list",
      { onlyDeleted: true },
      TestUsers.otherTenant,
    );
    expect(otherTrash.retentionDays).toBe(30);
    const live = await stack.http.queryOk<TrashList>("sdgd:query:thing:list", {}, TestUsers.admin);
    expect(live.retentionDays).toBeUndefined();
  });
});
