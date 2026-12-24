import { describe, expect, test } from "bun:test";
import { generateMigration, snapshotFromMetas } from "../migrate-generator.ts";
import { findCommentedDropTables, findRetiredTableDrops } from "../retired-framework-tables.ts";
import { replayOf, tableMeta } from "./unit-stage.ts";

const create = `CREATE TABLE IF NOT EXISTS "read_job_runs" ("id" uuid PRIMARY KEY);`;
const drop = `DROP TABLE IF EXISTS "read_job_runs";`;
const commentedDrop = `-- DESTRUCTIVE: ${drop}  -- uncomment + ensure backup`;
const snapshotOf = (tableName: string) => snapshotFromMetas([tableMeta(tableName)]);
const currentSnapshot = snapshotOf("store_job_runs");

describe("findRetiredTableDrops", () => {
  test.each<[string, string[], string[]]>([
    ["a CREATE TABLE in an earlier migration", [create], ["read_job_runs"]],
    ["a commented DESTRUCTIVE drop", [commentedDrop], ["read_job_runs"]],
    ["a re-create after an executable drop", [create, drop, create], ["read_job_runs"]],
    [
      "a table renamed to the retired name",
      [`ALTER TABLE "legacy_runs" RENAME TO "read_job_runs";`],
      ["read_job_runs"],
    ],
    ["no migration that mentions the table", ["SELECT 1;"], []],
    ["an earlier executable drop", [create, commentedDrop, drop], []],
    [
      "a drop in a comma list",
      [create, `DROP TABLE IF EXISTS "other_table", "read_job_runs";`],
      [],
    ],
    ["a schema-qualified drop", [create, `DROP TABLE IF EXISTS "public"."read_job_runs";`], []],
    [
      "a table renamed away",
      [create, `ALTER TABLE "read_job_runs" RENAME TO "read_job_runs_old";`],
      [],
    ],
    [
      "a commented drop of an app table",
      [`-- DESTRUCTIVE: DROP TABLE IF EXISTS "read_orders";  -- uncomment`],
      [],
    ],
  ])("%s", (_name, migrations, dropped) => {
    const drops = findRetiredTableDrops(migrations, currentSnapshot);
    expect(drops.map((d) => d.tableName)).toEqual(dropped);
  });

  test("a table the current schema still declares is not dropped", () => {
    expect(findRetiredTableDrops([create], snapshotOf("read_job_runs"))).toEqual([]);
  });
});

describe("generateMigration with retired framework tables", () => {
  const step = { name: "step", sequenceNumber: 2 };
  const metas = [tableMeta("store_job_runs")];

  test("writes an executable drop even when the diff is otherwise empty", () => {
    const { retiredDrops, sqlContent } = generateMigration({
      ...step,
      metas,
      prevSnapshot: currentSnapshot,
      priorMigrationsSql: [commentedDrop],
    });
    expect(retiredDrops.map((d) => d.tableName)).toEqual(["read_job_runs"]);
    expect(sqlContent).toContain(`\n${drop}\n`);
    expect(sqlContent).not.toContain("No schema changes detected");
  });

  test("app tables dropped from the schema stay commented out", () => {
    const { retiredDrops, sqlContent } = generateMigration({
      ...step,
      metas: [],
      prevSnapshot: snapshotOf("read_orders"),
      priorMigrationsSql: [`CREATE TABLE "read_orders" ("id" uuid);`],
    });
    expect(retiredDrops).toEqual([]);
    expect(sqlContent).toContain(`-- DESTRUCTIVE: DROP TABLE IF EXISTS "read_orders";`);
    expect(sqlContent).not.toMatch(/^DROP TABLE/m);
  });

  test("without prior migrations nothing is dropped", () => {
    expect(generateMigration({ ...step, metas, prevSnapshot: null }).retiredDrops).toEqual([]);
  });
});

test("findCommentedDropTables reports only tables gone from the snapshot", () => {
  const drops = [
    `-- DESTRUCTIVE: DROP TABLE IF EXISTS "read_gone";`,
    `-- DESTRUCTIVE: DROP TABLE IF EXISTS "read_kept";`,
  ];
  expect(findCommentedDropTables(drops, snapshotOf("read_kept"))).toEqual(["read_gone"]);
});

test("the migration replay removes a table with an executable drop", () => {
  expect([...replayOf(create, drop).keys()]).toEqual([]);
});
