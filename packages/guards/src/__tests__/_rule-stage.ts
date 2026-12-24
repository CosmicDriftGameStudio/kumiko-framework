import { relative } from "node:path";
import type { AstGuard, GuardViolation, RepoCheck, RepoCheckOutcome } from "../_lib/guard-kit";
import type { RepoRoot } from "../_lib/roots";
import { type ScanSpec, scanFiles } from "../_lib/scan-scope";
import { loadRepoManifest } from "../repo-manifest/index.ts";
import { fixtureRoot } from "./parent-workspace-fixture";
import { memoryProject, useTempDirs, writeFiles } from "./source-fixtures";

const LAYOUT = {
  app: { sourceRoots: ["src"], testGlobs: ["src/**/*.test.ts"] },
  appWithBin: { sourceRoots: ["src", "bin"], testGlobs: ["src/**/*.test.ts"] },
  framework: { sourceRoots: ["packages/*/src"], testGlobs: ["packages/*/src/**/*.test.ts"] },
  library: { sourceRoots: ["packages/*/src"], testGlobs: ["packages/*/src/**/*.test.ts"] },
};

type RootKind = keyof typeof LAYOUT;

/** A repo root of the given kind with that kind's usual source and test globs. */
export const rootOf = (kind: RootKind, absPath: string, name = `fixture-${kind}`) =>
  fixtureRoot(name, absPath, { kind: kind === "appWithBin" ? "app" : kind, ...LAYOUT[kind] });

/** Runs a source rule over in-memory files (path -> source) and returns what it reports. */
export function violationsOf(
  guard: Pick<AstGuard, "run">,
  files: Record<string, string>,
  roots?: readonly RepoRoot[],
): readonly GuardViolation[] {
  return guard.run(memoryProject(files).getSourceFiles(), roots).violations;
}

/** Only the texts of `violationsOf`. String(): Bun's toEqual([]) accepts [undefined]. */
export const messagesOf = (...args: Parameters<typeof violationsOf>): string[] =>
  violationsOf(...args).map((violation) => String(violation.message));

/** Writes `paths` and the manifest into `dir`, returns which of them the scan covers. */
export function scannedFiles(
  scan: ScanSpec,
  dir: string,
  paths: readonly string[],
  manifest: Record<string, unknown>,
): string[] {
  writeFiles(dir, Object.fromEntries(paths.map((path) => [path, "export {};\n"])));
  writeFiles(dir, { "kumiko.json": JSON.stringify(manifest) });
  const loaded = loadRepoManifest(dir);
  return scanFiles(scan, [fixtureRoot("scanned", dir, loaded.manifest)]).map((file) =>
    relative(dir, file),
  );
}

/** Returns a runner that writes `files` into a fresh repo and runs the check on it. */
export function checkRunner(check: RepoCheck, defaultKind: RootKind = "app") {
  const tempDir = useTempDirs();
  return async (files: Record<string, string>, kind = defaultKind): Promise<RepoCheckOutcome> =>
    check.run([rootOf(kind, tempDir("repo-check-", files))]);
}
