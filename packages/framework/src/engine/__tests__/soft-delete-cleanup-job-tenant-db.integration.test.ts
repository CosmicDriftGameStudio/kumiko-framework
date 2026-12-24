// The cleanup of soft-deleted rows through the real job runner, whose database handle sees only
// the tenant of the run.

import { expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  runJob,
  setupTestStackForSuite,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import { entityOverHttp } from "../../__tests__/framework-stage.ts";
import { entityStore, requiredText } from "../../db/__tests__/db-stage.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createEntity, defineFeature } from "../index.ts";
import { SOFT_DELETE_CLEANUP_JOB, SOFT_DELETE_CLEANUP_SYSTEM_JOB } from "../soft-delete-cleanup.ts";

const { admin, otherTenant } = TestUsers;
const EXPIRED = 400;
const FRESH = 1;
const projectionOnly = "a test cannot wait until the grace period is over";

const itemEntity = createEntity({
  name: "item",
  softDelete: true,
  fields: { label: requiredText },
});
// Like the bundled `user` entity: global, yet the table still carries a tenant_id column.
const globalItemEntity = createEntity({
  name: "globalItem",
  tenancy: "global",
  systemStream: true,
  softDelete: true,
  fields: { label: requiredText },
  access: { write: { Admin: "all" } },
});
// Nothing in this stack resolves a retention policy, so its end is unknown to both runs.
const retention = { keepFor: "1d", strategy: "blockDelete" } as const;
const heldItemEntity = createEntity({
  name: "heldItem",
  softDelete: true,
  fields: { label: requiredText },
  retention,
});
const globalHeldItemEntity = createEntity({
  name: "globalHeldItem",
  tenancy: "global",
  systemStream: true,
  softDelete: true,
  fields: { label: requiredText },
  access: { write: { Admin: "all" } },
  retention,
});

const feature = defineFeature("sdcjob", (r) => {
  const access = { roles: ["Admin"] };
  r.crud(itemEntity, { write: { access }, read: { access } });
  r.crud(globalItemEntity, { write: { access }, read: { access } });
  r.crud(heldItemEntity, { write: { access }, read: { access } });
  r.crud(globalHeldItemEntity, { write: { access }, read: { access } });
});

const stack = setupTestStackForSuite(() => ({
  features: [feature],
  jobs: { consumerLane: "worker", getActiveTenantIds: async () => [admin.tenantId] },
}));
emptyStackBeforeEachTest(stack);

const items = entityStore(stack, itemEntity);
const globalItems = entityStore(stack, globalItemEntity);
const stores = {
  item: items,
  "global-item": globalItems,
  "held-item": entityStore(stack, heldItemEntity),
  "global-held-item": entityStore(stack, globalHeldItemEntity),
};

async function addDeleted(entity: keyof typeof stores, days: number, user = admin) {
  const http = entityOverHttp(stack, "sdcjob", entity);
  const { id } = await http.create({ label: "gone" }, user);
  await http.delete(id, user);
  const { table } = stores[entity];
  const deletedAt = Temporal.Now.instant().subtract({ hours: days * 24 });
  await updateRows(stack.db, table, { deletedAt }, { id }, { projectionOnly });
  return id;
}
const left = async (store: (typeof stores)[keyof typeof stores]) =>
  (await store.rows()).map(({ id, isDeleted }) => ({ id, isDeleted }));
const rebuild = (projection: string) =>
  rebuildProjection(`sdcjob:projection:${projection}`, { db: stack.db, registry: stack.registry });

test("the run of a tenant purges its expired rows, not those of another tenant", async () => {
  await addDeleted("item", EXPIRED);
  const foreign = { id: await addDeleted("item", EXPIRED, otherTenant), isDeleted: true };
  await runJob(stack, SOFT_DELETE_CLEANUP_JOB);
  expect(await left(items)).toEqual([foreign]);
  await rebuild("item-entity");
  expect(await left(items)).toEqual([foreign]);
});

test("only the system run purges a global entity, and only its expired rows", async () => {
  await addDeleted("item", EXPIRED);
  const expired = { id: await addDeleted("global-item", EXPIRED), isDeleted: true };
  const fresh = { id: await addDeleted("global-item", FRESH), isDeleted: true };

  await runJob(stack, SOFT_DELETE_CLEANUP_JOB);
  expect(await left(items)).toEqual([]);
  expect((await left(globalItems)).map(({ id }) => id).sort()).toEqual(
    [expired.id, fresh.id].sort(),
  );

  await runJob(stack, SOFT_DELETE_CLEANUP_SYSTEM_JOB);
  expect(await left(globalItems)).toEqual([fresh]);
  await rebuild("global-item-entity");
  expect(await left(globalItems)).toEqual([fresh]);
});

test.each([
  ["a tenant", "item", "held-item", SOFT_DELETE_CLEANUP_JOB],
  ["the system", "global-item", "global-held-item", SOFT_DELETE_CLEANUP_SYSTEM_JOB],
] as const)("the run of %s keeps blockDelete rows", async (_run, free, held, job) => {
  await addDeleted(free, EXPIRED);
  const kept = { id: await addDeleted(held, EXPIRED), isDeleted: true };

  await runJob(stack, job);

  expect(await left(stores[free])).toEqual([]);
  expect(await left(stores[held])).toEqual([kept]);
});
