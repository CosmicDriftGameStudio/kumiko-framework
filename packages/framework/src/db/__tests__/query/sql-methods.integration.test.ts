// Behavior tests for selectMany, fetchOne, insertMany, updateMany, deleteMany and transaction.
//
// transaction() is only callable on a top-level db handle; a transaction handle cannot
// begin another one, so nested scopes are not covered here.
//
// deleteMany({}) with an empty where object renders no WHERE clause and deletes ALL rows.
// That footgun is intentional behavior and pinned by a test below.
import { afterAll, describe, expect, test } from "bun:test";
import { InternalError } from "../../../errors/index.ts";
import {
  deleteMany,
  fetchOne,
  insertMany,
  insertOne,
  selectMany,
  transaction,
  updateMany,
} from "../../query.ts";
import { closeDb, withTable } from "./_helpers.ts";

afterAll(async () => {
  await closeDb();
});

const textCols = [{ name: "val", pgType: "text" as const, notNull: true }] as const;
const MISSING_ID = "00000000-0000-4000-8000-000000000001";

type Ctx = Parameters<Parameters<typeof withTable>[1]>[0];

async function withSeeded(stored: readonly string[], run: (ctx: Ctx) => Promise<void>) {
  await withTable(textCols, async (ctx) => {
    await insertMany(
      ctx.db,
      ctx.meta,
      stored.map((val) => ({ val })),
    );
    await run(ctx);
  });
}

const valsOf = (rows: readonly unknown[]) => (rows as readonly { val: string }[]).map((r) => r.val);
const storedVals = async ({ db, meta }: Ctx) => valsOf(await selectMany(db, meta)).sort();

describe("selectMany", () => {
  test.each([
    ["empty table returns []", [], undefined, []],
    ["without where returns all rows", ["a", "b", "c"], undefined, ["a", "b", "c"]],
    ["with where filters correctly", ["match", "no-match"], { val: "match" }, ["match"]],
  ])("%s", async (_name, stored, where, expected) => {
    await withSeeded(stored, async ({ db, meta }) => {
      expect(valsOf(await selectMany(db, meta, where)).sort()).toEqual(expected);
    });
  });

  test.each<["asc" | "desc", string[], string[]]>([
    ["asc", ["c", "a", "b"], ["a", "b", "c"]],
    ["desc", ["a", "c", "b"], ["c", "b", "a"]],
  ])("orderBy %s", async (direction, stored, expected) => {
    await withSeeded(stored, async ({ db, meta }) => {
      const rows = await selectMany(db, meta, {}, { orderBy: { col: "val", direction } });
      expect(valsOf(rows)).toEqual(expected);
    });
  });

  test("limit begrenzt Anzahl Ergebnisse", async () => {
    await withSeeded(["x", "y", "z"], async ({ db, meta }) => {
      expect(await selectMany(db, meta, {}, { limit: 2 })).toHaveLength(2);
    });
  });
});

describe("fetchOne", () => {
  test("returns the found row", async () => {
    await withTable(textCols, async ({ db, meta }) => {
      const inserted = await insertOne<{ id: string }>(db, meta, { val: "find-me" });
      const row = await fetchOne<{ val: string }>(db, meta, { id: inserted!.id });
      expect(row).toBeDefined();
      expect(row!.val).toBe("find-me");
    });
  });

  test("not found returns undefined", async () => {
    await withTable(textCols, async ({ db, meta }) => {
      expect(await fetchOne(db, meta, { id: MISSING_ID })).toBeUndefined();
    });
  });
});

describe("insertMany", () => {
  test.each([
    ["0 rows = no-op, returns []", []],
    ["1 row", ["single"]],
    ["inserts 5 rows at once", ["row-0", "row-1", "row-2", "row-3", "row-4"]],
  ])("%s", async (_name, input) => {
    await withTable(textCols, async (ctx) => {
      const rows = input.map((val) => ({ val }));
      const result = await insertMany(ctx.db, ctx.meta, rows);
      expect(valsOf(result).sort()).toEqual(input);
      expect(await storedVals(ctx)).toEqual(input);
    });
  });
});

describe("updateMany", () => {
  test("zero matches return [] and make no changes", async () => {
    await withSeeded(["unchanged"], async (ctx) => {
      const result = await updateMany(ctx.db, ctx.meta, { val: "new" }, { id: MISSING_ID });
      expect(result).toEqual([]);
      expect(await storedVals(ctx)).toEqual(["unchanged"]);
    });
  });

  test("single match updates exactly one row", async () => {
    await withTable(textCols, async ({ db, meta }) => {
      const ins = await insertOne<{ id: string }>(db, meta, { val: "before" });
      await updateMany(db, meta, { val: "after" }, { id: ins!.id });
      const row = await fetchOne<{ val: string }>(db, meta, { id: ins!.id });
      expect(row!.val).toBe("after");
    });
  });

  test("unknown key in the set object throws instead of being silently discarded", async () => {
    await withTable(textCols, async ({ db, meta }) => {
      const ins = await insertOne<{ id: string }>(db, meta, { val: "before" });
      const update = updateMany(db, meta, { val: "after", stauts: "x" }, { id: ins!.id });
      await expect(update).rejects.toThrow(/stauts/);
    });
  });

  test("multi-row update changes all matches", async () => {
    await withSeeded(["old", "old", "keep"], async (ctx) => {
      const result = await updateMany(ctx.db, ctx.meta, { val: "updated" }, { val: "old" });
      expect(result).toHaveLength(2);
      expect(await storedVals(ctx)).toEqual(["keep", "updated", "updated"]);
    });
  });
});

describe("deleteMany", () => {
  test.each([
    ["zero matches = no changes", ["stay"], { id: MISSING_ID }, ["stay"]],
    ["deleteMany({}) deletes all rows (FOOTGUN: no WHERE clause)", ["a", "b", "c"], {}, []],
  ])("%s", async (_name, stored, where, remaining) => {
    await withSeeded(stored, async (ctx) => {
      await deleteMany(ctx.db, ctx.meta, where);
      expect(await storedVals(ctx)).toEqual(remaining);
    });
  });

  test("single delete removes exactly one row (verified with selectMany)", async () => {
    await withSeeded(["keep"], async (ctx) => {
      const ins = await insertOne<{ id: string }>(ctx.db, ctx.meta, { val: "delete-me" });
      await deleteMany(ctx.db, ctx.meta, { id: ins!.id });
      expect(await storedVals(ctx)).toEqual(["keep"]);
    });
  });
});

describe("transaction", () => {
  test("commit: writes are visible in the DB afterwards", async () => {
    await withTable(textCols, async (ctx) => {
      await transaction(ctx.db, async (tx) => {
        await insertOne(tx, ctx.meta, { val: "committed" });
      });
      expect(await storedVals(ctx)).toEqual(["committed"]);
    });
  });

  test("on a tx handle: InternalError instead of TypeError", async () => {
    await withTable(textCols, async ({ db }) => {
      await transaction(db, async (tx) => {
        await expect(transaction(tx, async () => "nested")).rejects.toBeInstanceOf(InternalError);
      });
    });
  });

  test("rollback on throw: writes are GONE (verified with selectMany)", async () => {
    await withTable(textCols, async (ctx) => {
      await expect(
        transaction(ctx.db, async (tx) => {
          await insertOne(tx, ctx.meta, { val: "should-vanish" });
          throw new Error("forced rollback");
        }),
      ).rejects.toThrow("forced rollback");
      expect(await storedVals(ctx)).toEqual([]);
    });
  });
});
