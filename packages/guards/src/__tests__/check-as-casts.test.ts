import { beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { SyntaxKind } from "ts-morph";
import {
  type BoundaryReason,
  type Category,
  categorize,
  collect,
  getFileDefaultReason,
  legitCountsByPackage,
  loadBaseline,
  reportBaseline,
} from "../check-as-casts";
import { memoryProject, useTempDirs, writeFiles } from "./source-fixtures";

type CastSite = Parameters<typeof reportBaseline>[0][number];

const suspectSite = (file: string, line = 4): CastSite => ({
  file,
  line,
  category: "suspect-narrow",
  source: "x",
  target: "string",
  full: "x as string",
});
const boundarySite = (file: string, line: number, boundaryReason?: string): CastSite => ({
  ...suspectSite(file, line),
  category: "legit-boundary",
  target: "Foo",
  full: "x as Foo",
  ...(boundaryReason === undefined ? {} : { boundaryReason }),
});

const FRAMEWORK_FILE = "packages/framework/src/x/cast.ts";
const HANDLERS = "packages/x/src/features/t/handlers";
const PAYLOAD_CAST = `declare const event: { payload: unknown };
// @cast-boundary engine-payload
export const y = event.payload as { a: string };`;

describe("As-Casts Audit", () => {
  test.each<[category: Category, name: string, file: string, source: string]>([
    [
      "suspect-narrow",
      "a narrowing cast on a bare identifier",
      FRAMEWORK_FILE,
      "declare const x: unknown;\nexport const y = x as string;",
    ],
    ["legit-const", "`x as const`", FRAMEWORK_FILE, 'export const y = "a" as const;'],
    [
      "legit-boundary",
      "a cast marked as boundary",
      FRAMEWORK_FILE,
      `declare const result: { data: unknown };
// @cast-boundary db-row
export const y = result.data as Record<string, unknown>;`,
    ],
    ["suspect-general", "event.payload in a handler", `${HANDLERS}/save.write.ts`, PAYLOAD_CAST],
    [
      "suspect-general",
      "query.payload in a handler",
      `${HANDLERS}/list.query.ts`,
      PAYLOAD_CAST.replaceAll("event", "query"),
    ],
    [
      "legit-boundary",
      "event.payload in a projection",
      "packages/x/src/features/t/projections/p.ts",
      PAYLOAD_CAST,
    ],
  ])("%s: %s", (category, _name, file, source) => {
    const sourceFile = memoryProject({ [file]: source }).getSourceFileOrThrow(file);
    const cast = sourceFile.getFirstDescendantByKindOrThrow(SyntaxKind.AsExpression);
    expect(categorize(cast)).toBe(category);
  });

  test("counts legit casts per package and category, ignoring siblings", () => {
    const bridge = (file: string): CastSite => ({ ...suspectSite(file), category: "legit-bridge" });
    const counts = legitCountsByPackage([
      bridge("packages/renderer/src/a.ts"),
      bridge("packages/renderer/src/deep/b.ts"),
      boundarySite("packages/renderer/src/c.ts", 3, "error-details"),
      boundarySite("packages/types/src/d.ts", 4, "error-details"),
      bridge("../other/packages/x/src/e.ts"),
      suspectSite("packages/renderer/src/f.ts"),
    ]);
    expect(counts).toEqual({
      "packages/renderer:legit-bridge": 2,
      "packages/renderer:legit-boundary": 1,
      "packages/types:legit-boundary": 1,
    });
  });

  test.each<[file: string, reason: BoundaryReason | null]>([
    ["feature-ast/src/extractors/hooks.ts", "schema-walk"],
    ["feature-ast/src/parse.ts", "schema-walk"],
    ["feature-ast/src/codemod/pipeline-codemod.ts", null],
    ["feature-ast/src/scripts/codemod/db-factory.ts", null],
    ["feature-ast/src/pattern-library/library.ts", null],
    ["framework/src/engine/feature-ast/parse.ts", null],
  ])("default reason of %s is %p", (file, reason) => {
    expect(getFileDefaultReason(`/repo/packages/${file}`)).toBe(reason);
  });
});

describe("cast baseline file", () => {
  const BASELINE = ".kumiko-cast-baseline.json";
  const REWRITE = '`bun kumiko-guards guards --write-baseline --guard="As-Casts Audit"`';
  const tempDir = useTempDirs();
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = tempDir("cast-baseline-");
    file = join(dir, BASELINE);
  });

  const write = (content: unknown) => writeFiles(dir, { [BASELINE]: JSON.stringify(content) });
  const freeze = (perFile: Record<string, Record<string, number>>) =>
    write({ format: 2, generated: "x", totalSuspect: 0, perFile });

  test("a merge conflict yields a violation naming the file, not a throw", () => {
    writeFiles(dir, {
      [BASELINE]: '<<<<<<< HEAD\n{"format":2}\n=======\n{"format":2}\n>>>>>>> main\n',
    });
    const violations = reportBaseline([], file);
    expect(violations.map((violation) => violation.file)).toEqual([file]);
    expect(violations[0]?.message).toContain(`Cannot read cast baseline ${file}`);
    expect(violations[0]?.message).toContain(REWRITE);
  });

  test("a wrongly shaped perFile is invalid", () => {
    write({ format: 2, generated: "x", totalSuspect: 1, perFile: { a: { b: "1" } } });
    expect(loadBaseline(file).kind).toBe("invalid");
    expect(reportBaseline([], file)).toHaveLength(1);
  });

  test("an outdated format is a violation, not a silent pass", () => {
    write({ format: 1, perFile: {} });
    expect(loadBaseline(file).kind).toBe("format-drift");
    expect(reportBaseline([], file)).toEqual([
      expect.objectContaining({ file, message: expect.stringContaining("format drift") }),
    ]);
  });

  test("a valid baseline loads and reports no violations", () => {
    freeze({});
    expect(loadBaseline(file).kind).toBe("ok");
    expect(reportBaseline([], file)).toEqual([]);
  });

  test("a baseline without generated and totalSuspect loads", () => {
    write({ format: 2, perFile: { "src/a.ts": { string: 1 } } });
    expect(loadBaseline(file).kind).toBe("ok");
    expect(reportBaseline([suspectSite("src/a.ts")], file)).toEqual([]);
  });

  test("more suspect casts than frozen are reported at the first new cast", () => {
    freeze({ "src/a.ts": { string: 1 } });
    const sites = [suspectSite("src/a.ts", 5), suspectSite("src/a.ts", 9)];
    const violations = reportBaseline(sites, file);
    expect(violations).toEqual([expect.objectContaining({ file: "src/a.ts", line: 9 })]);
    expect(violations[0]?.message).toContain("as string");
    expect(violations[0]?.message).toContain("baseline=1, current=2");
    expect(violations[0]?.message).toContain("@cast-boundary");
    expect(violations[0]?.message).toContain(REWRITE);
    expect(violations[0]?.message).not.toContain("packages/guards/src");
  });

  test("fewer suspect casts than frozen are a stale baseline", () => {
    freeze({ "src/a.ts": { string: 3 } });
    const violations = reportBaseline([suspectSite("src/a.ts", 5)], file);
    expect(violations).toEqual([expect.objectContaining({ file: "src/a.ts", line: 5 })]);
    expect(violations[0]?.message).toContain("under baseline");
    expect(violations[0]?.message).toContain("baseline=3 current=1");
    expect(violations[0]?.message).toContain(REWRITE);
    expect(violations[0]?.message).not.toContain("packages/guards/src");
  });

  test("re-indenting a multi-line cast target does not read as a regression", () => {
    const siteWith = (indent: string) => {
      const source = `declare const x: unknown;
export const y = x as {
${indent}a: string;
${indent}b: number;
};`;
      const project = memoryProject({ [FRAMEWORK_FILE]: source });
      return collect(project.getSourceFileOrThrow(FRAMEWORK_FILE));
    };
    const [first] = siteWith("  ");
    const reindented = siteWith("      ");
    expect(reindented.map((site) => site.target)).toEqual([first?.target ?? "missing"]);
    freeze({ "src/a.ts": { [first?.target ?? ""]: 1 } });
    expect(
      reportBaseline(
        reindented.map((s) => ({ ...s, file: "src/a.ts" })),
        file,
      ),
    ).toEqual([]);
  });

  test("without a baseline a suspect cast is a violation, a sibling's is not", () => {
    expect(reportBaseline([suspectSite("a.ts", 1)], file)).toHaveLength(1);
    expect(reportBaseline([suspectSite("../sibling/src/a.ts")], file)).toEqual([]);
  });

  test("without a baseline an unknown boundary reason is a violation", () => {
    expect(reportBaseline([boundarySite("src/a.ts", 4, "made-up")], file)).toEqual([
      expect.objectContaining({
        message: expect.stringContaining("Unknown @cast-boundary reason"),
      }),
    ]);
  });

  test.each([
    ["an unknown", boundarySite("src/a.ts", 4, "made-up"), "made-up"],
    ["a missing", boundarySite("src/a.ts", 4), ""],
  ])("next to a baseline %s boundary reason is a violation", (_name, site, message) => {
    freeze({});
    expect(reportBaseline([site], file)).toEqual([
      expect.objectContaining({ line: 4, message: expect.stringContaining(message) }),
    ]);
  });

  test.each([
    ["a known boundary reason", boundarySite("src/a.ts", 4, "db-row")],
    ["a sibling's unknown reason", boundarySite("../sibling/src/a.ts", 4, "made-up")],
    ["a sibling's suspect cast", suspectSite("../sibling/src/a.ts")],
  ])("next to a baseline %s is no violation", (_name, site) => {
    freeze({});
    expect(reportBaseline([site], file)).toEqual([]);
  });
});
