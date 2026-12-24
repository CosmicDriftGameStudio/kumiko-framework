import { beforeEach, describe, expect, test } from "bun:test";
import { buildEntityTable, selectMany, table, text, uuid } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { resetTestTables } from "../db-cleanup.ts";
import { seedRowsViaEventStore, seedRowViaEventStore } from "../event-store-writes.ts";
import { deleteRows, seedRow, seedRows, updateRows } from "../seed.ts";
import { storedEvents } from "../suite-stage.ts";
import { setupTestStackForSuite } from "../test-stack-for-suite.ts";

const gadgetEntity = createEntity({
  name: "seed-gadget",
  table: "read_seed_via_es_gadgets",
  fields: {
    label: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const gadgetTable = buildEntityTable(gadgetEntity);
const plainTable = table("store_seed_via_es_plain", {
  id: uuid("id").primaryKey(),
  label: text("label"),
});
const feature = defineFeature("seedviaes", (r) => {
  r.entity(gadgetEntity);
});

const tenantId = "00000000-0000-4000-8000-00000000a001";
const id = "00000000-0000-4000-8000-00000000b001";
const secondId = "00000000-0000-4000-8000-00000000b002";

const stack = setupTestStackForSuite(() => ({ features: [feature] }));
beforeEach(() => resetTestTables(stack.db, [gadgetTable, eventsTable]));

const gadgets = () => selectMany<Record<string, unknown>>(stack.db, gadgetTable, {});
const events = (aggregateId = id) => storedEvents(stack.db, { aggregateId });

describe("seeding through the event store", () => {
  test("seedRowViaEventStore writes the created event on the row's tenant and projects the row", async () => {
    await seedRowViaEventStore(stack.db, gadgetTable, { id, tenantId, label: "first" });
    expect(await gadgets()).toMatchObject([{ id, tenantId, label: "first", version: 1 }]);
    expect(await events()).toMatchObject([{ type: "seed-gadget.created", tenantId }]);
  });

  test("seedRowsViaEventStore gives every row its own event stream and projects all rows", async () => {
    await seedRowsViaEventStore(stack.db, gadgetTable, [
      { id, tenantId, label: "first" },
      { id: secondId, tenantId, label: "second" },
    ]);
    expect((await gadgets()).map((row) => row["label"]).sort()).toEqual(["first", "second"]);
    expect(await events()).toMatchObject([{ type: "seed-gadget.created" }]);
    expect(await events(secondId)).toMatchObject([{ type: "seed-gadget.created" }]);
  });

  test("throws for a table that is not an event-sourced entity table", async () => {
    await expect(seedRowViaEventStore(stack.db, plainTable, { label: "x" })).rejects.toThrow(
      /not an event-sourced entity table/,
    );
  });

  test.each([
    {
      why: "a non-string id instead of minting a new one",
      row: { id: 7, label: "x" },
      failure: /id must be a string/,
    },
    {
      why: "a system column instead of writing it into the created event",
      row: { id, label: "x", isDeleted: true },
      failure: /isDeleted not entity fields/,
    },
  ])("throws for $why", async ({ row, failure }) => {
    await expect(seedRowViaEventStore(stack.db, gadgetTable, row)).rejects.toThrow(failure);
  });

  test("throws when the executor rejects the row", async () => {
    await seedRowViaEventStore(stack.db, gadgetTable, { id, label: "first" });
    await expect(
      seedRowViaEventStore(stack.db, gadgetTable, { id, label: "again" }),
    ).rejects.toThrow(/seed seed-gadget failed: version_conflict/);
  });
});

describe("direct writes on an event-sourced entity table", () => {
  type Options = { readonly projectionOnly: string };
  const row = { id: secondId, label: "x" };
  const change = { label: "after" };
  beforeEach(() =>
    seedRow(
      stack.db,
      gadgetTable,
      { id, tenantId, label: "before" },
      { projectionOnly: "legacy row without an event" },
    ),
  );

  test.each([
    {
      replacement: "seedRowViaEventStore",
      write: (options?: Options) => seedRow(stack.db, gadgetTable, row, options),
    },
    {
      replacement: "seedRowsViaEventStore",
      write: (options?: Options) => seedRows(stack.db, gadgetTable, [row], options),
    },
    {
      replacement: "updateRowViaEventStore",
      write: (options?: Options) => updateRows(stack.db, gadgetTable, change, { id }, options),
    },
    {
      replacement: "deleteRowViaEventStore",
      write: (options?: Options) => deleteRows(stack.db, gadgetTable, { id }, options),
    },
  ])("without a reason throw, point to $replacement and write nothing", async (direct) => {
    const pointer = new RegExp(`use ${direct.replacement}`);
    expect(() => direct.write()).toThrow(pointer);
    expect(() => direct.write({ projectionOnly: " " })).toThrow(pointer);
    expect(await gadgets()).toMatchObject([{ id, label: "before" }]);
  });

  test("projectionOnly with a reason changes the projection alone, on purpose", async () => {
    const options = { projectionOnly: "drift scenario" };
    expect(await gadgets()).toMatchObject([{ id, label: "before" }]);
    await updateRows(stack.db, gadgetTable, { label: "drifted" }, { id }, options);
    expect(await gadgets()).toMatchObject([{ id, label: "drifted" }]);
    expect(await deleteRows(stack.db, gadgetTable, { id }, options)).toBe(1);
    expect(await gadgets()).toEqual([]);
    expect(await events()).toEqual([]);
  });
});
