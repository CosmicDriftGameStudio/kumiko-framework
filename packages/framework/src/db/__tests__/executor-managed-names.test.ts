import { describe, expect, test } from "bun:test";
import { createEntity, createTextField } from "../../engine/index.ts";
import { archivedStreamsTable } from "../../event-store/archive.ts";
import { eventsTable } from "../../event-store/events-schema.ts";
import { snapshotsTable } from "../../event-store/snapshot.ts";
import { table, text, uuid } from "../dialect.ts";
import type { EntityTableMeta } from "../entity-table-meta.ts";
import {
  executorManagedWriteDenied,
  isEntitySourcedTable,
  isExecutorManagedTable,
} from "../executor-managed-tables.ts";
import { buildEntityTable } from "../table-builder.ts";
import { brandWritable, tableNameOf } from "../table-introspection.ts";

describe("event-store tables are executor-managed", () => {
  test.each([
    ["kumiko_events", eventsTable],
    ["kumiko_snapshots", snapshotsTable],
    ["kumiko_archived_streams", archivedStreamsTable],
  ])("%s refuses a write from a runner without the capability", (_name, eventStoreTable) => {
    expect(isExecutorManagedTable(eventStoreTable)).toBe(true);
    const denied = executorManagedWriteDenied({}, eventStoreTable, "deleteMany");
    expect(denied?.message).toContain("deleteMany");
  });
});

describe("a second table object with the same physical name", () => {
  const entity = createEntity({
    name: "aliasProbe",
    fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
  });
  const built = buildEntityTable(entity);
  const erasedName: string = tableNameOf(built);
  const alias = table(erasedName, { id: uuid("id").primaryKey(), title: text("title") });

  test("is executor-managed and entity-sourced like the original", () => {
    expect(isExecutorManagedTable(alias)).toBe(true);
    expect(isEntitySourcedTable(alias)).toBe(true);
    expect(executorManagedWriteDenied({}, alias, "updateMany")).toBeDefined();
  });

  test("a bare unmanaged meta with the same name is not locked by the process-wide name set", () => {
    const bareMeta = brandWritable<EntityTableMeta>({
      source: "unmanaged",
      tableName: erasedName,
      indexes: [],
      columns: [{ name: "id", pgType: "uuid", notNull: true, primaryKey: true }],
    });
    expect(isExecutorManagedTable(bareMeta)).toBe(false);
    expect(isEntitySourcedTable(bareMeta)).toBe(false);
  });

  test("a table with an unrelated name stays writable", () => {
    const unrelated = table("alias_probe_unrelated", { id: uuid("id").primaryKey() });
    expect(isExecutorManagedTable(unrelated)).toBe(false);
  });
});
