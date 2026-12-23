// `multiSelect` fields accept `filterable: true` at boot but the
// executor's screen-filter WHERE builder only ever emitted scalar equality
// (`col = $1`) against the jsonb-array column — Postgres rejects that as
// "operator does not exist: jsonb = text" the first time a filter actually
// runs. This proves the fix over real HTTP: eq/ne/in on a filterable
// multiSelect field must use jsonb containment (`@>`), not scalar equality.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  resetTestTables,
  setupTestStackForSuite,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import { deriveEntityTableMeta } from "../../db/entity-table-meta.ts";
import { asRawClient, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createMultiSelectField, createTextField } from "../factories.ts";

const equipmentEntity = createEntity({
  name: "equipment",
  table: "ms_filter_equipment",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    tags: createMultiSelectField({
      options: ["vip", "urgent", "loaner"] as const,
      filterable: true,
    }),
  },
});

const LIST_QN = "checklist:query:equipment:list";

const checklistFeature = defineFeature("checklist", (r) => {
  r.crud(equipmentEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: { openToAll: { reason: "test handler callable by any signed-in test user" } } },
  });
});

describe("multiSelect filterable — jsonb containment, not scalar equality", () => {
  const stack = setupTestStackForSuite(() => ({ features: [checklistFeature] }));

  beforeEach(async () => {
    await resetTestTables(stack.db, [eventsTable, "ms_filter_equipment"]);
  });

  async function seed(): Promise<void> {
    const CREATE = "checklist:write:equipment:create";
    await stack.http.write(CREATE, { name: "Drill", tags: ["vip", "urgent"] }, TestUsers.admin);
    await stack.http.write(CREATE, { name: "Ladder", tags: ["loaner"] }, TestUsers.admin);
    await stack.http.write(CREATE, { name: "Saw", tags: [] }, TestUsers.admin);
  }

  async function listRows(filter: Record<string, unknown>) {
    const result = await stack.http.queryOk<{
      readonly rows: readonly { readonly name: string }[];
    }>(LIST_QN, { limit: 50, ...filter }, TestUsers.admin);
    return result.rows;
  }

  const sortedNames = (rows: readonly { name: string }[]) => rows.map((r) => r.name).sort();

  // Legacy/hand-migrated tables can hold NULL even though the generated DDL is NOT NULL.
  async function nullSawTagsLikeLegacyTable(): Promise<void> {
    await asRawClient(stack.db).unsafe(
      `ALTER TABLE "ms_filter_equipment" ALTER COLUMN "tags" DROP NOT NULL`,
    );
    await updateRows(
      stack.db,
      buildEntityTable(equipmentEntity),
      { tags: null },
      { name: "Saw" },
      { projectionOnly: "legacy row with NULL in a column no event can set to NULL" },
    );
  }

  test("op:eq on a multiSelect field returns rows whose array contains the value", async () => {
    await seed();
    const result = await listRows({ filter: { field: "tags", op: "eq", value: "vip" } });
    expect(result.map((r) => r.name)).toEqual(["Drill"]);
  });

  test("op:eq with an array value returns rows whose array contains all listed values", async () => {
    await seed();
    const result = await listRows({
      filter: { field: "tags", op: "eq", value: ["vip", "urgent"] },
    });
    expect(result.map((r) => r.name)).toEqual(["Drill"]);
  });

  test("op:ne on a multiSelect field returns rows whose array does not contain the value", async () => {
    await seed();
    const result = await listRows({ filter: { field: "tags", op: "ne", value: "vip" } });
    expect(sortedNames(result)).toEqual(["Ladder", "Saw"]);
  });

  test("op:eq with an empty array matches nothing instead of every row", async () => {
    await seed();
    const result = await listRows({ filter: { field: "tags", op: "eq", value: [] } });
    expect(result).toHaveLength(0);
  });

  test("non-string client values (boolean, number) filter without a 500", async () => {
    await seed();
    for (const value of [true, 1, [1], [true]]) {
      const result = await listRows({ filter: { field: "tags", op: "eq", value } });
      expect(result).toHaveLength(0);
    }
    const inResult = await listRows({ filters: [{ field: "tags", op: "in", value: [true, 2] }] });
    expect(inResult).toHaveLength(0);
  });

  test("op:ne keeps rows whose multiSelect column is NULL", async () => {
    await seed();
    await nullSawTagsLikeLegacyTable();
    const result = await listRows({ filter: { field: "tags", op: "ne", value: "vip" } });
    expect(sortedNames(result)).toEqual(["Ladder", "Saw"]);
  });

  test("op:in on a multiSelect field returns rows whose array contains any listed value", async () => {
    await seed();
    const result = await listRows({
      filters: [{ field: "tags", op: "in", value: ["urgent", "loaner"] }],
    });
    expect(sortedNames(result)).toEqual(["Drill", "Ladder"]);
  });

  test("op:lt on a multiSelect field is unsatisfiable — empty result, no crash", async () => {
    await seed();
    const result = await listRows({ filter: { field: "tags", op: "lt", value: "vip" } });
    expect(result).toHaveLength(0);
  });

  // The diagnosis points at buildWhereClause in
  // db/where-clause.ts, not the screen-filter path above — that generic query
  // API is what direct app/handler code hits when it filters a multiSelect
  // column without going through a screen filter. Same jsonb-array bug,
  // separate WHERE-builder, must be covered independently.
  describe("generic selectMany() query API (db/where-clause.ts buildWhereClause)", () => {
    const meta = deriveEntityTableMeta(equipmentEntity);

    test("scalar equality uses jsonb containment, not `=`", async () => {
      await seed();
      const rows = await selectMany<{ name: string }>(stack.db, meta, { tags: "vip" });
      expect(sortedNames(rows)).toEqual(["Drill"]);
    });

    test("`ne` returns rows whose array does not contain the value", async () => {
      await seed();
      const rows = await selectMany<{ name: string }>(stack.db, meta, { tags: { ne: "vip" } });
      expect(sortedNames(rows)).toEqual(["Ladder", "Saw"]);
    });

    test("`ne` keeps rows whose column is NULL", async () => {
      await seed();
      await nullSawTagsLikeLegacyTable();
      const rows = await selectMany<{ name: string }>(stack.db, meta, { tags: { ne: "vip" } });
      expect(sortedNames(rows)).toEqual(["Ladder", "Saw"]);
    });

    test("`in` returns rows whose array contains any listed value", async () => {
      await seed();
      const rows = await selectMany<{ name: string }>(stack.db, meta, {
        tags: { in: ["urgent", "loaner"] },
      });
      expect(sortedNames(rows)).toEqual(["Drill", "Ladder"]);
    });
  });
});
