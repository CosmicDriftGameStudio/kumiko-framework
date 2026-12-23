import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { type AstGuard, checkRootFloor, runGuards } from "../_lib/guard-kit";
import { findLocalRepo, type RepoRoot } from "../_lib/roots";
import { keepsRootKind, type ScanSpec, scanFiles, scanRoots } from "../_lib/scan-scope";
import { guard as htmlEscape } from "../guard-html-escape";
import { guard as internalSubpathImports } from "../guard-internal-subpath-imports";
import { loadRepoManifest, type RepoManifest, RepoManifestError } from "../repo-manifest/index.ts";
import { GUARDS } from "../run-guards";
import { memoryProject, useTempDirs, writeFiles } from "./source-fixtures";

const tempDir = useTempDirs();
const SOURCE: ScanSpec = { scope: "source", extensions: ["ts"] };
const APP: RepoManifest = { kind: "app", sourceRoots: ["src"], testGlobs: ["src/**/*.test.ts"] };
const TOOLING: RepoManifest = { ...APP, kind: "tooling" };

// A temp checkout holding the listed (empty) source files and optionally a kumiko.json.
function checkout(prefix: string, files: string[], manifest?: RepoManifest): string {
  const sources = Object.fromEntries(files.map((file) => [file, "export {};\n"]));
  return tempDir(prefix, {
    ...sources,
    ...(manifest !== undefined && { "kumiko.json": JSON.stringify(manifest, null, 2) }),
  });
}

/** Builds a RepoRoot straight from a real on-disk manifest — no package.json/repo-marker gate, just what scan-scope itself needs. */
function rootAt(name: string, absPath: string): RepoRoot {
  const loaded = loadRepoManifest(absPath);
  return {
    name,
    absPath,
    kind: loaded.manifest.kind,
    manifest: loaded.manifest,
    manifestSource: loaded.source,
  };
}

const under = (dir: string, ...files: string[]) => files.map((file) => join(dir, file)).sort();

describe("scanRoots/scanFiles — framework layout with excludes + frameworkWithin (a)", () => {
  test("packages/*/src + samples are scanned, node_modules excluded, frameworkWithin narrows", () => {
    const dir = checkout(
      "scan-scope-fw-",
      [
        "packages/pkgA/src/index.ts",
        "packages/pkgA/src/node_modules/dep/index.ts",
        "samples/demo/app.ts",
      ],
      {
        kind: "framework",
        sourceRoots: ["packages/*/src", "samples"],
        testGlobs: ["packages/*/src/**/*.{test,integration}.{ts,tsx}"],
        excludes: ["**/node_modules/**"],
      },
    );
    const root = rootAt("kumiko-framework", dir);

    expect(scanFiles(SOURCE, [root])).toEqual(
      under(dir, "packages/pkgA/src/index.ts", "samples/demo/app.ts"),
    );
    const narrowed: ScanSpec = { ...SOURCE, frameworkWithin: ["packages/pkgA/**"] };
    expect(scanFiles(narrowed, [root])).toEqual(under(dir, "packages/pkgA/src/index.ts"));
  });
});

describe("scanRoots/scanFiles — without manifest, within is sourceRoot-relative (b, c)", () => {
  test.each<[string, string, string, string, string]>([
    [
      "flat app: derives src/ as the sole sourceRoot",
      "app",
      "brand-new-app",
      "src/features/t/web/screen.tsx",
      "src/lib/util.ts",
    ],
    [
      "multi-package: derives packages/*/src, within matches relative to each src",
      "library",
      "kumiko-enterprise",
      "packages/designer/src/features/t/web/screen.tsx",
      "packages/designer/src/lib/util.ts",
    ],
  ])("%s", (_name, kind, repo, webFile, otherFile) => {
    const dir = checkout("scan-scope-derived-", [webFile, otherFile]);
    const root = rootAt(repo, dir);
    expect(root.manifestSource).toBe("derived");
    expect<string>(root.kind).toBe(kind);

    const spec: ScanSpec = { scope: "source", extensions: ["ts", "tsx"], within: ["**/web/**"] };
    expect(scanFiles(spec, [root])).toEqual(under(dir, webFile));
  });
});

describe("scanRoots/scanFiles — tests scope uses testGlobs + extension filter (d)", () => {
  test("only testGlobs hits of the requested extensions are returned", () => {
    const tests = ["src/a.test.ts", "src/a.test.tsx", "src/a.integration.ts"];
    const dir = checkout("scan-scope-tests-", ["src/a.ts", ...tests], {
      ...APP,
      testGlobs: ["src/**/*.{test,integration}.{ts,tsx}"],
    });
    const root = rootAt("money-horse", dir);

    expect(scanFiles({ scope: "tests", extensions: ["ts"] }, [root])).toEqual(
      under(dir, "src/a.integration.ts", "src/a.test.ts"),
    );
    expect(scanFiles({ scope: "tests", extensions: ["ts", "tsx"] }, [root])).toEqual(
      under(dir, ...tests),
    );
  });
});

describe("kumiko.json with a path escaping the repo root (e)", () => {
  test("resolution throws RepoManifestError instead of silently accepting it", () => {
    const dir = tempDir("scan-scope-invalid-", {
      "package.json": JSON.stringify({ name: "bad-manifest-repo" }),
      "kumiko.json": JSON.stringify({ ...APP, sourceRoots: ["../x"] }),
    });
    expect(() => findLocalRepo(dir)).toThrow(RepoManifestError);
  });
});

describe("symlink escapes are never scanned (f)", () => {
  test.each<[string, (outside: string) => string, string]>([
    ["directory", (outside) => outside, "linked-dir"],
    ["file", (outside) => join(outside, "secret.ts"), "linked.ts"],
  ])(
    "a symlinked %s inside src pointing outside the root is not scanned",
    (_name, target, link) => {
      const outside = checkout("scan-scope-outside-", ["secret.ts"]);
      const dir = checkout("scan-scope-sym-", ["src/kept.ts"], APP);
      symlinkSync(target(outside), join(dir, "src", link));
      const root = rootAt("brand-new-app", dir);

      expect(scanFiles(SOURCE, [root])).toEqual(under(dir, "src/kept.ts"));
    },
  );
});

describe("security guards ignore manifest excludes beyond node_modules/dist", () => {
  test("a security scan still sees an excluded path; a normal scan does not", () => {
    const dir = checkout(
      "scan-scope-sec-",
      ["src/index.ts", "src/vendored/lib.ts", "src/node_modules/dep/index.ts", "src/dist/out.ts"],
      { ...APP, excludes: ["**/node_modules/**", "**/dist/**", "src/vendored/**"] },
    );
    const root = rootAt("some-app", dir);

    expect(scanFiles(SOURCE, [root])).toEqual(under(dir, "src/index.ts"));
    expect(scanFiles(SOURCE, [root], { security: true })).toEqual(
      under(dir, "src/index.ts", "src/vendored/lib.ts"),
    );
  });
});

describe("kinds filter excludes roots (g)", () => {
  const toolingCheckout = () => checkout("scan-scope-tooling-", ["src/a.ts"], TOOLING);
  const toolingRoot = () => rootAt("tooling-repo", toolingCheckout());

  test("a root whose kind is not in spec.kinds is dropped entirely, not just narrowed", () => {
    const appRoot = rootAt("app-repo", checkout("scan-scope-kindsapp-", ["src/a.ts"]));
    const libDir = checkout("scan-scope-kindslib-", ["packages/x/src/a.ts"]);
    const libRoot = rootAt("lib-repo", libDir);

    const scans = scanRoots({ ...SOURCE, kinds: ["library"] }, [appRoot, libRoot]);
    expect(scans.map((s) => s.root.name)).toEqual(["lib-repo"]);
  });

  test("a tooling root is dropped when kinds is omitted", () => {
    expect(scanRoots(SOURCE, [toolingRoot()]).map((s) => s.root.name)).toEqual([]);
  });

  test("security guards and the secret-handling scanners scan a tooling root", () => {
    const root = toolingRoot();
    const securityShaped = [
      ...GUARDS.filter((guard) => guard.security === true),
      htmlEscape,
      internalSubpathImports,
    ];
    expect(securityShaped.length).toBeGreaterThanOrEqual(4);
    for (const guard of securityShaped) {
      expect({ guard: guard.name, scanned: keepsRootKind(guard.scan, root) }).toEqual({
        guard: guard.name,
        scanned: true,
      });
    }
  });

  test("a tooling root is scanned once a guard names it in kinds", () => {
    const dir = toolingCheckout();
    const spec: ScanSpec = { ...SOURCE, kinds: ["tooling"] };
    expect(scanFiles(spec, [rootAt("tooling-repo", dir)])).toEqual(under(dir, "src/a.ts"));
  });
});

describe("D4 floor — a root with declared sourceRoots but no .ts/.tsx (h)", () => {
  const floorGuard = (scan: ScanSpec): AstGuard => ({
    name: "floor-guard",
    scan,
    run: () => ({ violations: [] }),
  });

  test("checkRootFloor names the root, runGuards fails with violatingRoots", () => {
    const dir = checkout("scan-scope-empty-", [], APP);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFiles(dir, { "src/README.md": "no source here\n" });
    const root = rootAt("empty-app", dir);

    const guard = floorGuard(SOURCE);
    const scans = scanRoots(guard.scan, [root]);
    expect(scans[0]?.sourceSurface).toBe(0);
    expect(checkRootFloor(guard, scans).violatingRoots).toEqual(["empty-app"]);

    const [result] = runGuards([guard], memoryProject({}), { roots: [root] });
    expect(result?.ok).toBe(false);
    expect(result?.violatingRoots).toEqual(["empty-app"]);
  });

  test("tests scope has no comparable floor", () => {
    const root = rootAt("no-tests-app", checkout("scan-scope-notests-", ["src/a.ts"], APP));
    const guard = floorGuard({ scope: "tests", extensions: ["ts"] });
    const scans = scanRoots(guard.scan, [root]);
    expect(checkRootFloor(guard, scans).violatingRoots).toEqual([]);
  });
});

describe('scope "source+tests"', () => {
  test("delivers source files and test files outside sourceRoots, deduplicated", () => {
    const files = ["src/a.test.ts", "src/a.ts", "tests/b.test.ts"];
    const dir = checkout("scan-scope-source-tests-", files, {
      ...APP,
      testGlobs: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    });
    const root = rootAt("app", dir);

    const spec: ScanSpec = { scope: "source+tests", extensions: ["ts"] };
    expect(scanFiles(spec, [root])).toEqual(under(dir, ...files));
    expect(scanFiles(SOURCE, [root])).not.toContain(join(dir, "tests/b.test.ts"));
  });
});
