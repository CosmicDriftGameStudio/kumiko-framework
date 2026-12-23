// Which tenant's stream a write goes to: the caller's own, SYSTEM for tenant-independent entities,
// or another tenant's stream named through `streamTenantId`.

import { describe, expect, test } from "bun:test";
import { createEntity } from "../../engine/index.ts";
import { SYSTEM_TENANT_ID } from "../../engine/types/identifiers.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { createTenantDb } from "../tenant-db.ts";
import { dbStage, entityStore, refused, requiredText, tenantDbOf, written } from "./db-stage.ts";

const fields = { name: requiredText };
const noteEntity = createEntity({ name: "streamNote", fields });
const systemEntity = createEntity({ name: "streamSystem", systemStream: true, fields });
const globalEntity = createEntity({
  name: "streamGlobal",
  tenancy: "global",
  systemStream: true,
  fields,
});

const stage = dbStage({ entities: [noteEntity, systemEntity, globalEntity] });
const notes = entityStore(stage, noteEntity);

const { admin, otherTenant: owner, systemAdmin: operator } = TestUsers;
const third = { tenantId: testTenantId(3) };
const skipOptimisticLock = true;

const systemDb = () =>
  createTenantDb({
    db: stage.db,
    tenantId: operator.tenantId,
    mode: "system",
    reason: "test writes streams for a tenant other than the row's tenant",
  });
const adminDb = () => tenantDbOf(stage.db, admin);
const ownerDb = () => tenantDbOf(stage.db, owner);
const thirdDb = () => tenantDbOf(stage.db, third);

const created = { type: "streamNote.created", tenantId: owner.tenantId, createdBy: owner.id };

describe("streamTenantId", () => {
  test.each([
    ["a system-mode db", systemDb],
    ["a tenant-mode db bound to the stream tenant", ownerDb],
  ])("%s updates the row's stream with the operator as actor", async (_, db) => {
    const id = await notes.add({ name: "before" }, owner);

    await written(
      notes
        .as(operator, db())
        .update(
          { id, changes: { name: "after" } },
          { skipOptimisticLock, streamTenantId: owner.tenantId },
        ),
    );

    expect(await notes.events()).toMatchObject([
      created,
      { type: "streamNote.updated", tenantId: owner.tenantId, createdBy: operator.id },
    ]);
  });

  test.each([
    ["naming another tenant than the row's", systemDb, third.tenantId, "access_denied"],
    ["through a db of another tenant, which cannot see it", thirdDb, owner.tenantId, "not_found"],
  ])("an update %s is refused and writes nothing", async (_, db, streamTenantId, code) => {
    const id = await notes.add({ name: "before" }, owner);

    const update = notes
      .as(operator, db())
      .update({ id, changes: { name: "nope" } }, { skipOptimisticLock, streamTenantId });

    expect((await refused(update)).code).toBe(code);
    expect(await notes.events()).toMatchObject([created]);
  });

  test("a create on a system-mode db lands in the target tenant", async () => {
    const { id } = await written(
      notes
        .as(operator, systemDb())
        .create({ name: "into-owner" }, { streamTenantId: owner.tenantId }),
    );

    expect(await notes.events()).toMatchObject([
      { aggregateId: id, tenantId: owner.tenantId, createdBy: operator.id },
    ]);
    expect(await notes.rows()).toMatchObject([{ id, tenantId: owner.tenantId }]);
  });

  test.each([
    ["by the operator on a db of a third tenant", operator, thirdDb, owner.tenantId, {}],
    ["by the owner for a third tenant", owner, ownerDb, third.tenantId, {}],
    ["with another tenantId in the payload", operator, systemDb, owner.tenantId, third],
  ])("a create %s is refused and writes nothing", async (_, user, db, streamTenantId, extra) => {
    const create = notes.as(user, db()).create({ name: "nope", ...extra }, { streamTenantId });

    expect((await refused(create)).code).toBe("access_denied");
    expect(await notes.events()).toEqual([]);
    expect(await notes.rows()).toEqual([]);
  });
});

describe("without streamTenantId", () => {
  // Addressing the caller's tenant would read stream version 0 and end in a version conflict. The
  // policy of a tenant table refuses a systemStream row from a tenant, hence the system-mode db.
  test.each([
    ["systemStream", systemEntity, systemDb, SYSTEM_TENANT_ID],
    ["global", globalEntity, adminDb, SYSTEM_TENANT_ID],
    ["tenant", noteEntity, adminDb, testTenantId(1)],
  ])("create and update of a %s entity share one stream", async (_, entity, db, tenantId) => {
    const store = entityStore(stage, entity);
    const writes = store.as(admin, db());
    const { id } = await written(writes.create({ name: "a" }));
    await written(writes.update({ id, changes: { name: "b" } }, { skipOptimisticLock }));

    expect(await store.events()).toMatchObject([
      { type: `${entity.name}.created`, aggregateId: id, tenantId },
      { type: `${entity.name}.updated`, aggregateId: id, tenantId },
    ]);
  });

  test.each([
    ["tenant", noteEntity, /tenant of the stream/],
    ["global", globalEntity, /tenantId must be SYSTEM_TENANT_ID or omitted/],
  ])("a foreign tenantId in the values of a %s entity is denied", async (_, entity, message) => {
    const store = entityStore(stage, entity);
    const id = await store.add({ name: "a" });
    const before = await store.rows();
    const foreign = { tenantId: owner.tenantId };

    const create = store.create({ name: "b", ...foreign });
    await expect(create).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(create).rejects.toThrow(message);
    const update = store.update({ id, changes: foreign }, { skipOptimisticLock });
    await expect(update).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(update).rejects.toThrow(message);

    expect(await store.rows()).toEqual(before);
    expect(await store.events()).toHaveLength(1);
  });
});

test("a key that is neither field nor column is rejected and never reaches an event", async () => {
  await expect(notes.create({ name: "x", bogusKey: "y" })).rejects.toThrow(/bogusKey/);
  const id = await notes.add({ name: "x" });
  await expect(
    notes.update({ id, version: 1, changes: { name: "z", otherBogus: 1 } }),
  ).rejects.toThrow(/otherBogus/);

  expect(await notes.events()).toMatchObject([
    { type: "streamNote.created", tenantId: admin.tenantId, payload: { name: "x" } },
  ]);
});
