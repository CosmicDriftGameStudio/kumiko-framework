import { beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import {
  analyse,
  baselineCounts,
  createGuard,
  type SourceCoverageFinding,
  scanPublishedScanSurface,
  scanSourceCoverage,
  sourceCoverageBaselineCounts,
} from "../guard-tailwind-scan-surface";
import { fixtureRoot } from "./parent-workspace-fixture";
import { memoryProject, useTempDirs, writeFiles } from "./source-fixtures";

const tempDir = useTempDirs();

// Each test gets an empty tmp baseline root; the repo's own baselines are never touched.
let baselineRoot: string;
let guard: ReturnType<typeof createGuard>;
beforeEach(() => {
  baselineRoot = tempDir("tailwind-scan-surface-baseline-");
  guard = createGuard({ baselineRoot });
});

function writeBaseline(perFile: Record<string, number>): void {
  const baseline = { format: 1, generated: "2026-01-01", total: 0, perFile };
  writeFiles(baselineRoot, {
    ".kumiko-tailwind-scan-surface-baseline.json": JSON.stringify(baseline),
  });
}

const FLAT_APP_MANIFEST = {
  kind: "app" as const,
  sourceRoots: ["src"],
  testGlobs: ["src/**/*.{test,integration}.{ts,tsx}"],
};

const RELATIVE_TARGET_FILE = "packages/bundled-features/src/demo/web/x.tsx";
const TARGET_FILE = path.join(process.cwd(), RELATIVE_TARGET_FILE);
const ALLOW_FILE = path.join(process.cwd(), "packages/renderer-web/src/widgets/y.tsx");
const SAMPLES_ALLOW_FILE = path.join(process.cwd(), "samples/apps/demo/src/screen.tsx");

const ROGUE = 'export function X() { return <div className="rogue-token" />; }';
const EMPTY_ALLOW = 'export const x = "";';

type RunOptions = {
  readonly allow?: string;
  readonly targetFile?: string;
  readonly allowFile?: string;
  readonly roots?: Parameters<typeof guard.run>[1];
};

function runFor(target: string, options: RunOptions = {}) {
  const { allow = EMPTY_ALLOW, targetFile = TARGET_FILE, allowFile = ALLOW_FILE } = options;
  const warnSpy = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    const project = memoryProject({ [targetFile]: target, [allowFile]: allow });
    const sources = [targetFile, allowFile].map((f) => project.getSourceFileOrThrow(f));
    const outcome = guard.run(sources, options.roots);
    return { warnings, violations: outcome.violations.length };
  } finally {
    console.warn = warnSpy;
  }
}

const div = (className: string) =>
  `export function X() { return <div className="${className}" />; }`;

describe("guard-tailwind-scan-surface", () => {
  test("flags a className token missing from the allow-surface", () => {
    const { warnings } = runFor(div("mb-2 rogue-token"), { allow: 'export const x = "mb-2";' });
    expect(warnings.some((w) => w.includes('"rogue-token"'))).toBe(true);
    expect(warnings.some((w) => w.includes('"mb-2"'))).toBe(false);
  });

  test("modifier prefixes are NOT stripped — hover:mb-2 is distinct from mb-2", () => {
    const { warnings } = runFor(div("hover:mb-2"), { allow: 'export const x = "mb-2";' });
    expect(warnings.some((w) => w.includes('"hover:mb-2"'))).toBe(true);
  });

  const CN_ALLOW = `import { cn } from "x";
export function Y({ active }: { active: boolean }) {
  return <span className={cn("rogue-token", active && "flex")} />;
}`;
  const CN_TARGET = `import { cn } from "x";
export function X() { return <div className={cn("rogue-token")} />; }`;
  const IGNORED_TARGET = `export function X() {
  return (
    // kumiko-lint-ignore tailwind-scan-surface Brand-Ausnahme
    <div className="rogue-token" />
  );
}`;
  const testFile = "packages/bundled-features/src/demo/web/__tests__/x.test.tsx";

  test.each<[string, string, RunOptions]>([
    [
      "a token present as a plain className string on the scan surface",
      div("mb-2"),
      { allow: 'export function Y() { return <span className="mb-2 flex" />; }' },
    ],
    [
      "a token only reachable via cn(...) on the scan surface (allow-set is generous)",
      ROGUE,
      { allow: CN_ALLOW },
    ],
    ["V1 scope: className={cn(...)} in bundled-features is not extracted", CN_TARGET, {}],
    ["an ignore-tag on the previous line", IGNORED_TARGET, {}],
    [
      "a test file under bundled-features",
      ROGUE,
      { targetFile: path.join(process.cwd(), testFile) },
    ],
    [
      "a token fed into the allow-set by samples/**/src",
      ROGUE,
      {
        allow: 'export function Y() { return <span className="rogue-token" />; }',
        allowFile: SAMPLES_ALLOW_FILE,
      },
    ],
  ])("no warning for %s", (_name, target, options) => {
    expect(runFor(target, options).warnings).toHaveLength(0);
  });

  test("classifies files against the runner's roots, not the cwd repo", () => {
    // A multi-root runner can hand in a checkout outside cwd; its path holds a
    // `packages/` segment before the repo's own, which the marker fallback misreads.
    const parkedRoot = fixtureRoot("kumiko-framework", "/virtual/packages/wt/kumiko-framework", {
      kind: "framework",
      sourceRoots: ["packages/*/src", "samples"],
      testGlobs: ["packages/*/src/**/*.{test,integration}.{ts,tsx}"],
    });
    const { warnings } = runFor(ROGUE, {
      targetFile: path.join(parkedRoot.absPath, RELATIVE_TARGET_FILE),
      allowFile: path.join(parkedRoot.absPath, "packages/renderer-web/src/widgets/y.tsx"),
      roots: [parkedRoot],
    });
    expect(warnings.some((w) => w.includes('"rogue-token"'))).toBe(true);
  });

  test("without a baseline file, a flagged token fails as unfrozen", () => {
    const { warnings, violations } = runFor(ROGUE);
    expect(warnings.some((w) => w.includes('"rogue-token"'))).toBe(true);
    expect(violations).toBeGreaterThan(0);
  });

  test("with a baseline, a new flagged token fails as a regression", () => {
    writeBaseline({});
    expect(runFor(ROGUE).violations).toBeGreaterThan(0);
  });

  test("with a baseline covering the existing count, no new violations", () => {
    writeBaseline({ [RELATIVE_TARGET_FILE]: 1 });
    expect(runFor(ROGUE).violations).toBe(0);
  });
});

describe("baselineCounts", () => {
  test("counts findings per file", () => {
    const file = "packages/bundled-features/src/a/web/x.tsx";
    const finding = (line: number) => ({ file, line, token: "rogue-token" });
    expect(baselineCounts([finding(1), finding(9)])).toEqual({ [file]: 2 });
  });
});

// The app-side rules below reproduce the kumiko-designer and kumiko-ai-agent cases as isolated
// fixtures instead of depending on real sibling checkouts on disk.
const DESIGNER = "@cosmicdriftgamestudio/kumiko-designer";
const DESIGNER_DIR = `node_modules/${DESIGNER}`;
const DESIGNER_SRC_GLOB =
  '@source "../node_modules/@cosmicdriftgamestudio/kumiko-designer/src/**/*.{ts,tsx}";';
const CLASSNAME_TSX = 'export function PatternForm() { return <div className="min-w-[16rem]" />; }';
const RENDERER_IMPORT = '@import "@cosmicdrift/kumiko-renderer/web/styles.css";';
const OWN_SOURCE = '@source "./**/*.{ts,tsx}";';

const packageJson = (dependency: string) =>
  JSON.stringify({ name: "studio-fixture", dependencies: { [dependency]: "^1.0.0" } });

function studioRoot(files: Record<string, string>) {
  const appRoot = tempDir("tailwind-app-", files);
  return fixtureRoot("studio-fixture", appRoot, FLAT_APP_MANIFEST);
}

const flagsDesigner = (root: ReturnType<typeof studioRoot>) =>
  scanSourceCoverage([root]).some((f) => f.packageName === DESIGNER);

// Cross-package @source coverage: a consuming app (studio, publicstatus, …) must @source every
// Framework/Enterprise package it imports that ships .tsx className usage.
describe("scanSourceCoverage", () => {
  const designerApp = (extraSourceEntry = "") =>
    studioRoot({
      "package.json": packageJson(DESIGNER),
      "src/styles.css": [RENDERER_IMPORT, OWN_SOURCE, extraSourceEntry].join("\n"),
      [`${DESIGNER_DIR}/src/web/pattern-form.tsx`]: CLASSNAME_TSX,
    });

  test("flags an enterprise package with className .tsx and no @source entry", () => {
    expect(flagsDesigner(designerApp())).toBe(true);
  });

  test("an @source entry for the package clears the finding", () => {
    const entry = `@source "./${DESIGNER_DIR}/src/**/*.{ts,tsx}";`;
    expect(flagsDesigner(designerApp(entry))).toBe(false);
  });

  test("a package without any className .tsx needs no @source entry", () => {
    const root = studioRoot({
      "package.json": packageJson("@cosmicdrift/kumiko-headless"),
      "src/styles.css": `${RENDERER_IMPORT}\n${OWN_SOURCE}\n`,
      "node_modules/@cosmicdrift/kumiko-headless/src/index.ts": "export const x = 1;",
    });
    expect(scanSourceCoverage([root])).toEqual([]);
  });

  test("an app without the renderer web @source convention is out of scope", () => {
    const root = designerApp();
    writeFiles(root.absPath, { "src/styles.css": "body { margin: 0; }" });
    expect(scanSourceCoverage([root])).toEqual([]);
  });

  test("a repo whose manifest is not a flat src/ layout is skipped entirely", () => {
    const frameworkRoot = fixtureRoot("framework-fixture", designerApp().absPath, {
      kind: "framework",
      sourceRoots: ["packages/*/src", "samples", "scripts"],
      testGlobs: ["packages/*/src/**/*.{test,integration}.{ts,tsx}"],
    });
    expect(scanSourceCoverage([frameworkRoot])).toEqual([]);
  });
});

// Coverage can also come through the app's `@import` chain — the imported CSS's OWN @source lines,
// resolved relative to where it actually lives on disk in this install layout (e.g. apps that only
// @import the renderer's web stylesheet need no line of their own once it has one).
describe("scanSourceCoverage — @import chain resolution", () => {
  const RENDERER = "node_modules/@cosmicdrift/kumiko-renderer";
  const SHIM = "node_modules/@cosmicdrift/kumiko-renderer-web";
  const WEB_IMPORT = "@cosmicdrift/kumiko-renderer/web/styles.css";
  const COVERING =
    '@source "../../../../@cosmicdriftgamestudio/kumiko-designer/src/**/*.{ts,tsx}";';
  const MISSING_DIR =
    '@source "../../../../@cosmicdriftgamestudio/kumiko-designer-does-not-exist/src/**/*.{ts,tsx}";';

  const exportsJson = (exports: Record<string, string>) => JSON.stringify({ exports });
  const chainApp = (rendererWebSourceEntry: string, appImport: string) =>
    studioRoot({
      "package.json": packageJson(DESIGNER),
      "src/styles.css": [`@import "${appImport}";`, OWN_SOURCE].join("\n"),
      [`${DESIGNER_DIR}/src/web/pattern-form.tsx`]: CLASSNAME_TSX,
      [`${RENDERER}/package.json`]: exportsJson({ "./web/styles.css": "./src/web/styles.css" }),
      [`${RENDERER}/src/web/styles.css`]: `${OWN_SOURCE}\n${rendererWebSourceEntry}\n`,
      [`${SHIM}/package.json`]: exportsJson({ "./styles.css": "./src/styles.css" }),
      [`${SHIM}/src/styles.css`]: `@import "${WEB_IMPORT}";\n`,
    });

  test.each<[string, string, string, boolean]>([
    [
      "an @source line in the imported CSS resolving to the package's dir clears the finding",
      COVERING,
      WEB_IMPORT,
      false,
    ],
    [
      "the deprecated renderer-web stylesheet counts through its own @import",
      COVERING,
      "@cosmicdrift/kumiko-renderer-web/styles.css",
      false,
    ],
    // Today's designer case.
    ["no @source line anywhere in the import chain still flags it", "", WEB_IMPORT, true],
    [
      "an @source line whose resolved path does not exist in this layout is no coverage",
      MISSING_DIR,
      WEB_IMPORT,
      true,
    ],
  ])("%s", (_name, entry, appImport, flagged) => {
    expect(flagsDesigner(chainApp(entry, appImport))).toBe(flagged);
  });
});

// An @source line can resolve on disk and still match nothing once the referenced package comes
// from a registry instead of a workspace symlink — a tarball only ships what `files` allowlists.
describe("scanPublishedScanSurface", () => {
  function publishedApp(filesField?: readonly string[], extraSourceEntry = "") {
    const manifest = { name: DESIGNER, version: "0.31.0", files: filesField };
    const appRoot = tempDir("tailwind-published-", {
      "src/styles.css": [DESIGNER_SRC_GLOB, extraSourceEntry].join("\n"),
      [`${DESIGNER_DIR}/package.json`]: JSON.stringify(manifest),
    });
    return fixtureRoot("app-fixture", appRoot, FLAT_APP_MANIFEST);
  }
  const designerFinding = (root: ReturnType<typeof publishedApp>) =>
    scanPublishedScanSurface([root]).find((f) => f.packageName === DESIGNER);

  test("only a src glob, files=[dist] → finding", () => {
    const finding = designerFinding(publishedApp(["dist"]));
    expect(finding?.segment).toBe("src");
    expect(finding?.filesField).toEqual(["dist"]);
  });

  const DIST_GLOB = `@source "../${DESIGNER_DIR}/dist/**/*.js";`;
  test.each<[string, readonly string[] | undefined, string]>([
    ["a second glob hits a published path (dist)", ["dist"], DIST_GLOB],
    ["files already includes src", ["src", "LICENSE"], ""],
    ["package.json has no files field (publishes everything)", undefined, ""],
    ["a framework-style package already publishes src", ["src", "README.md", "LICENSE"], ""],
  ])("no finding when %s", (_name, filesField, extraSourceEntry) => {
    expect(designerFinding(publishedApp(filesField, extraSourceEntry))).toBeUndefined();
  });

  // A warning is exactly what let the problem go unnoticed, so this must be a hard failure.
  test("a src-only glob is a real GuardOutcome violation via analyse(), not just a warning", () => {
    const outcome = analyse([], true, [publishedApp(["dist"])]);
    expect(
      outcome.violations.some(
        (v) => v.message.includes(DESIGNER) && v.message.includes("only publishes [dist]"),
      ),
    ).toBe(true);
  });
});

describe("sourceCoverageBaselineCounts", () => {
  test("counts findings per file", () => {
    const finding: SourceCoverageFinding = {
      file: "src/styles.css",
      line: 1,
      packageName: DESIGNER,
      example: "src/web/x.tsx",
    };
    expect(sourceCoverageBaselineCounts([finding])).toEqual({ "src/styles.css": 1 });
  });
});
