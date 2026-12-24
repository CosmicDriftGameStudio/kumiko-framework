import { describe, expect, test } from "bun:test";
import { createEntity } from "../../engine/index.ts";
import { archivedStreamsTable } from "../../event-store/archive.ts";
import { eventsTable } from "../../event-store/events-schema.ts";
import { snapshotsTable } from "../../event-store/snapshot.ts";
import { table, text, uuid } from "../dialect.ts";
import {
  executorManagedEntitySourceOf,
  executorManagedWriteDenied,
  isEntitySourcedTable,
  isExecutorManagedTable,
} from "../executor-managed-tables.ts";
import { buildEntityTable } from "../table-builder.ts";
import { requireEntityTableMeta, tableNameOf } from "../table-introspection.ts";
import { requiredText, tableMeta } from "./unit-stage.ts";

const entity = createEntity({ name: "aliasProbe", fields: { title: requiredText } });
const built = buildEntityTable(entity);
const physicalName: string = tableNameOf(built);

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
  const alias = table(physicalName, { id: uuid("id").primaryKey(), title: text("title") });

  test("is executor-managed and entity-sourced like the original", () => {
    expect(isExecutorManagedTable(alias)).toBe(true);
    expect(isEntitySourcedTable(alias)).toBe(true);
    expect(executorManagedWriteDenied({}, alias, "updateMany")?.message).toContain("updateMany");
  });

  test("a bare unmanaged meta is not locked by the process-wide name set", () => {
    const bareMeta = tableMeta(physicalName);
    expect(isExecutorManagedTable(bareMeta)).toBe(false);
    expect(isEntitySourcedTable(bareMeta)).toBe(false);
  });

  test("a table with an unrelated name stays writable", () => {
    const unrelated = table("alias_probe_unrelated", { id: uuid("id").primaryKey() });
    expect(isExecutorManagedTable(unrelated)).toBe(false);
  });
});

test("the entity source resolves from the table and from its meta", () => {
  const meta = requireEntityTableMeta(built, "test");
  expect(executorManagedEntitySourceOf(built)?.entityName).toBe("aliasProbe");
  expect(executorManagedEntitySourceOf(meta)?.entityName).toBe("aliasProbe");
});
