import { describe, expect, test } from "bun:test";
import type { EntityTableMeta } from "../entity-table-meta.ts";
import { generateMigration } from "../migrate-generator.ts";
import type { RowLevelSecurityMode } from "../render-rls-ddl.ts";
import { diffReplayAgainstSnapshot } from "../replay-migration-sql.ts";
import { replayOf, tableMeta, tenantColumn } from "./unit-stage.ts";

const createTable = `CREATE TABLE "t" ("id" uuid PRIMARY KEY, "tenant_id" uuid NOT NULL);`;
const createPolicy = `CREATE POLICY "a" ON "t" USING (true);`;

describe("replay of row level security statements", () => {
  const stateAfter = (...statements: string[]) =>
    replayOf([createTable, ...statements].join("\n")).get("t")?.rowLevelSecurity;

  test("tracks CREATE and DROP POLICY", () => {
    const state = stateAfter(
      `CREATE POLICY "a" ON "t" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);`,
      `CREATE POLICY "b" ON public."t" FOR SELECT USING (true);`,
      `DROP POLICY IF EXISTS "a" ON "t";`,
      `DROP POLICY IF EXISTS "never_existed" ON "t";`,
    );
    expect([...(state?.policies.keys() ?? [])]).toEqual(["b"]);
  });

  test.each<[string, string[], boolean, boolean]>([
    [
      "ENABLE and FORCE in one statement",
      [`ALTER TABLE "t" ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;`],
      true,
      true,
    ],
    [
      "NO FORCE after FORCE",
      [
        `ALTER TABLE "t" ENABLE ROW LEVEL SECURITY;`,
        `ALTER TABLE ONLY "t" FORCE ROW LEVEL SECURITY;`,
        `ALTER TABLE "t" NO FORCE ROW LEVEL SECURITY;`,
      ],
      true,
      false,
    ],
    [
      "DISABLE after ENABLE",
      [`ALTER TABLE "t" ENABLE ROW LEVEL SECURITY;`, `ALTER TABLE "t" DISABLE ROW LEVEL SECURITY;`],
      false,
      false,
    ],
  ])("tracks flags in statement order: %s", (_name, statements, enabled, forced) => {
    expect(stateAfter(...statements)).toMatchObject({ enabled, forced });
  });

  test("renames policies and follows table renames", () => {
    const replayed = replayOf(
      [
        createTable,
        createPolicy,
        `ALTER POLICY "a" ON "t" RENAME TO "b";`,
        `ALTER TABLE "t" ENABLE ROW LEVEL SECURITY;`,
        `ALTER TABLE "t" RENAME TO "u";`,
      ].join("\n"),
    );
    expect(replayed.has("t")).toBe(false);
    const state = replayed.get("u")?.rowLevelSecurity;
    expect([...(state?.policies.keys() ?? [])]).toEqual(["b"]);
    expect(state?.enabled).toBe(true);
  });

  test("a rename keeps the definition, ALTER POLICY without RENAME discards it", () => {
    const renamed = stateAfter(createPolicy, `ALTER POLICY "a" ON "t" RENAME TO "b";`);
    expect(renamed?.policies.get("b")).toBe("USING (true)");
    const altered = stateAfter(createPolicy, `ALTER POLICY "a" ON "t" USING (false);`);
    expect(altered?.policies.has("a")).toBe(true);
    expect(altered?.policies.get("a")).toBeUndefined();
  });

  test("state disappears with DROP TABLE", () => {
    expect(stateAfter(createPolicy, `DROP TABLE "t";`, createTable)).toBeUndefined();
  });

  test("ignores policies on tables the replay does not know", () => {
    expect(replayOf(`CREATE POLICY "a" ON "framework_table" USING (true);`).size).toBe(0);
  });

  test.each([
    ["a policy inside a DO block", `DO $$ BEGIN ${createPolicy} END $$;`, /DO block/],
    [
      "a flag inside a DO block",
      `DO $$ BEGIN ALTER TABLE "t" enable row level security; END $$;`,
      /DO block/,
    ],
    [
      "a policy statement it cannot parse",
      `CREATE POLICY ON "t" USING (true);`,
      /unparsed policy statement/,
    ],
    [
      "DROP POLICY without IF EXISTS on an unknown policy",
      `DROP POLICY "ghost" ON "t";`,
      /0001_step.*ghost/,
    ],
  ])("fails loud on %s", (_name, statement, error) => {
    expect(() => stateAfter(statement)).toThrow(error);
  });
});

describe("row-level-security-drift against the snapshot", () => {
  const generate = (metas: EntityTableMeta[], rowLevelSecurity?: RowLevelSecurityMode) =>
    generateMigration({
      metas,
      prevSnapshot: null,
      name: "init",
      sequenceNumber: 1,
      rowLevelSecurity,
    });
  const items = tableMeta("store_items", [tenantColumn]);
  const secured = generate([{ ...items, systemRowsReadable: true }], "on");
  const plain = generate([items]);
  const securedWithout = (isRemoved: (line: string) => boolean) =>
    secured.sqlContent
      .split("\n")
      .filter((line) => !isRemoved(line))
      .join("\n");

  test.each([
    ["with", secured],
    ["without", plain],
  ])("a generated migration %s row level security has no drift", (_name, generated) => {
    const replayed = replayOf(generated.sqlContent);
    expect(diffReplayAgainstSnapshot(replayed, generated.snapshot)).toEqual([]);
  });

  test.each([
    [
      "a missing CREATE POLICY",
      securedWithout((line) => line.startsWith(`CREATE POLICY "kumiko_system_tenant_read"`)),
      "missing policy: kumiko_system_tenant_read",
    ],
    [
      "a missing FORCE",
      securedWithout((line) => line.includes("FORCE ROW LEVEL SECURITY")),
      "not forced",
    ],
    [
      "a hand-edited generated policy",
      secured.sqlContent.replace(
        /(CREATE POLICY "kumiko_tenant_isolation" ON "store_items" .*? )USING \(.*\);/,
        "$1USING (true) WITH CHECK (true);",
      ),
      "policy kumiko_tenant_isolation deviates",
    ],
    [
      "an ALTER POLICY on a generated policy",
      `${secured.sqlContent}
ALTER POLICY "kumiko_tenant_isolation" ON "store_items" USING (true);`,
      "policy kumiko_tenant_isolation deviates",
    ],
    [
      "an extra policy",
      `${secured.sqlContent}\nCREATE POLICY "extra" ON "store_items" USING (true);`,
      "unexpected policies: extra",
    ],
  ])("%s is drift", (_name, sql, detail) => {
    expect(sql).not.toBe(secured.sqlContent);
    const mismatches = diffReplayAgainstSnapshot(replayOf(sql), secured.snapshot);
    expect(mismatches).toEqual([
      {
        tableName: "store_items",
        kind: "row-level-security-drift",
        detail: expect.stringContaining(detail),
      },
    ]);
  });

  test("row level security without a snapshot spec is drift", () => {
    const mismatches = diffReplayAgainstSnapshot(replayOf(secured.sqlContent), plain.snapshot);
    expect(mismatches).toEqual([
      {
        tableName: "store_items",
        kind: "row-level-security-drift",
        detail: expect.stringContaining("no row level security spec"),
      },
    ]);
  });

  test("a spec for another table does not excuse row level security on this one", () => {
    const { snapshot } = generate([items, tableMeta("store_other", [tenantColumn])]);
    const mismatches = diffReplayAgainstSnapshot(replayOf(secured.sqlContent), {
      ...snapshot,
      rowLevelSecurity: { store_other: { policies: [] } },
    });
    const ofItems = mismatches.filter((mismatch) => mismatch.tableName === "store_items");
    expect(ofItems[0]?.detail).toContain("no row level security spec");
  });
});
