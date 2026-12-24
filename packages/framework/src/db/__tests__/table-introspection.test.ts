import { describe, expect, test } from "bun:test";
import { createEntity } from "../../engine/index.ts";
import type { DbConnection } from "../connection.ts";
import { defineUnmanagedTable, deriveEntityTableMeta } from "../entity-table-meta.ts";
import { resolveConflictColumns } from "../query.ts";
import { columnNamesOf, tableExists } from "../schema-inspection.ts";
import { buildEntityTable, declareSystemRowsReadable } from "../table-builder.ts";
import { extractTableInfo } from "../table-info.ts";
import {
  asEntityTableMeta,
  columnHandleName,
  columnSqlNameOf,
  hasFieldProperty,
  isEntityTableMeta,
  requireEntityTableMeta,
  schemaTableName,
  tableColumnsOf,
  tableNameOf,
} from "../table-introspection.ts";
import { plainText, requiredText } from "./unit-stage.ts";

const note = createEntity({ name: "note", fields: { title: requiredText } });
const tableWithField = (fieldName: string) =>
  buildEntityTable(createEntity({ name: "thing", fields: { [fieldName]: requiredText } }));

describe("isEntityTableMeta", () => {
  test("accepts managed and unmanaged metas", () => {
    const unmanaged = defineUnmanagedTable({ tableName: "store_note", columns: [] });
    expect(isEntityTableMeta(deriveEntityTableMeta(note))).toBe(true);
    expect(isEntityTableMeta(unmanaged)).toBe(true);
  });

  const shape = { tableName: "x", columns: [], indexes: [] };
  test.each([
    ["null", null],
    ["a string", "note"],
    ["a shape without source", shape],
    ["an unknown source", { ...shape, source: "other" }],
    ["a table name that is no string", { ...shape, tableName: 1, source: "managed" }],
  ])("rejects %s", (_name, value) => {
    expect(isEntityTableMeta(value)).toBe(false);
  });
});

describe("asEntityTableMeta / requireEntityTableMeta", () => {
  test("resolves the meta of a built table and of a plain meta", () => {
    const table = buildEntityTable(note);
    expect(asEntityTableMeta(table)?.tableName).toBe(schemaTableName(table));
    const plain = deriveEntityTableMeta(note);
    expect(asEntityTableMeta(plain)).toBe(plain);
  });

  test("returns undefined for foreign values; require throws with the caller label", () => {
    expect(asEntityTableMeta(undefined)).toBeUndefined();
    expect(asEntityTableMeta({ tableName: "x" })).toBeUndefined();
    expect(() => requireEntityTableMeta({}, "myCaller")).toThrow(/myCaller: table carries no/);
  });
});

// Column handles sit on the table under their field name, next to the meta's own keys.
describe("an entity field named like a meta key does not shadow the meta", () => {
  test.each(["source", "columns", "tableName", "indexes"])("field %s", (fieldName) => {
    const table = tableWithField(fieldName);
    const meta = asEntityTableMeta(table);
    expect(meta?.source).toBe("managed");
    expect(meta?.tableName).toBe(schemaTableName(table));
    expect(Array.isArray(meta?.columns)).toBe(true);
    expect(extractTableInfo(table).pgTypeOf("inserted_at")).toBe("timestamptz");
  });

  test("the field itself keeps its column type", () => {
    expect(extractTableInfo(tableWithField("source")).pgTypeOf("source")).toBe("text");
  });

  test("a table without such a field reads the same type", () => {
    expect(extractTableInfo(tableWithField("title")).pgTypeOf("inserted_at")).toBe("timestamptz");
  });

  test("the primary key is still inferred for the conflict target", () => {
    const table = tableWithField("columns");
    expect(resolveConflictColumns(table, extractTableInfo(table), undefined)).toEqual(["id"]);
  });

  test("explicit conflict keys win over the primary key", () => {
    const table = tableWithField("slug");
    expect(resolveConflictColumns(table, extractTableInfo(table), ["slug"])).toEqual(["slug"]);
  });
});

describe("extractTableInfo", () => {
  test("returns the same info for repeated calls on one table", () => {
    const table = buildEntityTable(note);
    const info = extractTableInfo(table);
    expect(extractTableInfo(table)).toBe(info);
    expect(info.columnOf("tenantId")).toBe("tenant_id");
    expect(info.fieldOf("tenant_id")).toBe("tenantId");
  });

  test("a replaced meta gets fresh info", () => {
    const table = buildEntityTable(note);
    const before = extractTableInfo(table);
    declareSystemRowsReadable(table);
    const after = extractTableInfo(table);
    expect(after).not.toBe(before);
    expect(after.columnOf("tenantId")).toBe("tenant_id");
  });

  test("a table without meta throws", () => {
    expect(() => extractTableInfo({})).toThrow(/not a kumiko EntityTableMeta/);
  });
});

describe("table name and column lookups", () => {
  const table = buildEntityTable(
    createEntity({ name: "note", fields: { title: requiredText, tableName: plainText } }),
  );

  test("schemaTableName reads the symbol, tableNameOf falls back to meta, then <unknown>", () => {
    const name = schemaTableName(table);
    expect(typeof name).toBe("string");
    expect(tableNameOf(table)).toBe(name ?? "");
    const plain = deriveEntityTableMeta(note);
    expect(schemaTableName(plain)).toBeUndefined();
    expect(tableNameOf(plain)).toBe(plain.tableName);
    expect(tableNameOf({})).toBe("<unknown>");
    expect(tableNameOf(null)).toBe("<unknown>");
  });

  test("column lookups resolve handles and ignore non-tables", () => {
    expect(columnSqlNameOf(table, "title")).toBe("title");
    expect(columnHandleName(table, "title")).toBe("title");
    expect(columnSqlNameOf(table, "missing")).toBeUndefined();
    expect(Object.keys(tableColumnsOf(table) ?? {})).toContain("title");
    expect(tableColumnsOf({})).toBeUndefined();
    expect(tableColumnsOf("x")).toBeUndefined();
    expect(columnHandleName(null, "title")).toBeUndefined();
  });

  test("hasFieldProperty reports defined properties only", () => {
    expect(hasFieldProperty({ tenantId: {} }, "tenantId")).toBe(true);
    expect(hasFieldProperty({ tenantId: undefined }, "tenantId")).toBe(false);
    expect(hasFieldProperty(null, "tenantId")).toBe(false);
  });
});

describe("schema inspection names a db handle that cannot run SQL", () => {
  const withoutUnsafe = {} as unknown as DbConnection;
  const unsafeNoFunction = { unsafe: "notafunction" } as unknown as DbConnection;

  test.each([
    ["tableExists without .unsafe", () => tableExists(withoutUnsafe, "public.x")],
    ["columnNamesOf without .unsafe", () => columnNamesOf(withoutUnsafe, "x")],
    ["tableExists with a non-function", () => tableExists(unsafeNoFunction, "public.x")],
  ])("%s", async (_name, inspect) => {
    await expect(inspect()).rejects.toThrow(/resolveUnsafeClient: no `\.unsafe/);
  });
});
