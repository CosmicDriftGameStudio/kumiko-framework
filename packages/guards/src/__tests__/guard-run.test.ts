import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  ALL_REPO_KINDS,
  type AstGuard,
  buildSharedProject,
  classifyRun,
  filesForGuard,
  isExternalSourcePath,
  isOutsideRepoRoot,
  isSecurityGuard,
  runGuards,
} from "../_lib/guard-kit";
import { resolveRepoRoots } from "../_lib/roots";
import { type ScanSpec, scanFiles } from "../_lib/scan-scope";
import { guard as importExtensions } from "../guard-import-extensions";
import { guard as internalSubpathImports } from "../guard-internal-subpath-imports";
import {
  createGuard as createTailwindScanSurfaceGuard,
  guard as tailwindScanSurfaceGuard,
} from "../guard-tailwind-scan-surface";
import type { RepoManifest } from "../repo-manifest/index.ts";
import { GUARDS } from "../run-guards";
import { UI_GUARDS } from "../run-ui-guards";
import { rootOf } from "./_rule-stage";
import { writeRepo } from "./parent-workspace-fixture";
import { memoryProject, useTempDirs, writeFiles } from "./source-fixtures";

const tempDir = useTempDirs();
const originalCwd = process.cwd();
afterEach(() => process.chdir(originalCwd));

describe("security guards", () => {
  const names = ["Direct-Entity-Writes Guard", "Tenant-Escalation Guard"];

  // The unset default would skip tooling repos, so they name every repo kind explicitly.
  test("exactly these guards are security:true, and they scan every repo kind", () => {
    const flagged = GUARDS.filter(isSecurityGuard);
    expect(flagged.map((guard) => guard.name).sort()).toEqual(names);
    expect(flagged.map((guard) => guard.security)).toStrictEqual([true, true]);
    expect(flagged.map((guard) => guard.scan.kinds)).toStrictEqual([
      ALL_REPO_KINDS,
      ALL_REPO_KINDS,
    ]);
  });

  test.each(names)("%s reaches the src/ of a flat app repo without git", (name) => {
    const app = join(tempDir("security-guards-"), "money-horse");
    writeRepo(app, { name: "money-horse", layout: "flat" });
    process.chdir(app);
    const scans = GUARDS.filter((guard) => guard.name === name).map((guard) => guard.scan);
    const files = scans.flatMap((scan) => scanFiles(scan, resolveRepoRoots()));
    expect(files).toEqual([join(app, "src/index.ts")]);
  });
});

describe("runGuards", () => {
  test.each([
    [
      { globCount: 4, matchedFiles: 0 },
      { notApplicable: false, vacuous: true },
    ],
    [
      { globCount: 0, matchedFiles: 0 },
      { notApplicable: true, vacuous: false },
    ],
    [
      { globCount: 4, matchedFiles: 1 },
      { notApplicable: false, vacuous: false },
    ],
  ])("globs without matches fail, a missing target repo does not: %j", (run, expected) => {
    expect(classifyRun(run)).toEqual(expected);
  });

  test("the guard list can be imported without side effects", () => {
    expect(GUARDS.length).toBeGreaterThan(5);
    expect(new Set(GUARDS.map((guard) => guard.name)).size).toBe(GUARDS.length);
  });

  test("a guard whose scan resolution throws fails alone, its siblings still run", () => {
    const throwingGuard: AstGuard = {
      name: "undecidable-guard",
      get scan(): ScanSpec {
        throw new Error("scan resolution boom");
      },
      run: () => ({ violations: [] }),
    };
    const dir = tempDir("vacuity-floor-", { "packages/pkg/src/index.ts": "export {};\n" });
    const roots = [rootOf("library", dir)];
    const project = buildSharedProject([throwingGuard, importExtensions], roots);
    expect(filesForGuard(project, importExtensions, roots)).toHaveLength(1);

    const [thrown, sibling] = runGuards([throwingGuard, importExtensions], project, { roots });
    const error = expect.stringContaining("scan resolution boom");
    expect(thrown).toMatchObject({ name: "undecidable-guard", ok: false, error });
    expect(sibling?.name).toBe(importExtensions.name);
    expect(sibling?.error).toBeUndefined();
  });

  test("a root outside the standard layout keeps findings attributable", () => {
    const root = rootOf("app", "/private/tmp/claude-501/scratchpad/wt/solon", "solon");
    const file = join(root.absPath, "src/rogue/other.ts");
    const project = memoryProject({
      [file]: `
        import { anything } from "@cosmicdrift/kumiko-framework/internal/testing";
        void anything;
      `,
    });
    const scan = () => [{ root, files: [file], sourceSurface: 1 }];
    const [result] = runGuards([internalSubpathImports], project, { roots: [root], scan });
    expect(result?.error).toBeUndefined();
    const reported = result?.outcome?.violations.map((violation) => violation.file);
    expect(reported).toEqual(["src/rogue/other.ts"]);
  });
});

// A guard run in `<parent>/.wt/<repo>` (or any repo inside a parent workspace) must see exactly
// what a fresh CI checkout sees: files of neighbour repos are external, like a package under
// node_modules. Real directories on disk, no fs mocks.
describe("a repo inside a parent workspace", () => {
  const manifest: RepoManifest = {
    kind: "app",
    sourceRoots: ["src"],
    testGlobs: ["src/**/*.{test,integration}.{ts,tsx}"],
  };
  const FRAMED_SECTION = "export function NotesSection() { return <Card>x</Card>; }\n";
  const clientPlugin = (specifier: string) => `import { NotesSection } from "${specifier}";
export function demoClient() {
  return { extensionSectionComponents: { notes: NotesSection } };
}
`;

  let parent = "";
  const app = (...segments: string[]) => join(parent, "app", ...segments);
  const neighbor = (...segments: string[]) => join(parent, ".wt", "neighbor-x", ...segments);

  beforeEach(() => {
    parent = tempDir("repo-root-boundary-", { "package.json": '{"name":"cosmicdriftgamestudio"}' });
    writeRepo(app(), { name: "app", layout: { manifest } });
    writeRepo(neighbor(), { name: "neighbor", layout: { manifest } });
    writeFiles(neighbor(), {
      "src/notes-section.tsx": FRAMED_SECTION,
      "src/raw.tsx": "export function Raw() { return <button>x</button>; }\n",
    });
    process.chdir(app());
  });

  const sharedProjectFiles = () =>
    buildSharedProject(UI_GUARDS)
      .getSourceFiles()
      .map((source) => source.getFilePath());

  // `resolvedNeighborFiles` stand in for what ts-morph adds to the project lazily once a guard
  // touches the type checker: the import follower then finds the target.
  function uiViolationFiles(resolvedNeighborFiles: readonly string[] = []): string[] {
    const project = buildSharedProject(UI_GUARDS);
    for (const file of resolvedNeighborFiles) project.addSourceFileAtPath(file);
    // The default tailwind guard froze the framework repo's baseline at import time; the fixture
    // repo has its own (empty) one.
    const guards = UI_GUARDS.map((guard) =>
      guard === tailwindScanSurfaceGuard
        ? createTailwindScanSurfaceGuard({ baselineRoot: app() })
        : guard,
    );
    return runGuards(guards, project).flatMap((result) =>
      (result.outcome?.violations ?? []).map((violation) => violation.file),
    );
  }
  const isForeign = (file: string) => file.includes("neighbor") || file.includes("notes-section");

  test("neighbour files are outside, own files and the root itself are not", () => {
    expect(isOutsideRepoRoot(neighbor("src/raw.tsx"))).toBe(true);
    expect(isOutsideRepoRoot(join(parent, "app-sibling/x.ts"))).toBe(true);
    expect(isOutsideRepoRoot(app("src/index.ts"))).toBe(false);
    expect(isOutsideRepoRoot(app())).toBe(false);
  });

  test("node_modules and neighbour files are external, own files are not", () => {
    expect(isExternalSourcePath(app("node_modules/pkg/index.tsx"))).toBe(true);
    expect(isExternalSourcePath(neighbor("src/raw.tsx"))).toBe(true);
    expect(isExternalSourcePath(app("src/index.ts"))).toBe(false);
  });

  test("a symlink into the neighbour counts as outside and adds nothing to the project", () => {
    symlinkSync(neighbor("src"), app("src", "linked"));
    expect(isOutsideRepoRoot(app("src", "linked", "raw.tsx"))).toBe(true);
    const files = sharedProjectFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => file.startsWith(neighbor()))).toEqual([]);
  });

  test("the app's import into the neighbour is not followed and brings no finding", () => {
    const plugin = clientPlugin("../../../.wt/neighbor-x/src/notes-section");
    writeFiles(app(), { "src/web/client-plugin.tsx": plugin });
    expect(uiViolationFiles([neighbor("src/notes-section.tsx")]).filter(isForeign)).toEqual([]);
  });

  test("a workspace-linked package is external, under the link and the real path", () => {
    const link = app("node_modules/@scope/neighbor");
    writeFiles(neighbor(), { "package.json": '{"name":"@scope/neighbor"}' });
    writeFiles(app(), {
      "src/web/client-plugin.tsx": clientPlugin("@scope/neighbor/src/notes-section"),
      "node_modules/@scope/other/package.json": "{}",
    });
    symlinkSync(neighbor(), link);

    expect(isExternalSourcePath(join(link, "src/raw.tsx"))).toBe(true);
    const files = sharedProjectFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter(isForeign)).toEqual([]);
    const throughLink = uiViolationFiles([join(link, "src/notes-section.tsx")]);
    const throughRealPath = uiViolationFiles([neighbor("src/notes-section.tsx")]);
    expect([...throughLink, ...throughRealPath].filter(isForeign)).toEqual([]);
  });

  test("control: the same framed component inside the repo is still flagged", () => {
    writeFiles(app(), {
      "src/notes-section.tsx": FRAMED_SECTION,
      "src/web/client-plugin.tsx": clientPlugin("../notes-section"),
    });
    expect(uiViolationFiles().some((file) => file.includes("notes-section"))).toBe(true);
  });
});
