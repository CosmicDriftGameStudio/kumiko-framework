import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Runs the whole publish-with-oidc.sh against a two-package fixture repo with
// npm, bun and git replaced by stubs, so the asserted npm argv is exactly what
// a CI run would send. The canary channel must never name `latest`.

const SCRIPTS_DIR = fileURLToPath(new URL("..", import.meta.url));
const COPIED_SCRIPTS = ["publish-with-oidc.sh", "pack-with-publish-config.sh", "pin-drift.jq"] as const;

const NPM_STUB = `#!/usr/bin/env bash
echo "$*" >> "$STUB_CALL_LOG"
case "$1" in
  view)
    spec="$2"
    if [ "$3" = "versions" ]; then
      tarball="$(echo "\${spec#@}" | tr / -)-"
      if grep -q "^publish .*$tarball" "$STUB_CALL_LOG"; then
        echo "\${STUB_VERSIONS_AFTER_PUBLISH:-\${STUB_VERSIONS:-[]}}"
        exit 0
      fi
      if [ -n "\${STUB_VERSIONS_SNAPSHOT_FAILS:-}" ]; then
        echo "npm error code E503" >&2
        exit 1
      fi
      echo "\${STUB_VERSIONS:-[]}"
      exit 0
    fi
    if [ "$3" = "deprecated" ]; then exit 0; fi
    if [ "$3" = "dist-tags.latest" ]; then
      if [ -n "\${STUB_LATEST_AFTER_PUBLISH:-}" ] && grep -q '^publish ' "$STUB_CALL_LOG"; then
        echo "$STUB_LATEST_AFTER_PUBLISH"
        exit 0
      fi
      if [ -n "\${STUB_LATEST_LOOKUP_FAILS:-}" ]; then
        echo "npm error code E503" >&2
        exit 1
      fi
      if [ -n "\${STUB_LATEST:-}" ]; then echo "$STUB_LATEST"; exit 0; fi
      echo "npm error code E404" >&2
      exit 1
    fi
    if [ "$3" = "dist-tags.next" ]; then
      if [ -n "\${STUB_NEXT_LOOKUP_FAILS:-}" ]; then
        echo "npm error code E503" >&2
        exit 1
      fi
      if [ -n "\${STUB_NEXT:-}" ]; then echo "$STUB_NEXT"; fi
      exit 0
    fi
    if [[ "\${spec#@}" == *@* ]]; then
      if printf '%s\\n' "\${STUB_PUBLISHED:-}" | grep -qxF "$spec"; then echo "\${spec##*@}"; exit 0; fi
      exit 1
    fi
    if printf '%s\\n' "\${STUB_UNRELEASED_NAMES:-}" | grep -qxF "$spec"; then
      echo "npm error code E404" >&2
      echo "npm error 404 Not Found - GET https://registry.npmjs.org/$spec - Not found" >&2
      exit 1
    fi
    if printf '%s\\n' "\${STUB_LOOKUP_FAILING_NAMES:-}" | grep -qxF "$spec"; then
      echo "npm error code E503" >&2
      echo "npm error 503 Service Unavailable - GET https://registry.npmjs.org/$spec" >&2
      exit 1
    fi
    if [ -n "\${STUB_LATEST:-}" ]; then echo "$STUB_LATEST"; exit 0; fi
    exit 1
    ;;
  publish)
    if [ -n "\${STUB_PUBLISH_TLOG_FAILS:-}" ]; then
      echo "npm error code TLOG_CREATE_ENTRY_ERROR" >&2
      exit 1
    fi
    exit 0
    ;;
  *) exit 0 ;;
esac
`;

// Stands in for \`bun pm pack --quiet\` (a tarball holding package.json) and for
// the major-version guard the script runs first.
const BUN_STUB = `#!/usr/bin/env bash
if [ "$1" = "pm" ] && [ "$2" = "pack" ]; then
  tgz="$(jq -r '.name | ltrimstr("@") | gsub("/"; "-")' package.json)-$(jq -r .version package.json).tgz"
  work="$(mktemp -d)"
  mkdir "$work/package"
  cp package.json "$work/package/"
  tar -czf "$tgz" -C "$work" package
  rm -rf "$work"
  printf '\\n%s\\n' "$tgz"
fi
exit 0
`;

const GIT_STUB = "#!/usr/bin/env bash\nexit 0\n";

let stubDir = "";
let repoDir = "";

beforeAll(() => {
  stubDir = mkdtempSync(join(tmpdir(), "publish-channel-stubs-"));
  writeFileSync(join(stubDir, "npm"), NPM_STUB, { mode: 0o755 });
  writeFileSync(join(stubDir, "bun"), BUN_STUB, { mode: 0o755 });
  writeFileSync(join(stubDir, "git"), GIT_STUB, { mode: 0o755 });
  repoDir = mkdtempSync(join(tmpdir(), "publish-channel-repo-"));
  mkdirSync(join(repoDir, "scripts"));
  for (const script of COPIED_SCRIPTS) {
    copyFileSync(join(SCRIPTS_DIR, script), join(repoDir, "scripts", script));
  }
  mkdirSync(join(repoDir, ".changeset"));
  writeFileSync(
    join(repoDir, ".changeset", "config.json"),
    JSON.stringify({ fixed: [["@cosmicdrift/kumiko-framework", "@cosmicdrift/kumiko-types"]] }),
  );
});

afterAll(() => {
  rmSync(stubDir, { recursive: true, force: true });
  rmSync(repoDir, { recursive: true, force: true });
});

function writePackages(version: string): void {
  rmSync(join(repoDir, "packages"), { recursive: true, force: true });
  mkdirSync(join(repoDir, "packages", "types"), { recursive: true });
  mkdirSync(join(repoDir, "packages", "framework"), { recursive: true });
  writeFileSync(
    join(repoDir, "packages", "types", "package.json"),
    JSON.stringify({ name: "@cosmicdrift/kumiko-types", version }),
  );
  writeFileSync(
    join(repoDir, "packages", "framework", "package.json"),
    JSON.stringify({
      name: "@cosmicdrift/kumiko-framework",
      version,
      dependencies: { "@cosmicdrift/kumiko-types": version },
    }),
  );
}

function runPublish(
  version: string,
  args: readonly string[],
  stubEnv: Record<string, string> = {},
): { exitCode: number; stdout: string; stderr: string; npmCalls: string[] } {
  writePackages(version);
  const callLog = join(stubDir, "npm-calls.log");
  rmSync(callLog, { force: true });
  const result = Bun.spawnSync(["bash", join(repoDir, "scripts", "publish-with-oidc.sh"), ...args], {
    env: {
      ...process.env,
      PATH: `${stubDir}:${process.env["PATH"] ?? ""}`,
      STUB_CALL_LOG: callLog,
      GITHUB_STEP_SUMMARY: join(stubDir, "step-summary.md"),
      GITHUB_REF_NAME: "main",
      ...stubEnv,
    },
  });
  return {
    exitCode: result.exitCode ?? -1,
    stdout: result.stdout.toString("utf-8"),
    stderr: result.stderr.toString("utf-8"),
    npmCalls: existsSync(callLog) ? readFileSync(callLog, "utf-8").trim().split("\n") : [],
  };
}

const CANARY = "0.425.0-next-20261118120000-abc1234";
const ON_REGISTRY = { STUB_LATEST: "0.424.1" } as const;

function publishCalls(npmCalls: readonly string[]): string[] {
  return npmCalls.filter((call) => call.startsWith("publish "));
}

describe("publish-with-oidc.sh dist-tag channel", () => {
  test("without an argument every package is published under latest and only the lockstep anchor is tagged", () => {
    const { exitCode, stdout, npmCalls } = runPublish("0.425.0", []);

    expect(exitCode).toBe(0);
    const publishes = publishCalls(npmCalls);
    expect(publishes).toHaveLength(2);
    for (const call of publishes) expect(call).toEndWith("--provenance --access public --tag latest");
    expect(stdout).toContain("New tag: @cosmicdrift/kumiko-framework@0.425.0");
    expect(stdout).not.toContain("New tag: @cosmicdrift/kumiko-types@");
  });

  test("the lockstep anchor stays the framework package, whose tag kumiko-platform docgen clones", () => {
    const changesetConfig = readFileSync(join(SCRIPTS_DIR, "..", ".changeset", "config.json"), "utf-8");
    expect(changesetConfig).toMatch(/"fixed":\s*\[\s*\[\s*"@cosmicdrift\/kumiko-framework"/);
  });

  test("a release lifts next past an older canary of the same release", () => {
    const { exitCode, npmCalls } = runPublish("0.425.0", [], { STUB_NEXT: CANARY });

    expect(exitCode).toBe(0);
    expect(npmCalls).toContain("dist-tag add @cosmicdrift/kumiko-framework@0.425.0 next");
    expect(npmCalls).toContain("dist-tag add @cosmicdrift/kumiko-types@0.425.0 next");
  });

  test("a failed next lookup warns and moves no next tag", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.425.0", [], {
      STUB_NEXT_LOOKUP_FAILS: "1",
    });

    expect(exitCode).toBe(0);
    expect(stderr).toContain("reading the next dist-tag failed");
    expect(npmCalls.filter((call) => call.endsWith(" next"))).toEqual([]);
  });

  test("a release leaves a newer canary on next", () => {
    const { exitCode, npmCalls } = runPublish("0.425.0", [], {
      STUB_NEXT: "0.426.0-next-20261120120000-def5678",
    });

    expect(exitCode).toBe(0);
    expect(npmCalls.filter((call) => call.endsWith(" next"))).toEqual([]);
  });

  test("next publishes every package under next and never names latest", () => {
    const { exitCode, stdout, npmCalls } = runPublish(CANARY, ["next"], ON_REGISTRY);

    expect(exitCode).toBe(0);
    const publishes = publishCalls(npmCalls);
    expect(publishes).toHaveLength(2);
    for (const call of publishes) expect(call).toEndWith("--provenance --access public --tag next");
    expect(npmCalls.filter((call) => /\blatest\b/.test(call))).toEqual([]);
    expect(stdout).not.toContain("New tag:");
  });

  test("a canary already on the registry moves no dist-tag, even when latest differs", () => {
    const { exitCode, npmCalls } = runPublish(CANARY, ["next"], {
      STUB_PUBLISHED: `@cosmicdrift/kumiko-types@${CANARY}`,
      STUB_LATEST: "0.424.1",
    });

    expect(exitCode).toBe(0);
    expect(npmCalls.filter((call) => call.startsWith("dist-tag add"))).toEqual([]);
    expect(publishCalls(npmCalls)).toHaveLength(1);
  });

  test("next publishes a package that has never been released", () => {
    const { exitCode, npmCalls } = runPublish(CANARY, ["next"], {
      ...ON_REGISTRY,
      STUB_UNRELEASED_NAMES: "@cosmicdrift/kumiko-framework",
    });

    expect(exitCode).toBe(0);
    const publishes = publishCalls(npmCalls);
    expect(publishes).toHaveLength(2);
    expect(publishes.join("\n")).toContain("cosmicdrift-kumiko-framework-");
    for (const call of publishes) expect(call).toEndWith("--tag next");
  });

  // An outage is not proof that the package is new.
  test("next fails a package whose registry lookup errors without E404", () => {
    const { exitCode, stderr, npmCalls } = runPublish(CANARY, ["next"], {
      ...ON_REGISTRY,
      STUB_LOOKUP_FAILING_NAMES: "@cosmicdrift/kumiko-framework",
    });

    expect(exitCode).not.toBe(0);
    expect(stderr).toContain(`failed: @cosmicdrift/kumiko-framework@${CANARY} (registry lookup failed)`);
    const publishes = publishCalls(npmCalls);
    expect(publishes).toHaveLength(1);
    expect(publishes[0]).toContain("cosmicdrift-kumiko-types-");
  });

  test("an unknown dist-tag aborts before any npm call", () => {
    const { exitCode, stderr, npmCalls } = runPublish(CANARY, ["beta"]);

    expect(exitCode).toBe(2);
    expect(stderr).toContain("unknown dist-tag 'beta'");
    expect(npmCalls).toEqual([]);
  });

  test("next refuses a release version", () => {
    const { exitCode, npmCalls } = runPublish("0.425.0", ["next"]);

    expect(exitCode).toBe(1);
    expect(publishCalls(npmCalls)).toEqual([]);
  });

  test("latest refuses a canary version", () => {
    const { exitCode, npmCalls } = runPublish(CANARY, []);

    expect(exitCode).toBe(1);
    expect(publishCalls(npmCalls)).toEqual([]);
  });
});

const BOTH_PACKAGES_AT = (version: string) =>
  `@cosmicdrift/kumiko-framework@${version}\n@cosmicdrift/kumiko-types@${version}`;

describe("publish-with-oidc.sh never moves latest backwards", () => {
  test("a run on main behind a hotfix leaves latest alone and counts the packages as skipped", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.430.0", [], {
      STUB_PUBLISHED: BOTH_PACKAGES_AT("0.430.0"),
      STUB_LATEST: "0.430.1",
    });

    expect(exitCode).toBe(0);
    expect(npmCalls.filter((call) => call.startsWith("dist-tag add"))).toEqual([]);
    expect(publishCalls(npmCalls)).toEqual([]);
    expect(stderr).toContain("::warning::@cosmicdrift/kumiko-framework@0.430.0: npm latest is already newer");
    expect(stderr).toContain("0 published, 2 skipped, 0 failed");
  });

  test("a version that is on npm while latest lags is still repaired upwards", () => {
    const { exitCode, npmCalls } = runPublish("0.430.1", [], {
      STUB_PUBLISHED: BOTH_PACKAGES_AT("0.430.1"),
      STUB_LATEST: "0.430.0",
    });

    expect(exitCode).toBe(0);
    expect(npmCalls).toContain("dist-tag add @cosmicdrift/kumiko-framework@0.430.1 latest");
    expect(npmCalls).toContain("dist-tag add @cosmicdrift/kumiko-types@0.430.1 latest");
  });

  test("a failed latest lookup in the skip branch moves nothing and does not fail the run", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.430.1", [], {
      STUB_PUBLISHED: BOTH_PACKAGES_AT("0.430.1"),
      STUB_LATEST: "0.430.0",
      STUB_LATEST_LOOKUP_FAILS: "1",
    });

    expect(exitCode).toBe(0);
    expect(npmCalls.filter((call) => call.startsWith("dist-tag add"))).toEqual([]);
    expect(stderr).toContain("reading the latest dist-tag failed");
  });

  test("an older version that is not on npm yet is refused before any publish", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.430.0", [], { STUB_LATEST: "0.430.1" });

    expect(exitCode).toBe(1);
    expect(publishCalls(npmCalls)).toEqual([]);
    expect(stderr).toContain("(npm latest is newer)");
  });

  test("a release is published over its own canary on latest", () => {
    const { exitCode, npmCalls } = runPublish("0.431.0", [], {
      STUB_LATEST: "0.431.0-next-20261228101010-abcdef1",
    });

    expect(exitCode).toBe(0);
    const publishes = publishCalls(npmCalls);
    expect(publishes).toHaveLength(2);
    for (const call of publishes) expect(call).toEndWith("--tag latest");
  });

  test("a canary of a later version on latest still counts as ahead", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.431.0", [], {
      STUB_LATEST: "0.432.0-next-20261228101010-abcdef1",
    });

    expect(exitCode).toBe(1);
    expect(publishCalls(npmCalls)).toEqual([]);
    expect(stderr).toContain("(npm latest is newer)");
  });

  test("a failed latest lookup refuses to publish", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.430.1", [], {
      STUB_LATEST: "0.430.0",
      STUB_LATEST_LOOKUP_FAILS: "1",
    });

    expect(exitCode).toBe(1);
    expect(publishCalls(npmCalls)).toEqual([]);
    expect(stderr).toContain("(latest dist-tag lookup failed)");
  });

  test("a package npm has never seen is still published", () => {
    const { exitCode, npmCalls } = runPublish("0.430.0", []);

    expect(exitCode).toBe(0);
    expect(publishCalls(npmCalls)).toHaveLength(2);
  });
});

describe("publish-with-oidc.sh on a hotfix branch", () => {
  test("a release from release/* leaves next on the canary of main", () => {
    const { exitCode, npmCalls } = runPublish("0.430.1", [], {
      GITHUB_REF_NAME: "release/0.430",
      STUB_NEXT: "0.430.1-next-20261120120000-def5678",
      STUB_LATEST: "0.430.0",
    });

    expect(exitCode).toBe(0);
    expect(publishCalls(npmCalls)).toHaveLength(2);
    expect(npmCalls.filter((call) => call.endsWith(" next"))).toEqual([]);
  });

  test("a hotfix lifts next off the plain release it replaces", () => {
    const { exitCode, npmCalls } = runPublish("0.430.1", [], {
      GITHUB_REF_NAME: "release/0.430",
      STUB_NEXT: "0.430.0",
      STUB_LATEST: "0.430.0",
    });

    expect(exitCode).toBe(0);
    expect(npmCalls).toContain("dist-tag add @cosmicdrift/kumiko-framework@0.430.1 next");
  });

  test("the repair in the skip branch does not lift next either", () => {
    const { exitCode, npmCalls } = runPublish("0.430.1", [], {
      GITHUB_REF_NAME: "release/0.430",
      STUB_PUBLISHED: BOTH_PACKAGES_AT("0.430.1"),
      STUB_NEXT: "0.430.1-next-20261120120000-def5678",
      STUB_LATEST: "0.430.0",
    });

    expect(exitCode).toBe(0);
    expect(npmCalls).toContain("dist-tag add @cosmicdrift/kumiko-framework@0.430.1 latest");
    expect(npmCalls.filter((call) => call.endsWith(" next"))).toEqual([]);
  });
});

describe("publish-with-oidc.sh racing a concurrent release", () => {
  const FRAMEWORK = "@cosmicdrift/kumiko-framework";

  test("a higher version released during the publish gets latest back", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.425.0", [], {
      ...ON_REGISTRY,
      STUB_VERSIONS: '["0.424.1"]',
      STUB_VERSIONS_AFTER_PUBLISH: '["0.424.1","0.425.0","0.425.1"]',
    });

    expect(exitCode).toBe(0);
    const restored = npmCalls.indexOf(`dist-tag add ${FRAMEWORK}@0.425.1 latest`);
    expect(restored).toBeGreaterThan(npmCalls.findIndex((call) => call.startsWith("publish ")));
    expect(npmCalls).not.toContain(`dist-tag add ${FRAMEWORK}@0.425.0 latest`);
    expect(stderr).toContain(`::warning::${FRAMEWORK}: 0.425.1 was published next to 0.425.0`);
  });

  test("a higher version that existed before the publish stays off latest", () => {
    const { exitCode, npmCalls } = runPublish("0.430.1", [], {
      STUB_LATEST: "0.430.0",
      STUB_VERSIONS: '["0.430.0","0.431.0"]',
      STUB_VERSIONS_AFTER_PUBLISH: '["0.430.0","0.430.1","0.431.0"]',
    });

    expect(exitCode).toBe(0);
    expect(publishCalls(npmCalls)).toHaveLength(2);
    expect(npmCalls.filter((call) => call.startsWith("dist-tag add") && call.endsWith(" latest"))).toEqual(
      [],
    );
  });

  test("an unreadable version list before the publish only warns about a higher version", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.425.0", [], {
      ...ON_REGISTRY,
      STUB_VERSIONS_SNAPSHOT_FAILS: "1",
      STUB_VERSIONS_AFTER_PUBLISH: '["0.424.1","0.425.0","0.425.1"]',
    });

    expect(exitCode).toBe(0);
    expect(npmCalls.filter((call) => call.startsWith("dist-tag add") && call.endsWith(" latest"))).toEqual(
      [],
    );
    expect(stderr).toContain("the versions before this publish are unknown");
  });

  test("latest moving up before a transparency log retry stops the publish", () => {
    const { exitCode, stderr, npmCalls } = runPublish("0.425.0", [], {
      ...ON_REGISTRY,
      STUB_PUBLISH_TLOG_FAILS: "1",
      STUB_LATEST_AFTER_PUBLISH: "0.425.1",
      TLOG_RETRY_INTERVAL_SECONDS: "0",
    });

    expect(exitCode).toBe(1);
    expect(publishCalls(npmCalls)).toHaveLength(1);
    expect(stderr).toContain("npm latest is ahead right before publish");
  });

  test("the stranded 1.0.0 and prereleases never take latest", () => {
    const { exitCode, npmCalls } = runPublish("0.425.0", [], {
      ...ON_REGISTRY,
      STUB_VERSIONS: '["0.424.1","0.425.0","0.426.0-next-20261120120000-def5678","1.0.0"]',
    });

    expect(exitCode).toBe(0);
    expect(publishCalls(npmCalls)).toHaveLength(2);
    expect(npmCalls.filter((call) => call.startsWith("dist-tag add") && call.endsWith(" latest"))).toEqual(
      [],
    );
  });
});
