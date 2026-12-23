import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runRepoChecks } from "../_lib/guard-kit";
import { isRawSqlAllowed, scanRepo, sqlScanDirsFor } from "../_lib/sql-inventory";
import { check, collectRawSqlFindings } from "../guard-raw-sql";
import { fixtureRoot } from "./parent-workspace-fixture";
import { useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();
const makeRepo = (files: Record<string, string>) => tempDir("raw-sql-guard-", files);
const scan = (files: Record<string, string>, dirs: string[] = ["src"]) =>
  scanRepo(makeRepo(files), dirs);

const appRoot = (dir: string, sourceRoots = ["src"], testGlobs = ["src/**/*.test.ts"]) =>
  fixtureRoot("app-repo", dir, { kind: "app", sourceRoots, testGlobs });

const UNSAFE_SELECT = 'await client.unsafe("SELECT 1");\n';
const RAW_CLIENT_SELECT = 'await asRawClient(tx).unsafe("SELECT 1");\n';
const WORKSPACE_DIRS = ["packages", "samples", "scripts", "bin"];

describe("isRawSqlAllowed", () => {
  test.each<[string, boolean]>([
    // framework db/queries and db/query
    ["/repo/packages/framework/src/db/queries/event-store.ts", true],
    ["/repo/packages/framework/src/db/query.ts", true],
    ["/repo/packages/framework/src/bun-db/query.ts", false],
    // handlers and feature production code
    ["/repo/packages/bundled-features/src/sessions/handlers/cleanup.job.ts", false],
    ["/repo/packages/framework/src/pipeline/dispatcher.ts", false],
    // codemod scripts and CLI commands
    ["/repo/scripts/codemod-drizzle-chain-to-bun-db.ts", true],
    ["/repo/bin/commands/schema.ts", true],
  ])("%s → %p", (path, allowed) => {
    expect(isRawSqlAllowed(path)).toBe(allowed);
  });
});

describe("scanRepo — layout-aware scan dirs", () => {
  test("flat layout scans src/ and bin/, not packages/", async () => {
    const report = await scan(
      {
        "src/feature.ts": UNSAFE_SELECT,
        "bin/backfill.ts": UNSAFE_SELECT,
        "packages/ignored/index.ts": UNSAFE_SELECT,
      },
      ["src", "bin"],
    );
    expect(report.scannedFiles).toBe(2);
    expect(report.summary.disallowed).toBe(2);
  });

  test("multi-package layout scans packages/samples/scripts/bin, not src/", async () => {
    const files = { "packages/framework/src/x.ts": UNSAFE_SELECT, "src/ignored.ts": UNSAFE_SELECT };
    const report = await scan(files, WORKSPACE_DIRS);
    expect(report.scannedFiles).toBe(1);
    expect(report.summary.disallowed).toBe(1);
  });
});

describe("unsafe pattern — generic-typed call form", () => {
  test("detects `.unsafe<{...}>(...)` alongside the untyped `.unsafe(...)`", async () => {
    const source =
      'await client.unsafe<{ id: string }>("SELECT 1");\n' +
      'await client.unsafe<{ a: Map<string, number> }>("SELECT 2");\n';
    const report = await scan({ "src/x.ts": source }, ["src", "bin"]);
    expect(report.summary.byKind.unsafe).toBe(2);
    expect(report.summary.disallowed).toBe(2);
  });
});

describe("escape hatch is found in every spelling, not only `.unsafe(`", () => {
  const UPDATE = '("UPDATE read_x SET a = 1");\n';
  test.each<[string, string]>([
    ["bind", `const run = raw.unsafe.bind(raw);\nawait run${UPDATE}`],
    ["destructured", `const { unsafe } = raw;\nawait unsafe${UPDATE}`],
    ["destructuredRenamed", `const { unsafe: run } = raw;\nawait run${UPDATE}`],
    ["reassigned", "let run;\n({ unsafe: run } = raw);\n"],
    ["elementAccess", `await raw["unsafe"]${UPDATE}`],
    ["templateKey", "await raw[`unsafe`]('UPDATE read_x SET a = 1');\n"],
    ["parenOnNextLine", `await raw.unsafe\n  ${UPDATE}`],
    ["afterBlockComment", `/* reviewed */ await raw.unsafe${UPDATE}`],
    ["optionalCall", `await raw?.unsafe${UPDATE}`],
    ["typeofThenCall", `if (typeof raw.unsafe === "function") await raw.unsafe${UPDATE}`],
    ["aliasedAsRawClient", 'import { asRawClient as arc } from "./x";\nconst c = arc(db);\n'],
    ["asRawClientReference", "const arc = asRawClient;\n"],
    ["namespaceAsRawClient", "const c = db.asRawClient(ctx.db);\n"],
  ])("%s is reported", async (_name, source) => {
    const report = await scan({ "src/x.ts": source });
    expect(report.summary.disallowed).toBeGreaterThan(0);
  });

  test("a tagged write after a block comment on the same line is reported", async () => {
    const source = "/* reviewed */ await raw`UPDATE read_x SET a = 1`;\n";
    expect((await scan({ "src/x.ts": source })).summary.byKind.tagged_write).toBe(1);
  });

  test("comments, strings, plain imports are not reported; a glob hides no later code", async () => {
    const report = await scan({
      "src/clean.ts":
        'import { asRawClient } from "./x";\n' +
        "export { asRawClient };\n" +
        "// raw.unsafe(sql)\n" +
        "/*\n * raw.unsafe(sql)\n */\n" +
        'const doc = "call raw.unsafe(sql) here";\n' +
        "const o = { unsafe: 1 };\n" +
        'const isRunner = "unsafe" in raw && typeof raw.unsafe === "function";\n' +
        'const isKeyed = typeof (raw["unsafe"]) === "function";\n',
      "src/glob.ts": `const g = "src/**/*.ts";\nawait raw.unsafe${UPDATE}`,
    });
    expect(report.hits.map((h) => h.file)).toEqual(["src/glob.ts"]);
  });

  test("a marker on the line above suppresses a spelling the old regex missed", async () => {
    const source = `// kumiko-lint-ignore raw-sql reviewed one-off\nawait raw["unsafe"]${UPDATE}`;
    const report = await scan({ "src/x.ts": source });
    expect(report.summary.byBucket.marker).toBe(1);
    expect(report.summary.disallowed).toBe(0);
  });
});

describe("kumiko-lint-ignore raw-sql marker", () => {
  const scanSrc = (source: string) => scan({ "src/x.ts": source }, ["src", "bin"]);
  const QUERY_FILE = "packages/framework/src/db/queries/event-store.ts";

  test("no marker → reported as disallowed", async () => {
    const report = await scanSrc(RAW_CLIENT_SELECT);
    expect(report.summary.disallowed).toBeGreaterThan(0);
    expect(report.summary.byBucket.marker).toBe(0);
  });

  test.each([
    [
      "on the SAME line",
      'await asRawClient(tx).unsafe("SELECT 1"); // kumiko-lint-ignore raw-sql PII re-encryption\n',
    ],
    [
      "on the line ABOVE",
      `// kumiko-lint-ignore raw-sql PII re-encryption, see #1263\n${RAW_CLIENT_SELECT}`,
    ],
  ])("marker with reason %s → suppressed", async (_name, source) => {
    const report = await scanSrc(source);
    expect(report.summary.disallowed).toBe(0);
    expect(report.summary.byBucket.marker).toBeGreaterThan(0);
  });

  test("bare marker WITHOUT a reason → still reported", async () => {
    const report = await scanSrc(`// kumiko-lint-ignore raw-sql\n${RAW_CLIENT_SELECT}`);
    expect(report.summary.disallowed).toBeGreaterThan(0);
  });

  test("allowlisted path stays suppressed regardless of marker", async () => {
    const report = await scan({ [QUERY_FILE]: RAW_CLIENT_SELECT }, WORKSPACE_DIRS);
    expect(report.summary.byBucket.allowed).toBeGreaterThan(0);
    expect(report.summary.disallowed).toBe(0);
  });

  test("allowlisted path stays allowed even with a marker present", async () => {
    const source = `// kumiko-lint-ignore raw-sql justified\n${RAW_CLIENT_SELECT}`;
    const report = await scan({ [QUERY_FILE]: source }, WORKSPACE_DIRS);
    // Allowlist precedence: hit is "allowed", not "marker".
    expect(report.summary.byBucket.allowed).toBeGreaterThan(0);
    expect(report.summary.byBucket.marker).toBe(0);
    expect(report.summary.disallowed).toBe(0);
  });

  test("/__tests__/ paths stay excluded regardless of marker", async () => {
    const report = await scan({ "src/__tests__/x.ts": RAW_CLIENT_SELECT }, ["src", "bin"]);
    expect(report.summary.disallowed).toBe(0);
    expect(report.summary.byBucket.tests).toBeGreaterThan(0);
  });
});

// The multi-repo "framework sibling checkout" fixture from infra doesn't apply to this
// single-repo package (resolveRepoRoots() only ever resolves the repo cwd sits in) — covered
// instead by deterministic tmp-repo RepoCheck fixtures, at the same seam `kumiko check` uses.
describe("check.run — RepoCheck seam", () => {
  test("kumiko-platform (sqlScanDirsFor === []) is skipped, not vacuous", async () => {
    const root = fixtureRoot("kumiko-platform", "/nonexistent", {
      kind: "app",
      sourceRoots: ["src"],
      testGlobs: ["src/**/*.test.ts"],
    });
    const outcome = await check.run([root]);
    expect(outcome.notApplicable).toBe(true);
    expect(outcome.violations).toEqual([]);
  });

  test("an app repo whose source roots are all missing is vacuous, not skipped", async () => {
    const root = appRoot(makeRepo({ "unrelated/readme.txt": "x" }), ["src", "bin"]);
    const outcome = await check.run([root]);
    expect(outcome.notApplicable).toBe(false);
    expect(outcome.matchedFiles).toBe(0);
    const [result] = await runRepoChecks([check], [root]);
    expect(result?.ok).toBe(false);
  });

  test("an unsafe() call outside the allowlist is a blocking violation", async () => {
    const outcome = await check.run([appRoot(makeRepo({ "src/feature.ts": UNSAFE_SELECT }))]);
    expect(outcome.notApplicable).toBe(false);
    expect(outcome.violations).toHaveLength(1);
    expect(outcome.violations[0]?.file).toBe("src/feature.ts");
    expect(outcome.violations[0]?.message).toBe('[unsafe] await client.unsafe("SELECT 1");');
  });

  test("wildcard source roots from the manifest expand to relative dirs", async () => {
    const dir = makeRepo({
      "packages/a/src/x.ts": "export const a = 1;\n",
      "packages/b/src/y.ts": "export const b = 1;\n",
      "bin/backfill.ts": UNSAFE_SELECT,
    });
    const root = appRoot(dir, ["packages/*/src", "bin", "missing/src"], ["**/*.test.ts"]);
    expect(sqlScanDirsFor(root)).toEqual(["bin", "packages/a/src", "packages/b/src"]);
    const outcome = await check.run([root]);
    expect(outcome.matchedFiles).toBe(3);
    expect(outcome.violations).toHaveLength(1);
    expect(outcome.violations[0]?.file).toBe("bin/backfill.ts");
  });

  test("an allowlisted db/queries file scans clean", async () => {
    const dir = makeRepo({ "src/db/queries/event-store.ts": UNSAFE_SELECT });
    const outcome = await check.run([appRoot(dir)]);
    expect(outcome.violations).toEqual([]);
    expect(outcome.matchedFiles).toBe(1);
  });
});

describe("tagged-template write SQL", () => {
  test("flags a write on a raw runner without .unsafe, also verb on the next line", async () => {
    const report = await scan({
      "src/a.ts": "await raw`UPDATE read_x SET a = 1`;\n",
      "src/b.ts": "await tx`\n  INSERT INTO read_x (a) VALUES (1)\n`;\n",
      "src/c.ts": "await raw`TRUNCATE read_x`;\n",
    });
    expect(report.summary.byKind.tagged_write).toBe(3);
    expect(report.summary.disallowed).toBe(3);
  });

  test("ignores reads and untagged templates; a marked write stays suppressed", async () => {
    const report = await scan({
      "src/a.ts":
        "await raw`SELECT * FROM read_x`;\n" +
        "const sqlText = `UPDATE read_x SET a = 1`;\n" +
        "function f() { return `UPDATE read_x SET a = 1`; }\n",
      "src/b.ts":
        "// kumiko-lint-ignore raw-sql reviewed one-off\nawait raw`UPDATE read_x SET a = 1`;\n",
    });
    expect(report.summary.byKind.tagged_write).toBe(1);
    expect(report.summary.byBucket.marker).toBe(1);
    expect(report.summary.disallowed).toBe(0);
  });
});

describe("seeds are scanned whatever the manifest lists", () => {
  test("sqlScanDirsFor adds an existing seeds dir, and its raw SQL is a violation", async () => {
    const dir = makeRepo({
      "src/x.ts": "export const a = 1;\n",
      "seeds/fix.ts": 'await raw.unsafe("UPDATE read_x SET a = 1");\n',
    });
    const root = appRoot(dir, ["src"], ["**/*.test.ts"]);
    expect(sqlScanDirsFor(root)).toEqual(["src", "seeds"]);
    const outcome = await check.run([root]);
    expect(outcome.violations).toHaveLength(1);
    expect(outcome.violations[0]?.file).toBe("seeds/fix.ts");
  });
});

describe("collectRawSqlFindings", () => {
  test("finds disallowed hits in a fixture repo", async () => {
    const root = appRoot(makeRepo({ "src/feature.ts": RAW_CLIENT_SELECT }));
    const findings = await collectRawSqlFindings([root]);
    // asRawClient(...) and .unsafe(...) on the same line are 2 distinct pattern hits.
    expect(findings).toHaveLength(2);
    expect(findings.every((f) => f.repo === "app-repo")).toBe(true);
  });
});

describe("raw-sql marker baseline", () => {
  const BASELINE = ".kumiko-raw-sql-baseline.json";
  const MARKER = "// kumiko-lint-ignore raw-sql needs FOR UPDATE\n";
  const MARKED = `${MARKER}${UNSAFE_SELECT}`;
  const KEY = "src/x.ts::needs FOR UPDATE";
  const CLEAN = "export const x = 1;\n";

  let logSpy: ReturnType<typeof spyOn<Console, "log">>;
  beforeEach(() => {
    logSpy = spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => logSpy.mockRestore());

  function markerRepo(files: Record<string, string>, baseline?: Record<string, number>) {
    const frozen = { format: 1, generated: "2026-01-01", total: 0, perFile: baseline };
    const dir = makeRepo({
      ...files,
      ...(baseline !== undefined && { [BASELINE]: JSON.stringify(frozen) }),
    });
    return { dir, root: appRoot(dir) };
  }
  const violationsOf = async (files: Record<string, string>, baseline?: Record<string, number>) =>
    (await check.run([markerRepo(files, baseline).root])).violations;

  test("no baseline file → the marker is a violation", async () => {
    const violations = await violationsOf({ "src/x.ts": MARKED });
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("without a baseline file");
  });

  test("no baseline file and no markers → passes without a warning", async () => {
    expect(await violationsOf({ "src/x.ts": CLEAN })).toEqual([]);
    expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining("No baseline found"));
  });

  test("baseline present but marker missing from it → violation at the marker line", async () => {
    const violations = await violationsOf({ "src/x.ts": MARKED }, {});
    expect(violations).toHaveLength(1);
    expect(violations[0]?.line).toBe(1);
    expect(violations[0]?.message).toContain("raw-sql marker(s) over baseline");
  });

  test("matching (file, reason) in the baseline → ok", async () => {
    expect(await violationsOf({ "src/x.ts": MARKED }, { [KEY]: 1 })).toEqual([]);
  });

  test("a baseline entry for a marker that is gone fails as stale", async () => {
    const violations = await violationsOf({ "src/x.ts": CLEAN }, { [KEY]: 1 });
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("under baseline");
  });

  test("same file with a reworded reason → violation", async () => {
    const violations = await violationsOf({ "src/x.ts": MARKED }, { "src/x.ts::other reason": 1 });
    const messages = violations.map((violation) => violation.message);
    expect(messages).toHaveLength(2);
    expect(messages.filter((message) => message.includes("over baseline"))).toHaveLength(1);
    expect(messages.filter((message) => message.includes("under baseline"))).toHaveLength(1);
  });

  test("a line with asRawClient(db).unsafe( plus marker counts once", async () => {
    const source = `${MARKER}await asRawClient(db).unsafe("SELECT 1");\n`;
    expect(await violationsOf({ "src/x.ts": source }, { [KEY]: 1 })).toEqual([]);
  });

  test("markers in allowlisted paths and __tests__ are not counted", async () => {
    const files = {
      "src/db/queries/q.ts": MARKED,
      "src/__tests__/t.ts": MARKED,
      "src/ok.ts": "export const a = 1;\n",
    };
    expect(await violationsOf(files, {})).toEqual([]);
  });

  test("writeBaseline freezes the current markers", async () => {
    const { dir, root } = markerRepo({ "src/x.ts": MARKED });
    await check.writeBaseline?.([root]);
    expect(existsSync(join(dir, BASELINE))).toBe(true);
    const written = JSON.parse(readFileSync(join(dir, BASELINE), "utf-8"));
    expect(written).toEqual({ format: 1, perFile: { [KEY]: 1 } });
    expect((await check.run([root])).violations).toEqual([]);
  });
});
