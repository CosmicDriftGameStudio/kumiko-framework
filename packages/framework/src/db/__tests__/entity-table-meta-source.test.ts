import { describe, expect, test } from "bun:test";
import { createEntity, createTextField } from "../../engine/index.ts";
import { defineUnmanagedTable, deriveEntityTableMeta } from "../entity-table-meta.ts";
import { diffSnapshots, snapshotFromMetas } from "../migrate-generator.ts";
import { idColumn, requiredText } from "./unit-stage.ts";

// "managed" tables may be dropped and rebuilt from events. A store that is written directly has
// no events, so calling it managed would wipe live data on a destructive column change.

const unmanaged = { source: "unmanaged" } as const;

describe("the source option of deriveEntityTableMeta", () => {
  const entity = createEntity({
    name: "source-probe",
    table: "source-probe",
    fields: {
      userId: requiredText,
      ip: createTextField({ personal: { of: "userId" }, find: "none" }),
    },
  });

  test("defaults to managed; unmanaged changes nothing else", () => {
    const managedMeta = deriveEntityTableMeta(entity);
    const unmanagedMeta = deriveEntityTableMeta(entity, unmanaged);

    expect(managedMeta.source).toBe("managed");
    expect(unmanagedMeta.source).toBe("unmanaged");
    expect(unmanagedMeta.columns).toEqual(managedMeta.columns);
    expect(unmanagedMeta.indexes).toEqual(managedMeta.indexes);
    expect(managedMeta.piiSubjectFields).toEqual(["ip"]);
    expect(unmanagedMeta.piiSubjectFields).toEqual(["ip"]);
  });

  test("flipping an existing table to unmanaged needs no migration", () => {
    const diff = diffSnapshots(
      snapshotFromMetas([deriveEntityTableMeta(entity)]),
      snapshotFromMetas([deriveEntityTableMeta(entity, unmanaged)]),
    );
    expect(diff.newTables).toEqual([]);
    expect(diff.droppedTables).toEqual([]);
    expect(diff.changedTables).toEqual([]);
  });
});

describe("reserved names of unmanaged tables", () => {
  const derive = (table?: string) =>
    deriveEntityTableMeta(
      createEntity({ name: "source-probe", table, fields: { userId: requiredText } }),
      unmanaged,
    );

  test.each([
    ["an entity with a read_ table", () => derive("read_source_probe")],
    ["an entity with the default table name", () => derive()],
    [
      "defineUnmanagedTable",
      () => defineUnmanagedTable({ tableName: "read_oops", columns: [idColumn] }),
    ],
  ])("the read_ prefix is rejected: %s", (_name, define) => {
    expect(define).toThrow(/the "read_" prefix is reserved/);
  });

  test.each([
    "kumiko_events",
    "kumiko_snapshots",
    "kumiko_archived_streams",
    "kumiko_pending_rebuilds",
    "kumiko_app_cache",
    "_kumiko_migrations",
  ])("the framework name %s is rejected", (tableName) => {
    expect(() => defineUnmanagedTable({ tableName, columns: [idColumn] })).toThrow(
      /reserved for framework tables/,
    );
  });
});

// Forgetting a subject accepts only a uuid, so data keyed on a serial id could never be erased.
describe("personal data keyed on the record of an unmanaged store", () => {
  const ownBody = { body: createTextField({ personal: { of: "id" }, find: "none" }) };

  test("throws with a serial id, naming entity and field", () => {
    const entity = createEntity({
      name: "x",
      table: "store_serial_record_owned",
      idType: "serial",
      fields: ownBody,
    });
    expect(() => deriveEntityTableMeta(entity, unmanaged)).toThrow(/"x".*"body".*recordOwned/);
  });

  test('throws with a serial id for whenAbsent "self", which keys ownerless rows on it', () => {
    const entity = createEntity({
      name: "x",
      table: "store_serial_when_absent_self",
      idType: "serial",
      fields: {
        ownerId: createTextField({ personal: "ref" }),
        body: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
      },
    });
    expect(() => deriveEntityTableMeta(entity, unmanaged)).toThrow(
      /"x".*"body".*whenAbsent: "self"/,
    );
  });

  test("derives with a uuid id", () => {
    const entity = createEntity({ name: "x", table: "store_uuid_record_owned", fields: ownBody });
    expect(() => deriveEntityTableMeta(entity, unmanaged)).not.toThrow();
  });
});
