import { expect, test } from "bun:test";
import { dbStage } from "../../__tests__/db-stage.ts";
import { asRawClient } from "../../query.ts";
import { toPostgresArrayLiteral } from "../postgres-array-literal.ts";

const stage = dbStage();

test.each<{ title: string; values: (string | null)[] }>([
  {
    title: "special characters, unicode and NULL",
    values: ["a", "b,c", 'say "hi"', "back\\slash", "{x}", "NULL", "", "äöü 😀", null],
  },
  { title: "an empty array", values: [] },
])("text[] roundtrips $title", async ({ values }) => {
  const rows = await asRawClient(stage.unscopedDb).unsafe<{ v: string | null }>(
    "SELECT v FROM unnest($1::text[]) WITH ORDINALITY AS t(v, n) ORDER BY n",
    [toPostgresArrayLiteral(values)],
  );
  expect(rows.map(({ v }) => v)).toEqual(values);
});

test("uuid[] and bigint[] params work with ANY", async () => {
  const id = "6f1c1a3e-0a52-4a52-9a43-3d1a1b1c1d1e";
  const rows = await asRawClient(stage.unscopedDb).unsafe(
    "SELECT $1::uuid = ANY($2::uuid[]) AS u, 9007199254740993::bigint = ANY($3::bigint[]) AS b",
    [id, toPostgresArrayLiteral([id]), toPostgresArrayLiteral([9007199254740993n])],
  );
  expect(rows).toEqual([{ u: true, b: true }]);
});
