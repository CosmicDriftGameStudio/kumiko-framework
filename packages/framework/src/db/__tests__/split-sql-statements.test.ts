import { describe, expect, test } from "bun:test";
import { splitSqlStatements } from "../split-sql-statements.ts";

const tableA = 'CREATE TABLE "a" ("id" uuid);';
const tableB = 'CREATE TABLE "b" ("id" uuid);';

describe("splitSqlStatements", () => {
  test.each<[string, string, string[]]>([
    [
      "splits on semicolons and strips line comments",
      `\n  ${tableA} -- inline\n  ${tableB}\n`,
      [tableA, tableB],
    ],
    ["filters empty segments", "-- only comments\n; ;", []],
    ["a semicolon in a line comment", `\n -- sets a; fills b\n ${tableA}`, [tableA]],
    ["a semicolon in a block comment", `/* multi\n line; semi */\n ${tableA}`, [tableA]],
    [
      "a block-comment opener inside a line comment swallows nothing",
      `-- see /* below\n${tableA}\n/* real one */\n${tableB}`,
      [tableA, tableB],
    ],
    ["a trailing line comment without a newline", `${tableA}\n-- done`, [tableA]],
    ["nested block comments close at matching depth", "/* a /* b */ c */ SELECT 1;", ["SELECT 1;"]],
    ["a block comment separates its neighbours", "SELECT a/*x*/AS b;", ["SELECT a AS b;"]],
    ["so does a nested one", "SELECT a/*x/*y*/z*/AS b;", ["SELECT a AS b;"]],
    [
      "a dollar-quoted body keeps its inner semicolons",
      "DO $$ BEGIN PERFORM 1; END $$; SELECT 2;",
      ["DO $$ BEGIN PERFORM 1; END $$;", "SELECT 2;"],
    ],
  ])("%s", (_name, sql, statements) => {
    expect(splitSqlStatements(sql)).toEqual(statements);
  });

  test.each([
    ["a semicolon in a string literal", `INSERT INTO "a" ("v") VALUES ('a;b');`],
    ["a double dash in a string literal", `INSERT INTO "a" ("v") VALUES ('a--b');`],
    ["an escaped quote in a string literal", `INSERT INTO "a" ("v") VALUES ('a'';b');`],
    ["a semicolon in a quoted identifier", `CREATE TABLE "weird;name" ("id" uuid);`],
    ["a tagged dollar-quoted body", "DO $tag$ BEGIN PERFORM '$$'; END $tag$;"],
    ["a parameter, whose digit is no dollar tag", "SELECT $1;"],
  ])("%s stays one unchanged statement", (_name, sql) => {
    expect(splitSqlStatements(sql)).toEqual([sql]);
  });

  test.each([
    [`/* oops\n${tableA}`, /unterminated blockComment/],
    [`INSERT INTO "a" ("v") VALUES ('oops;`, /unterminated singleQuote/],
    [`CREATE TABLE "weird;`, /unterminated doubleQuote/],
    ["DO $$ BEGIN PERFORM 1;", /unterminated dollar-quoted body/],
  ])("throws instead of dropping statements: %j", (sql, error) => {
    expect(() => splitSqlStatements(sql)).toThrow(error);
  });
});
