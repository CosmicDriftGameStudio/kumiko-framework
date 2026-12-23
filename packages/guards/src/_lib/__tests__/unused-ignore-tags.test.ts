import { describe, expect, test } from "bun:test";
import { SyntaxKind } from "ts-morph";
import { memoryProject } from "../../__tests__/source-fixtures";
import { guard as i18nUiStringsGuard } from "../../guard-i18n-ui-strings";
import type { RepoKind } from "../../repo-manifest/index.ts";
import { type AstGuard, type RunResult, runGuards } from "../guard-kit";
import { hasIgnoreTag } from "../ignore-tag";
import type { RepoRoot } from "../roots";
import type { RootScan, ScanSpec } from "../scan-scope";
import { UNUSED_IGNORE_TAGS_CHECK } from "../unused-ignore-tags";

const SOURCE_SPEC: ScanSpec = { scope: "source", extensions: ["ts", "tsx"] };
const DEMO_TAG = "kumiko-lint-ignore demo-slug";

function repoRoot(name: string, absPath: string, kind: RepoKind = "app"): RepoRoot {
  return {
    name,
    absPath,
    kind,
    manifest: { kind, sourceRoots: ["src"], testGlobs: ["src/**/*.test.ts"] },
    manifestSource: "derived",
  };
}

const demoGuard: AstGuard = {
  name: "demo",
  ignoreTag: DEMO_TAG,
  scan: SOURCE_SPEC,
  run: (files) => ({
    violations: files.flatMap((sf) =>
      sf
        .getDescendantsOfKind(SyntaxKind.CallExpression)
        .filter((call) => call.getExpression().getText() === "flagMe")
        .filter((call) => !hasIgnoreTag(call, DEMO_TAG))
        .map((call) => ({
          file: sf.getFilePath(),
          line: call.getStartLineNumber(),
          message: "flagMe() call",
        })),
    ),
  }),
};

function runWith(
  guards: readonly AstGuard[],
  sources: Readonly<Record<string, string>>,
): RunResult[] {
  const root = repoRoot("demo-app", "/repo");
  return runGuards(guards, memoryProject(sources), {
    roots: [root],
    scan: (): readonly RootScan[] => {
      const files = Object.keys(sources);
      return [{ root, files, sourceSurface: files.length }];
    },
  });
}

const unusedResult = (results: readonly RunResult[]) =>
  results.find((r) => r.name === UNUSED_IGNORE_TAGS_CHECK);
const unusedViolations = (results: readonly RunResult[]) =>
  unusedResult(results)?.outcome?.violations;

const REASON = "a reason with several words";
const NO_CALL = "export const x = 1;\n";
/** A single source file: a marker for `slugs`, followed by `next`. */
const marked = (slugs: string, next = NO_CALL) => ({
  "/repo/src/a.ts": `// kumiko-lint-ignore ${slugs} ${REASON}\n${next}`,
});

const silentGuard = (name: string, ignoreTag?: string): AstGuard => ({
  name,
  ignoreTag,
  scan: SOURCE_SPEC,
  run: () => ({ violations: [] }),
});

describe("unused-ignore-tags", () => {
  test("reports only the marker that suppressed nothing", () => {
    const results = runWith([demoGuard], {
      "/repo/src/a.ts": [
        "// kumiko-lint-ignore demo-slug the call is intentional here",
        "flagMe();",
        "// kumiko-lint-ignore demo-slug nothing to suppress below this line",
        "const x = 1;",
        "export { x };",
      ].join("\n"),
    });
    expect(results.find((r) => r.name === "demo")?.outcome?.violations).toHaveLength(0);
    expect(unusedResult(results)?.ok).toBe(false);
    expect(unusedViolations(results)).toHaveLength(1);
    expect(unusedViolations(results)?.[0]?.line).toBe(3);
  });

  test("a multi-slug marker counts when its slug list contains the guard's slug", () => {
    const used = runWith([demoGuard], marked("other-slug,demo-slug", "flagMe();\n"));
    expect(unusedViolations(used)).toHaveLength(0);

    const dead = runWith([demoGuard], marked("other-slug,demo-slug"));
    expect(unusedViolations(dead)).toHaveLength(1);
    expect(unusedViolations(dead)?.[0]?.message).toContain("demo-slug");
  });

  test("a guard that throws reports none of its markers", () => {
    const throwing: AstGuard = {
      ...silentGuard("throwing", DEMO_TAG),
      run: () => {
        throw new Error("boom");
      },
    };
    const results = runWith([throwing], marked("demo-slug"));
    expect(results.find((r) => r.name === "throwing")?.ok).toBe(false);
    expect(unusedViolations(results)).toHaveLength(0);
  });

  test("a run limited to some guards leaves the markers of the guards that did not run alone", () => {
    const otherGuard = silentGuard("other", "kumiko-lint-ignore other-slug");
    const sources = marked("other-slug");

    expect(unusedViolations(runWith([demoGuard], sources))).toHaveLength(0);
    expect(unusedViolations(runWith([demoGuard, otherGuard], sources))).toHaveLength(1);
  });

  test("a placeholder marker in a doc comment is skipped", () => {
    const results = runWith([demoGuard], {
      "/repo/src/a.ts": `/** Use \`kumiko-lint-ignore demo-slug <reason>\` to allow a call. */\n${NO_CALL}`,
    });
    expect(unusedViolations(results)).toHaveLength(0);
  });

  test("no unused-ignore-tags result when no guard declares an ignoreTag", () => {
    const results = runWith([silentGuard("plain")], { "/repo/src/a.ts": NO_CALL });
    expect(unusedResult(results)).toBeUndefined();
  });

  test("real i18n-ui-strings guard: a marker above an exempt header title is unused", () => {
    const marker =
      "kumiko-lint-ignore i18n-ui-strings brand name stays untranslated in every locale";
    const results = runWith([i18nUiStringsGuard], {
      "/repo/src/web/page.tsx": [
        "export const screen = r.screen({",
        `  // ${marker}`,
        '  header: { title: "Acme" },',
        "});",
        "export const view = () => (",
        "  <div>",
        `    {/* ${marker} */}`,
        "    <p>Hello world</p>",
        "  </div>",
        ");",
      ].join("\n"),
    });
    expect(
      results.find((r) => r.name === i18nUiStringsGuard.name)?.outcome?.violations,
    ).toHaveLength(0);
    expect(unusedViolations(results)).toHaveLength(1);
    expect(unusedViolations(results)?.[0]?.line).toBe(2);
  });
});
