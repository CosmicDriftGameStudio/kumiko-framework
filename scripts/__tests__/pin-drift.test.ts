import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

// publish-with-oidc.sh's pin-drift guard runs scripts/pin-drift.jq. It must let an
// independently-versioned package through (cli@0.2.x correctly pinning
// dev-server@0.67.x) while still catching a stale/lagging internal pin (#410:
// framework@0.50 when the release is 0.67). Regressing the guard to compare each
// pin against the depending package's OWN version silently re-breaks cli
// publishing — this pins both ends of that behaviour against the real .jq program.

const PROGRAM = fileURLToPath(new URL("../pin-drift.jq", import.meta.url));

function hasJq(): boolean {
  try {
    execFileSync("jq", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// This suite guards the pin-drift check itself — a silent skip when `jq` is
// missing would look green while providing zero protection. Fail loudly instead.
if (!hasJq()) {
  throw new Error("pin-drift.jq guard test requires `jq` on PATH (CI images ship it; `brew install jq` locally)");
}

const FW = "@cosmicdrift/kumiko-framework";
const DEV_SERVER = "@cosmicdrift/kumiko-dev-server";

const EXPECTED = {
  [DEV_SERVER]: "0.67.0",
  [FW]: "0.67.0",
} as const;

const EXPECTED_RANGE_ERA = {
  [FW]: "0.354.0",
} as const;

type Manifest = Partial<
  Record<"dependencies" | "peerDependencies" | "optionalDependencies", Record<string, string>>
>;

function runGuard(manifest: Manifest, expected: Record<string, string>): string {
  return execFileSync(
    "jq",
    ["-r", "--argjson", "expected", JSON.stringify(expected), "-f", PROGRAM],
    { input: JSON.stringify(manifest), encoding: "utf8" },
  ).trim();
}

function peer(range: string): Manifest {
  return { peerDependencies: { [FW]: range } };
}

describe("pin-drift.jq guard", () => {
  // An empty report means the manifest passes.
  test.each<[string, Manifest, string]>([
    ["independent version line (cli pins dev-server@0.67) passes clean",
      { dependencies: { [DEV_SERVER]: "0.67.0" } }, ""],
    ["stale internal pin is reported as drift",
      { dependencies: { [FW]: "0.50.0" } }, `${FW}@0.50.0 (expected 0.67.0)`],
    ["unsubstituted workspace:* is reported as drift",
      { dependencies: { [FW]: "workspace:*" } }, `${FW}@workspace:* (expected 0.67.0)`],
    ["external @cosmicdrift dep outside the workspace is skipped",
      { dependencies: { "@cosmicdrift/some-external": "1.2.3" } }, ""],
    ["lockstep deps all at the release version pass clean",
      { dependencies: { [FW]: "0.67.0", [DEV_SERVER]: "0.67.0" } }, ""],
    ["peerDependency drift is reported",
      { peerDependencies: { [DEV_SERVER]: "0.66.0" } }, `${DEV_SERVER}@0.66.0 (expected 0.67.0)`],
    ["peerDependency at the release version with a caret range (workspace:^ substitution) passes clean",
      { peerDependencies: { [DEV_SERVER]: "^0.67.0" } }, ""],
    ["stale peerDependency is still reported even with a caret range",
      { peerDependencies: { [DEV_SERVER]: "^0.66.0" } }, `${DEV_SERVER}@^0.66.0 (expected 0.67.0)`],
    ["optionalDependency drift is reported (same treatment as dependencies/peerDependencies)",
      { optionalDependencies: { [FW]: "0.60.0" } }, `${FW}@0.60.0 (expected 0.67.0)`],
  ])("%s", (_case, manifest, report) => {
    expect(runGuard(manifest, EXPECTED)).toBe(report);
  });

  test.each<[string, string, string]>([
    ["peer caret at the release version passes clean", "^0.354.0", ""],
    ["stale peer caret is reported as drift", "^0.353.0", `${FW}@^0.353.0 (expected 0.354.0)`],
    ["explicit peer range containing the release version is not drift", ">=0.353.0 <1.0.0", ""],
    ["narrow peer range containing the release version is not drift", ">=0.354.0 <0.355.0", ""],
    ["peer range below the release version is drift",
      ">=0.100.0 <0.200.0", `${FW}@>=0.100.0 <0.200.0 (expected 0.354.0)`],
    ["peer range above the release version is drift",
      ">=0.355.0", `${FW}@>=0.355.0 (expected 0.354.0)`],
    ["peer range ending right before the release version is drift",
      ">=0.353.0 <=0.353.9", `${FW}@>=0.353.0 <=0.353.9 (expected 0.354.0)`],
    ["peer range * has no recognizable lower bound and is drift", "*", `${FW}@* (expected 0.354.0)`],
    ["peer range 0.x has no recognizable lower bound and is drift", "0.x", `${FW}@0.x (expected 0.354.0)`],
    ["|| union with one alternative containing the release version is not drift",
      ">=0.1.0 <0.2.0 || >=0.354.0", ""],
    ["|| union with no alternative containing the release version is drift",
      ">=0.1.0 <0.2.0 || >=0.355.0", `${FW}@>=0.1.0 <0.2.0 || >=0.355.0 (expected 0.354.0)`],
  ])("%s", (_case, range, report) => {
    expect(runGuard(peer(range), EXPECTED_RANGE_ERA)).toBe(report);
  });
});
