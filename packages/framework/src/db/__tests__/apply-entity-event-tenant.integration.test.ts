// The tenant of the row that applyEntityEvent writes for a created event: the payload's tenantId
// when it carries one (an operator seeding another tenant), else the tenant of the event.

import { expect, test } from "bun:test";
import { createEntity } from "../../engine/index.ts";
import type { StoredEvent } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { applyEntityEvent } from "../apply-entity-event.ts";
import { withExecutorManagedWrites } from "../tenant-db.ts";
import { dbStage, entityStore, requiredText } from "./db-stage.ts";

const { admin: operator, otherTenant: target } = TestUsers;
const entity = createEntity({ name: "applyTenant", fields: { label: requiredText } });
const stage = dbStage({ applicationRole: false, entities: [entity] });
const store = entityStore(stage, entity);

const created = (payload: Record<string, unknown>): StoredEvent => ({
  id: "evt-1",
  aggregateId: "33333333-3333-3333-3333-333333333333",
  aggregateType: "applyTenant",
  tenantId: operator.tenantId,
  version: 1,
  type: "applyTenant.created",
  eventVersion: 1,
  payload: { label: "row", ...payload },
  metadata: { userId: "u-1" },
  createdAt: Temporal.Instant.from("2026-04-27T00:00:00Z"),
  createdBy: "u-1",
});
const apply = (event: StoredEvent) =>
  applyEntityEvent(event, store.table, entity, withExecutorManagedWrites(stage.unscopedDb));

test.each([
  ["falls back to the event's tenant", {}, operator.tenantId],
  ["is the payload's tenant", { tenantId: target.tenantId }, target.tenantId],
])("the row's tenant %s", async (_case, payload, tenantId) => {
  expect(await apply(created(payload))).toMatchObject({ kind: "applied" });
  expect(await store.rows()).toMatchObject([{ label: "row", tenantId }]);
});

// A silent fallback would put a row that was meant for some other tenant into the operator's.
test.each([[""], [null]])("a payload tenantId of %p is refused, not replaced", async (tenantId) => {
  await expect(apply(created({ tenantId }))).rejects.toThrow(/payload\.tenantId set but invalid/);
  expect(await store.rows()).toEqual([]);
});

test("id, version and creator come from the event, never from the payload", async () => {
  const event = created({
    id: "00000000-0000-0000-0000-000000000000",
    version: 999,
    insertedById: "fake-user",
  });
  expect(await apply(event)).toMatchObject({ kind: "applied" });
  expect(await store.rows()).toMatchObject([
    { id: event.aggregateId, version: event.version, insertedById: event.createdBy, label: "row" },
  ]);
});
