import { describe, expect, it } from "bun:test";
import { transformUnsafeRawAllTenantsSource } from "../scripts/codemod/unsafe-raw-all-tenants.ts";

const FILE = "/repo/packages/bundled-features/src/note/sample.ts";

// [title, input, expected]
const REWRITE_FIXTURES: [string, string, string][] = [
  [
    "a plain ctx.db.unsafeRaw() call",
    `const raw = ctx.db.unsafeRaw();\n`,
    `const raw = ctx.db.unsafeRawAllTenants();\n`,
  ],
  [
    "an unsafeRaw() call wrapped in asRawClient",
    `const client = asRawClient(tenantDb.unsafeRaw() as DbConnection);\n`,
    `const client = asRawClient(tenantDb.unsafeRawAllTenants() as DbConnection);\n`,
  ],
  [
    "a call split over several lines",
    `const raw = ctx.db\n  .unsafeRaw();\n`,
    `const raw = ctx.db\n  .unsafeRawAllTenants();\n`,
  ],
];

const UNCHANGED_FIXTURES: [string, string][] = [
  ["ctx.systemDb.unsafeRaw(reason) with an argument", `ctx.systemDb.unsafeRaw("reason");\n`],
  [
    "the unsafeRaw grant name in an escapeHatch",
    `const hatch = { escapeHatch: { reason, grants: ["unsafeRaw"] } };\n`,
  ],
  ["a file without unsafeRaw", `export const answer = 42;\n`],
  [
    "a stub that already has unsafeRawAllTenants",
    `const stub = { unsafeRaw: () => raw, unsafeRawAllTenants: () => raw };\n`,
  ],
  [
    "a type that already has unsafeRawAllTenants",
    `type Db = { unsafeRaw(): Raw; unsafeRawAllTenants(): Raw };\n`,
  ],
];

const run = (input: string) => transformUnsafeRawAllTenantsSource(input, FILE);

describe("unsafe-raw-all-tenants codemod", () => {
  it.each(REWRITE_FIXTURES)("renames %s", (_title, input, expected) => {
    const result = run(input);
    expect(result.output).toBe(expected);
    expect(result.rewrites).toHaveLength(1);
    expect(result.manual).toHaveLength(0);
  });

  it.each(REWRITE_FIXTURES)("%s: a second run changes nothing", (_title, _input, expected) => {
    const second = run(expected);
    expect(second.output).toBe(expected);
    expect(second.rewrites).toHaveLength(0);
  });

  it.each(UNCHANGED_FIXTURES)("leaves %s unchanged", (_title, input) => {
    const result = run(input);
    expect(result.output).toBe(input);
    expect(result.rewrites).toHaveLength(0);
    expect(result.manual).toHaveLength(0);
  });

  it("reports an object literal stub as manual and leaves the source", () => {
    const input = `const stub = { unsafeRaw: () => raw };\n`;
    const result = run(input);
    expect(result.output).toBe(input);
    expect(result.rewrites).toHaveLength(0);
    const description = expect.stringContaining("add unsafeRawAllTenants");
    expect(result.manual).toEqual([expect.objectContaining({ file: FILE, line: 1, description })]);
  });
});
