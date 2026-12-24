import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
/** Shared integration-test wiring for CLI + package.json scripts. */

export const INTEGRATION_RUNNER = "scripts/run-integration-tests.ts";
export const INTEGRATION_PERF_ENV = "KUMIKO_PERF_GATE";

export type IntegrationRunMode = "bulk" | "perf";

/** Wall-clock perf gates — isolated from bulk integration via `test:integration:perf`. */
export function isIntegrationPerfFile(filePath: string): boolean {
  const base = filePath.split("/").pop() ?? filePath;
  return base.includes("perf") && base.endsWith(".integration.test.ts");
}

// Files that spawn a cold `bun` subprocess per test under the per-test budget. A scaffolded
// app's `kumiko check guards` builds a TypeScript program over the framework sources, which
// takes ~2 s alone but blows the budget when three other --parallel workers own the runner's
// cores; so does the cold start of a whole app (bin/main.ts). They run after the bulk lane
// without --parallel, like the perf gates.
export const SUBPROCESS_INTEGRATION_FILES: ReadonlySet<string> = new Set([
  "packages/cli/src/__tests__/scaffold-check.integration.test.ts",
  "packages/create-kumiko-app/src/__tests__/yes-scaffold-boot.integration.test.ts",
  "packages/dev-server/src/__tests__/scaffold-app-boot.integration.test.ts",
  "samples/recipes/env-composition/src/__tests__/dry-run-boot.integration.test.ts",
]);

export function isSubprocessIntegrationFile(filePath: string): boolean {
  return SUBPROCESS_INTEGRATION_FILES.has(filePath);
}

export function integrationRunModeFromArgv(argv: readonly string[]): IntegrationRunMode {
  if (argv.includes("--perf")) return "perf";
  if (process.env[INTEGRATION_PERF_ENV] === "1") return "perf";
  return "bulk";
}

export type BunTestRunTotals = {
  pass: number;
  fail: number;
  tests: number;
  files: number;
};

/** Parse the trailing bun test summary block from a bun test run's output. */
export function parseBunTestRunOutput(output: string): BunTestRunTotals | null {
  const ranMatches = [...output.matchAll(/Ran (\d+) tests? across (\d+) files?\./g)];
  const lastRan = ranMatches.at(-1);
  if (!lastRan) return null;

  const tests = Number(lastRan[1]);
  const files = Number(lastRan[2]);
  const idx = output.lastIndexOf(lastRan[0]);
  const tail = output.slice(Math.max(0, idx - 400), idx);

  const passMatch = tail.match(/(?<!\d)(\d+) pass/);
  const failMatch = tail.match(/(?<!\d)(\d+) fail/);

  return {
    pass: passMatch ? Number(passMatch[1]) : 0,
    fail: failMatch ? Number(failMatch[1]) : 0,
    tests,
    files,
  };
}

export type IntegrationDiscovery = {
  includedFiles: string[];
  /** Bulk mode only: run after `includedFiles`, without --parallel. */
  subprocessFiles?: string[];
};

export type IntegrationShard = { readonly index: number; readonly total: number };

const SHARD_FLAG_PREFIX = "--shard=";

export function isIntegrationShardFlag(arg: string): boolean {
  return arg.startsWith(SHARD_FLAG_PREFIX);
}

/** Parses `N/M` (1-based, like `bun test --shard`); throws on anything else. */
export function parseIntegrationShard(raw: string): IntegrationShard {
  const match = /^(\d+)\/(\d+)$/.exec(raw);
  const index = match ? Number(match[1]) : 0;
  const total = match ? Number(match[2]) : 0;
  if (index < 1 || total < 1 || index > total) {
    throw new Error(`Invalid shard "${raw}": expected N/M with 1 <= N <= M`);
  }
  return { index, total };
}

export function integrationShardFromArgv(argv: readonly string[]): IntegrationShard | null {
  const flag = argv.find(isIntegrationShardFlag);
  return flag === undefined ? null : parseIntegrationShard(flag.slice(SHARD_FLAG_PREFIX.length));
}

// Round-robin over the sorted list: heavy suites cluster per directory, so interleaving evens the
// shards out, and every runner derives the same split from the same checkout.
export function selectShardFiles(files: readonly string[], shard: IntegrationShard): string[] {
  return [...files].sort(compareByCodepoint).filter((_, i) => i % shard.total === shard.index - 1);
}

/** The subprocess lane is not split: it runs once, in the first shard. */
export function shardRunsSubprocessLane(shard: IntegrationShard | null): boolean {
  return shard === null || shard.index === 1;
}
