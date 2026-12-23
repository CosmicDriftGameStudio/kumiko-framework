// What the rebuild of an entity's own read table keeps: deletion state, rows its extension wrote,
// and the search key. Where it cannot keep a row, it refuses and names the reason.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { resetBlindIndexKeyForTests, seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { v5 as uuidv5 } from "uuid";
import * as z from "zod";
import {
  computeBlindIndex,
  configureBlindIndexKey,
  decodeBlindIndexKey,
} from "../../crypto/index.ts";
import type { DbTx } from "../../db/connection.ts";
import { assertNoUnreachableLiveRows } from "../../db/queries/shadow-swap.ts";
import { asRawClient, upsertByPk } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { brandWritable } from "../../db/table-introspection.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import type { StoredEvent } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { entityWriter, pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin, otherTenant } = TestUsers;
type Source = { readonly tenantId: string; readonly aggregateId: string };

const itemEntity = createEntity({
  name: "item",
  table: "read_entity_rebuild_items",
  fields: { name: plainText },
  softDelete: true,
});
const parentEntity = createEntity({
  name: "parent",
  table: "read_entity_rebuild_parents",
  fields: { name: plainText },
});
const childOf = (onDelete: string) =>
  createEntity({
    name: `child-${onDelete}`,
    table: `read_entity_rebuild_children_${onDelete}`,
    fields: { parentId: createTextField({ personal: false, reason: "test_fixture" }) },
  });
const cascadeChildEntity = childOf("cascade");
const setNullChildEntity = childOf("setnull");
const personEntity = createEntity({
  name: "person",
  table: "read_entity_rebuild_persons",
  fields: { email: createTextField({ required: true, personal: "self", find: "exact" }) },
});
const viewOf = (runs: string) =>
  createEntity({
    name: `${runs}-view`,
    table: `read_entity_rebuild_${runs}_views`,
    fields: { status: plainText },
  });
const runViewEntity = viewOf("run");
const saltedViewEntity = viewOf("salted");

// The run id alone does not name a row: two tenants can record the same run.
const saltedRowId = ({ tenantId, aggregateId }: Source): string =>
  uuidv5(`${tenantId}|${aggregateId}`, "9b2c6f0e-5d1a-4e83-a7b4-3c8d2e1f0a96");

const RUN_MARKED = "rebuilt:event:run-marked";
const appliedTimes = new Map<string, number>();

// Applying the same event again leaves the row unchanged, as a lagging consumer requires.
const upsertView =
  (entity: typeof runViewEntity, rowIdOf: (source: Source) => string) =>
  async (event: StoredEvent, tx: DbTx): Promise<void> => {
    appliedTimes.set(event.id, (appliedTimes.get(event.id) ?? 0) + 1);
    const { status } = z.object({ status: z.string() }).parse(event.payload);
    const { tenantId, version, createdAt: insertedAt, createdBy: insertedById } = event;
    await upsertByPk(
      tx,
      brandWritable(buildEntityTable(entity)),
      { id: rowIdOf(event), tenantId, version, insertedAt, insertedById, status },
      { status, version },
    );
  };
const applyRun = upsertView(runViewEntity, ({ aggregateId }) => aggregateId);

const feature = defineFeature("rebuilt", (r) => {
  r.entity(itemEntity);
  const access = { access: { roles: admin.roles } };
  r.crud(parentEntity, { write: access, read: access });
  r.entity(personEntity);
  for (const [child, onDelete] of [
    [cascadeChildEntity, "cascade"],
    [setNullChildEntity, "setNull"],
  ] as const) {
    r.entity(child);
    r.relation({
      entity: "parent",
      name: `${onDelete}Children`,
      type: "hasMany",
      target: `${child.name}`,
      foreignKey: "parentId",
      onDelete,
    });
  }

  r.entity(runViewEntity);
  r.entity(saltedViewEntity);
  r.defineEvent("run-marked", z.object({ status: z.string() }), { piiFields: "none" });
  r.extendEntityProjection("run-view", { sources: ["run"], apply: { [RUN_MARKED]: applyRun } });
  r.multiStreamProjection({ name: "run-live", apply: { [RUN_MARKED]: applyRun } });
  r.extendEntityProjection("salted-view", {
    sources: ["salted-run"],
    rowIdOf: saltedRowId,
    apply: { [RUN_MARKED]: upsertView(saltedViewEntity, saltedRowId) },
  });
});

const stage = pipelineStage({ features: [feature] });
const rebuild = (entity: string) => stage.rebuild(`rebuilt:projection:${entity}-entity`);
const mark = (aggregateType: string, event: Parameters<typeof stage.append>[1]) =>
  stage.append(RUN_MARKED, { aggregateType, payload: { status: "queued" }, ...event });

describe("deletion state", () => {
  const items = entityWriter(stage, itemEntity);
  const parents = entityWriter(stage, parentEntity);

  test("a deleted row and a restored row stay exactly as they were", async () => {
    const deleted = await items.create({ name: "deleted" });
    const restored = await items.create({ name: "restored" });
    await items.delete(deleted);
    await items.delete(restored);
    await items.restore(restored);
    const before = await stage.rows(items.table);
    expect(before).toHaveLength(2);
    expect(await stage.rows(items.table, { id: deleted })).toMatchObject([{ isDeleted: true }]);
    expect(await stage.rows(items.table, { id: restored })).toMatchObject([
      { isDeleted: false, deletedAt: null },
    ]);

    expect((await rebuild("item")).eventsProcessed).toBe(5);

    expect(await stage.rows(items.table)).toEqual(before);
  });

  test("a child deleted with its parent stays gone, a detached child stays detached", async () => {
    const cascaded = entityWriter(stage, cascadeChildEntity);
    const orphaned = entityWriter(stage, setNullChildEntity);
    const parentId = await parents.create({ name: "parent" });
    await cascaded.create({ parentId });
    await orphaned.create({ parentId });
    expect(await stage.rows(cascaded.table)).toMatchObject([{ parentId }]);
    expect(await stage.rows(orphaned.table)).toMatchObject([{ parentId }]);

    await stage.stack.http.writeOk("rebuilt:write:parent:delete", { id: parentId }, admin);
    const orphans = await stage.rows(orphaned.table);
    expect(orphans).toMatchObject([{ parentId: null }]);
    expect(await stage.rows(cascaded.table)).toEqual([]);

    await rebuild("child-cascade");
    await rebuild("child-setnull");

    expect(await stage.rows(cascaded.table)).toEqual([]);
    expect(await stage.rows(orphaned.table)).toEqual(orphans);
  });
});

describe("rows written by an extension of the entity's projection", () => {
  const runViews = () => stage.rows(buildEntityTable(runViewEntity));
  const saltedTable = buildEntityTable(saltedViewEntity);
  const saltedViews = async () =>
    (await stage.rows(saltedTable)).map(({ id, tenantId, status, version }) => ({
      id,
      tenantId,
      status,
      version,
    }));
  const plantSaltedView = (id: string, tenantId: string) =>
    seedRow(
      stage.db,
      brandWritable(saltedTable),
      { id, tenantId, version: 1, status: "queued" },
      { projectionOnly: "fixture plants a projection row without its event" },
    );

  // Extension streams are not applied live: the rows are planted as an earlier rebuild left them.
  async function runOfBothTenants(): Promise<string> {
    const aggregateId = generateId();
    for (const { tenantId } of [admin, otherTenant]) {
      await mark("salted-run", { aggregateId, tenantId });
      await plantSaltedView(saltedRowId({ tenantId, aggregateId }), tenantId);
    }
    return aggregateId;
  }

  test("the extension's own consumer applies replayed events again without a change", async () => {
    appliedTimes.clear();
    const aggregateId = generateId();
    await mark("run", { aggregateId });
    await mark("run", { aggregateId, expectedVersion: 1, payload: { status: "done" } });
    await mark("run", {});

    await rebuild("run-view");
    const rebuilt = await runViews();
    expect(rebuilt.map(({ status }) => status).toSorted()).toEqual(["done", "queued"]);
    expect([...appliedTimes.values()]).toEqual([1, 1, 1]);

    await drainEventConsumers(stage.stack, ["rebuilt:projection:run-live"]);

    expect([...appliedTimes.values()]).toEqual([2, 2, 2]);
    expect(await runViews()).toEqual(rebuilt);
  });

  test("rows under a derived id survive, even when two tenants share a run id", async () => {
    const aggregateId = await runOfBothTenants();
    const before = await saltedViews();
    expect(before.map(({ id }) => String(id)).toSorted()).toEqual(
      [admin, otherTenant].map(({ tenantId }) => saltedRowId({ tenantId, aggregateId })).toSorted(),
    );

    expect((await rebuild("salted-view")).eventsProcessed).toBe(2);

    expect(await saltedViews()).toEqual(before);
  });

  test.each([
    ["a random id", () => generateId()],
    ["the raw run id instead of the derived one", (runId: string) => runId],
  ])("a live row under %s has no event and aborts the rebuild", async (_name, ghostIdOf) => {
    await plantSaltedView(ghostIdOf(await runOfBothTenants()), admin.tenantId);
    const before = await saltedViews();
    expect(before).toHaveLength(3);

    await expect(rebuild("salted-view")).rejects.toThrow(
      /live rows in ".*" have no\s+event in the projection's source streams/,
    );

    expect(await saltedViews()).toEqual(before);
  });

  test("a live row is found on every page of the source streams", async () => {
    for (let run = 0; run < 4; run++) await runOfBothTenants();

    // 8 streams in batches of 3: a skipped page would report its rows as having no event.
    await stage.db.begin((tx: DbTx) =>
      assertNoUnreachableLiveRows(
        tx,
        "rebuilt:projection:salted-view-entity",
        "read_entity_rebuild_salted_views",
        ["salted-run"],
        { "salted-run": saltedRowId },
        3,
      ),
    );

    expect(await saltedViews()).toHaveLength(8);
  });
});

describe("search key column", () => {
  const keyOf = (byte: number) => Buffer.alloc(32, byte).toString("base64");
  const email = "marc@example.com";
  const searchKey = computeBlindIndex(decodeBlindIndexKey(keyOf(9)), email);
  const persons = entityWriter(stage, personEntity);
  const storedPersons = async () => [
    ...(await asRawClient(stage.db).unsafe("SELECT * FROM read_entity_rebuild_persons")),
  ];

  beforeEach(() => configureBlindIndexKey(keyOf(9)));
  afterEach(() => resetBlindIndexKeyForTests());

  test.each([
    ["no key", () => {}, /KUMIKO_BLIND_INDEX_KEY/],
    ["another key", () => configureBlindIndexKey(keyOf(7)), /differs from the replayed one/],
  ])("a rebuild with %s refuses instead of losing the search keys", async (...row) => {
    const [, configureKey, reason] = row;
    await persons.create({ email });
    const before = await storedPersons();
    expect(before).toMatchObject([{ email_bidx: searchKey }]);

    resetBlindIndexKeyForTests();
    configureKey();
    await expect(rebuild("person")).rejects.toThrow(reason);

    expect(await storedPersons()).toEqual(before);
  });

  test.each([
    ["the key recomputes the search keys", () => {}, searchKey],
    ["no key leaves a table without search keys as it is", resetBlindIndexKeyForTests, null],
  ])("a rebuild with %s", async (_name, prepareKey, expected) => {
    prepareKey();
    await persons.create({ email });
    const before = await storedPersons();
    expect(before).toMatchObject([{ email_bidx: expected }]);

    await rebuild("person");

    expect(await storedPersons()).toEqual(before);
  });
});
