// Full WhereObject + WhereOperator matrix. WhereObject supports:
//   - primitive equality: string, number, boolean, uuid
//   - null → IS NULL
//   - bare array → IN (shortcut)
//   - WhereOperator: { in: [...] }, { notIn: [...] }, { ne: x }, { gt/gte/lt/lte }, { like: str }, { contains / startsWith / equalsIgnoreCase: str }
//   - multi-field AND
//
// JSONB top-level equality is covered (JSON.stringify + ::jsonb cast in prepareValue).
// Deep-path queries (->>'key') are out of scope for WhereObject.
import { afterAll, describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { sql } from "../../dialect.ts";
import { asRawClient, insertMany, selectMany } from "../../query.ts";
import { closeDb, withTable } from "./_helpers.ts";

afterAll(async () => {
  await closeDb();
});

const strNumCols = [
  { name: "label", pgType: "text" as const, notNull: true },
  { name: "score", pgType: "integer" as const, notNull: true },
] as const;

const boolCols = [{ name: "active", pgType: "boolean" as const, notNull: false }] as const;

const refCols = [{ name: "ref", pgType: "uuid" as const, notNull: false }] as const;

const dateCols = [{ name: "day", pgType: "date" as const, notNull: true }] as const;

const tagCols = [
  { name: "label", pgType: "text" as const, notNull: true },
  { name: "tags", pgType: "jsonb" as const, notNull: true },
] as const;

type Row = Record<string, unknown>;
type Find = (where: Row) => Promise<readonly Row[]>;

async function withRows(
  columns: Parameters<typeof withTable>[0],
  rows: readonly Row[],
  run: (find: Find) => Promise<void>,
): Promise<void> {
  await withTable(columns, async ({ db, meta }) => {
    await insertMany(db, meta, rows);
    await run((where) => selectMany(db, meta, where));
  });
}

const labelsOf = async (rows: Promise<readonly Row[]>) =>
  (await rows).map((r) => r["label"]).sort();

const labelled = (...labels: string[]) => labels.map((label, i) => ({ label, score: i + 1 }));

const ABC = labelled("a", "b", "c");

describe("where — equality and WhereOperator", () => {
  test.each([
    ["string equality", { label: "b" }, ["b"]],
    ["number equality", { score: 2 }, ["b"]],
    ["{ in: [...] } → IN-Clause multi-match", { label: { in: ["a", "c"] } }, ["a", "c"]],
    ["bare array as IN shortcut", { label: ["a", "c"] }, ["a", "c"]],
    ["{ notIn: [...] } → NOT IN", { label: { notIn: ["a", "c"] } }, ["b"]],
    ["an empty notIn list excludes nothing", { label: { notIn: [] } }, ["a", "b", "c"]],
    ["{ ne: x } → NOT EQUAL", { label: { ne: "b" } }, ["a", "c"]],
    ["{ gt: x } → greater than", { score: { gt: 1 } }, ["b", "c"]],
    ["{ lte: x } → less-or-equal", { score: { lte: 2 } }, ["a", "b"]],
    ["an empty bare array matches nothing", { score: [] }, []],
    ["an empty { in: [] } matches nothing", { score: { in: [] } }, []],
    ["a sql literal works in a bare array", { score: [sql`1`, sql`3`] }, ["a", "c"]],
    ["a sql literal works in { in }", { score: { in: [sql`2`] } }, ["b"]],
    ["a sql literal works in { notIn }", { score: { notIn: [sql`2`] } }, ["a", "c"]],
    ["a sql literal works in a comparison", { score: { gt: sql`1` } }, ["b", "c"]],
    ["a sql literal works in equality", { score: sql`2` }, ["b"]],
  ])("%s", async (_name, where, labels) => {
    await withRows(strNumCols, ABC, async (find) => {
      expect(await labelsOf(find(where))).toEqual(labels);
    });
  });

  const target = "00000000-0000-4000-8000-000000000042";
  const other = "00000000-0000-4000-8000-000000000099";

  test.each([
    ["boolean equality (true)", boolCols, "active", [true, false, true], true, [true, true]],
    ["boolean equality (false)", boolCols, "active", [true, false], false, [false]],
    ["where: { col: null } → IS NULL", boolCols, "active", [null, true], null, [null]],
    ["uuid equality", refCols, "ref", [target, other], target, [target]],
  ])("%s", async (_name, columns, column, stored, wanted, matches) => {
    const rows = stored.map((value) => ({ [column]: value }));
    await withRows(columns, rows, async (find) => {
      expect((await find({ [column]: wanted })).map((r) => r[column])).toEqual(matches);
    });
  });

  test("{ like: pattern } → LIKE-Match", async () => {
    const rows = labelled("hello-world", "hello-bun", "goodbye");
    await withRows(strNumCols, rows, async (find) => {
      expect(await find({ label: { like: "hello%" } })).toHaveLength(2);
    });
  });

  test("{ contains } matches a substring and treats % and _ literally", async () => {
    const rows = labelled("save 50% now", "save 500 now", "a_b", "axb");
    await withRows(strNumCols, rows, async (find) => {
      expect(await labelsOf(find({ label: { contains: "50%" } }))).toEqual(["save 50% now"]);
      expect(await labelsOf(find({ label: { contains: "_" } }))).toEqual(["a_b"]);
    });
  });

  test("{ startsWith } matches a prefix and treats _ literally", async () => {
    await withRows(strNumCols, labelled("a_1", "ab1", "xa_1"), async (find) => {
      expect(await labelsOf(find({ label: { startsWith: "a_" } }))).toEqual(["a_1"]);
      expect(await labelsOf(find({ label: { startsWith: "a" } }))).toEqual(["a_1", "ab1"]);
    });
  });

  test("{ equalsIgnoreCase } matches the whole value regardless of case and treats % and _ literally", async () => {
    const rows = labelled("BMW", "bmw", "BMW X5", "B%W", "B_W");
    await withRows(strNumCols, rows, async (find) => {
      const matching = (value: string) => labelsOf(find({ label: { equalsIgnoreCase: value } }));
      expect(await matching("bmw")).toEqual(["BMW", "bmw"]);
      expect(await matching("b%w")).toEqual(["B%W"]);
      expect(await matching("b_w")).toEqual(["B_W"]);
    });
  });

  test("{ equalsIgnoreCase } with a non-string value is rejected", async () => {
    await withRows(strNumCols, [], async (find) => {
      await expect(find({ label: { equalsIgnoreCase: 5 } })).rejects.toThrow(
        'where: equalsIgnoreCase on column "label" needs a string',
      );
    });
  });

  test("{ ne: null } matches exactly the non-null rows", async () => {
    const nullableLabelCols = [
      { name: "label", pgType: "text" as const, notNull: false },
      { name: "score", pgType: "integer" as const, notNull: true },
    ] as const;
    const rows = [
      { label: "a", score: 1 },
      { label: null, score: 2 },
      { label: "c", score: 3 },
    ];
    await withRows(nullableLabelCols, rows, async (find) => {
      expect(await labelsOf(find({ label: { ne: null } }))).toEqual(["a", "c"]);
    });
  });

  test("two fields combined (AND semantics)", async () => {
    const rows = [
      { label: "target", score: 7 },
      { label: "target", score: 99 },
      { label: "other", score: 7 },
    ];
    await withRows(strNumCols, rows, async (find) => {
      const matches = await find({ label: "target", score: 7 });
      expect(matches.map((r) => [r["label"], r["score"]])).toEqual([["target", 7]]);
    });
  });
});

describe("where — date column", () => {
  test.each([
    ["plain 'yyyy-mm-dd' string equality matches the seeded row", "2026-03-15"],
    // Before `date` replaced TIMESTAMPTZ, callers filtered with a Temporal.Instant;
    // prepareValue anchors it at UTC so such filters don't silently match nothing.
    [
      "Temporal.Instant filter value still matches (compatibility for existing callers)",
      Temporal.Instant.from("2026-03-15T00:00:00Z"),
    ],
  ])("%s", async (_name, day) => {
    await withRows(dateCols, [{ day: "2026-03-15" }, { day: "2026-03-16" }], async (find) => {
      expect(await find({ day })).toHaveLength(1);
    });
  });
});

describe("where — ordering/pattern operators on a jsonb option array", () => {
  const jsonbCols = [{ name: "tags", pgType: "jsonb" as const, notNull: true }] as const;

  test("lt/gt/lte/gte match nothing and pattern operators do not crash", async () => {
    await withTable(jsonbCols, async ({ db, meta }) => {
      await insertMany(db, meta, [{ tags: ["a"] }, { tags: ["b"] }]);
      const operators = [
        "lt",
        "gt",
        "lte",
        "gte",
        "like",
        "contains",
        "startsWith",
        "equalsIgnoreCase",
      ] as const;
      for (const op of operators) {
        const rows = await selectMany(db, meta, { tags: { [op]: "a" } });
        expect(rows).toEqual([]);
      }
    });
  });
});

describe("where — scalar filter on a jsonb column holding scalars", () => {
  const jsonbCols = [
    { name: "label", pgType: "text" as const, notNull: true },
    { name: "flag", pgType: "jsonb" as const, notNull: true },
  ] as const;

  test("eq, in and ne still match the stored scalar exactly", async () => {
    await withTable(jsonbCols, async ({ db, meta }) => {
      await asRawClient(db).unsafe(
        `INSERT INTO "${meta.tableName}" ("id", "label", "flag") VALUES
           (gen_random_uuid(), 'on', 'true'::jsonb),
           (gen_random_uuid(), 'off', 'false'::jsonb),
           (gen_random_uuid(), 'word', '"x"'::jsonb)`,
      );
      const matching = (where: Row) => labelsOf(selectMany(db, meta, where));

      expect(await matching({ flag: true })).toEqual(["on"]);
      expect(await matching({ flag: "x" })).toEqual(["word"]);
      expect(await matching({ flag: { in: [true, "x"] } })).toEqual(["on", "word"]);
      expect(await matching({ flag: { ne: true } })).toEqual(["off", "word"]);
    });
  });
});

describe("where — jsonb option array filters", () => {
  test("bare array matches rows containing any of the values", async () => {
    const rows = [
      { label: "x", tags: ["a"] },
      { label: "y", tags: ["b", "c"] },
      { label: "z", tags: ["c"] },
    ];
    await withRows(tagCols, rows, async (find) => {
      expect(await labelsOf(find({ tags: ["a", "b"] }))).toEqual(["x", "y"]);
    });
  });

  test("{ ne: [] } matches nothing", async () => {
    await withRows(tagCols, [{ label: "x", tags: ["a"] }], async (find) => {
      expect(await find({ tags: { ne: [] } })).toEqual([]);
    });
  });

  test("{ notIn } is rejected", async () => {
    await withRows(tagCols, [], async (find) => {
      await expect(find({ tags: { notIn: ["a"] } })).rejects.toThrow(
        'where: notIn is not supported on jsonb column "tags"',
      );
    });
  });
});
