import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

// publish-with-oidc.sh's publish_and_tag() must treat npm's E409 "Cannot
// publish over previously staged version" as success: an interrupted earlier
// run already staged that exact version, and the registry finalizes it on its
// own (#2576) — but the version stays unresolvable for a while, so the
// `latest` dist-tag move can still fail right after. That must NOT fail the
// job: it defers to the next run's registry repair.
//
// It must also treat npm's E403 "cannot publish over the previously published
// versions" as success, but ONLY when the rejected version is the exact one
// being published: registry replication lag (#2586) can leave the earlier
// exact-version lookup blind to a publish that just landed elsewhere, so this
// rescue run redundantly retries `npm publish` for a version that is already
// live. Detection must key off that message line alone, not a companion `npm
// error code E403` line — the 0.238.0 release hit this rescue case with npm
// printing only the message, and a code-gated check missed it, hard-failing a
// release that had actually landed. An E403 naming a *different* version, or
// any other npm publish failure (auth, network, tarball, a failing `latest`
// move), must still fail hard. This drives the real function extracted from
// the script rather than re-implementing or grepping it, so a behavioural
// regression is caught.

const SCRIPT_PATH = fileURLToPath(new URL("../publish-with-oidc.sh", import.meta.url));

// A column-0 `}` inside the function (heredoc terminator, reformatted `case`)
// would end the lazy match early and hand the runner half a function.
function assertParsesAsBash(snippet: string, label: string): void {
  const syntax = Bun.spawnSync(["bash", "-n"], { stdin: new TextEncoder().encode(snippet) });
  if (syntax.exitCode !== 0) {
    throw new Error(
      `Extracted ${label} from publish-with-oidc.sh is not valid bash (${syntax.stderr.toString("utf-8").trim()}) — the extraction regex probably cut the function short.`,
    );
  }
}

function extractTopLevelFn(fnName: string): string {
  const script = readFileSync(SCRIPT_PATH, "utf-8");
  const match = script.match(new RegExp(`^${fnName}\\(\\)[\\s\\S]*?^\\}`, "m"));
  if (!match) {
    throw new Error(
      `Could not extract ${fnName}() from publish-with-oidc.sh — did the function get renamed or reshaped?`,
    );
  }
  assertParsesAsBash(match[0], `${fnName}()`);
  return match[0];
}

function extractBranch(pattern: RegExp, label: string): string {
  const match = readFileSync(SCRIPT_PATH, "utf-8").match(pattern);
  if (!match) {
    throw new Error(
      `Could not extract ${label} from publish-with-oidc.sh — did the call site get reshaped?`,
    );
  }
  return match[1];
}

const PUBLISH_AND_TAG_FN = extractTopLevelFn("publish_and_tag");
const LATEST_GUARD_FNS = `${extractTopLevelFn("latest_dist_tag_state")}\n${extractTopLevelFn("published_versions_snapshot")}\n${extractTopLevelFn("restore_higher_latest")}`;
const EMIT_TAG_FN = extractTopLevelFn("emit_tag_unless_on_origin");
const REMOVE_TMP_TAG_FN = extractTopLevelFn("remove_tmp_tag");
const LIFT_NEXT_FN = extractTopLevelFn("lift_next_to_release");

const PUBLISH_OUTCOME_BRANCH = extractBranch(
  /elif publish_and_tag "\$pkg_dir\/\$TARBALL" "\$name" "\$version"; then\n([\s\S]*?)\n {2}else\n {4}failed\+=\("\$name@\$version"\)\n {2}fi/,
  "the publish_and_tag() outcome branch",
);
const ALREADY_ON_REGISTRY_BRANCH = extractBranch(
  /if \[\[ "\$version" = "\$exact_version" \]\]; then\n([\s\S]*?\n {4}continue)\n {2}fi/,
  "the already-on-registry skip branch",
);

// macOS scans every freshly written executable on its first exec (~300 ms, far
// more under load). Writing new stubs per test blew the 5 s unit budget, so the
// stubs are written once and steered per test through env vars.
const NPM_STUB = [
  "#!/usr/bin/env bash",
  '[ -n "${STUB_CALL_LOG:-}" ] && echo "$*" >> "$STUB_CALL_LOG"',
  'case "$1 $2" in',
  '  "dist-tag ls") printf \'%b\' "${STUB_DIST_TAG_LS:-}"; exit 0 ;;',
  '  "view "*) printf \'%b\' "${STUB_NEXT_VERSION:-}"; exit 0 ;;',
  "esac",
  'case "$1" in',
  "  publish)",
  '    if [ -n "${STUB_PUBLISH_OK_FROM_CALL:-}" ] && [ "$(grep -c "^publish " "$STUB_CALL_LOG")" -ge "$STUB_PUBLISH_OK_FROM_CALL" ]; then exit 0; fi',
  "    printf '%b\\n' \"${STUB_PUBLISH_OUTPUT:-}\" >&2",
  '    exit "${STUB_PUBLISH_EXIT:-0}"',
  "    ;;",
  "  dist-tag)",
  "    printf '%b\\n' \"${STUB_DIST_TAG_OUTPUT:-}\" >&2",
  '    exit "${STUB_DIST_TAG_EXIT:-0}"',
  "    ;;",
  "  *)",
  '    echo "unexpected npm subcommand: $1" >&2',
  "    exit 1",
  "    ;;",
  "esac",
].join("\n") + "\n";

// `ls-remote` answers with a ref line only when the tag is already on origin.
const GIT_STUB = [
  "#!/usr/bin/env bash",
  'if [ "$1" = "ls-remote" ] && [ "${STUB_REMOTE_HAS_TAG:-0}" = "1" ]; then',
  '  echo "abc123\trefs/tags/$4"',
  "fi",
  "exit 0",
].join("\n") + "\n";

let stubDir = "";

beforeAll(() => {
  stubDir = mkdtempSync(join(tmpdir(), "publish-e409-"));
  writeFileSync(join(stubDir, "npm"), NPM_STUB, { mode: 0o755 });
  writeFileSync(join(stubDir, "git"), GIT_STUB, { mode: 0o755 });
});

afterAll(() => {
  rmSync(stubDir, { recursive: true, force: true });
});

// Redirected into stubDir so warnings written by the script under test never land in
// the real job summary when this suite runs inside GitHub Actions.
function stepSummaryPath(): string {
  return join(stubDir, "step-summary.md");
}

function runBash(script: string, stubEnv: Record<string, string>) {
  const callLog = join(stubDir, "npm-calls.log");
  rmSync(callLog, { force: true });
  rmSync(stepSummaryPath(), { force: true });
  // Passed via env, not interpolated into the stub: npm output containing `$`
  // or backticks must reach the script verbatim.
  const result = Bun.spawnSync(["bash", "-c", script], {
    env: {
      ...process.env,
      PATH: `${stubDir}:${process.env.PATH ?? ""}`,
      GITHUB_STEP_SUMMARY: stepSummaryPath(),
      STUB_CALL_LOG: callLog,
      ...stubEnv,
    },
  });
  return {
    exitCode: result.exitCode ?? -1,
    stdout: result.stdout.toString("utf-8"),
    stderr: result.stderr.toString("utf-8"),
    stepSummary: existsSync(stepSummaryPath()) ? readFileSync(stepSummaryPath(), "utf-8") : "",
    npmCalls: existsSync(callLog) ? readFileSync(callLog, "utf-8").trim().split("\n") : [],
  };
}

interface NpmStubSpec {
  publishOkFromCall?: number;
  publishExitCode?: number;
  distTagExitCode?: number;
  distTagOutput?: string;
}

// By default `npm publish` fails with `publishOutput` and `npm dist-tag` succeeds silently.
function runWithNpmStub(publishOutput: string, spec: NpmStubSpec = {}) {
  const script =
    `set -euo pipefail\ndist_tag=latest\n\n${LATEST_GUARD_FNS}\n${PUBLISH_AND_TAG_FN}\n\n` +
    `publish_and_tag /tmp/fake.tgz @cosmicdrift/kumiko-types 0.233.0\n` +
    `echo "already_published_via_e403=$already_published_via_e403"\n` +
    `echo "staged_unconfirmed=$staged_unconfirmed"\n`;
  const result = runBash(script, {
    STUB_PUBLISH_OUTPUT: publishOutput,
    STUB_PUBLISH_EXIT: String(spec.publishExitCode ?? 1),
    STUB_DIST_TAG_OUTPUT: spec.distTagOutput ?? "",
    STUB_DIST_TAG_EXIT: String(spec.distTagExitCode ?? 0),
    STAGED_POLL_ATTEMPTS: "2",
    STAGED_POLL_INTERVAL_SECONDS: "0",
    TLOG_RETRY_ATTEMPTS: "3",
    TLOG_RETRY_INTERVAL_SECONDS: "0",
    ...(spec.publishOkFromCall !== undefined && {
      STUB_PUBLISH_OK_FROM_CALL: String(spec.publishOkFromCall),
    }),
  });
  // The `latest` lookups around a publish are reads; these cases assert what gets written.
  return { ...result, npmCalls: result.npmCalls.filter((call) => !call.startsWith("view ")) };
}

const TLOG_REFUSAL =
  "npm error code TLOG_CREATE_ENTRY_ERROR\n" +
  "npm error error creating tlog entry - (500) unexpected result from transparency log";
const PUBLISH_CALL = "publish /tmp/fake.tgz --provenance --access public --tag latest";
const PUT = "PUT https://registry.npmjs.org/@cosmicdrift%2fkumiko-types -";
const REPUBLISH =
  `npm error 403 403 Forbidden - ${PUT} ` +
  "You cannot publish over the previously published versions";
const STAGED_E409 =
  "npm error code E409\n" +
  `npm error 409 Conflict - ${PUT} Cannot publish over previously staged version "0.233.0".`;
// A dist-tag that would fail the run if publish_and_tag reached it.
const DIST_TAG_404 = {
  distTagExitCode: 1,
  distTagOutput: "npm error code E404\nnpm error 404 Not Found - version not found",
};
const NEW_TAG = "New tag: @cosmicdrift/kumiko-types@0.233.0";
const REMOVE_TMP_CALL = "dist-tag rm @cosmicdrift/kumiko-types kumiko-tmp";
const TMP_TAG_WARNING = "@cosmicdrift/kumiko-types: removing the kumiko-tmp dist-tag failed";

describe("publish-with-oidc.sh publish_and_tag()", () => {
  test("publishes again when the transparency log refused the entry, and succeeds", () => {
    const { exitCode, npmCalls } = runWithNpmStub(TLOG_REFUSAL, { publishOkFromCall: 2 });
    expect(exitCode).toBe(0);
    expect(npmCalls).toEqual([PUBLISH_CALL, PUBLISH_CALL]);
  });

  test("gives up after the configured attempts when the transparency log keeps refusing", () => {
    const { exitCode, npmCalls } = runWithNpmStub(TLOG_REFUSAL);
    expect(exitCode).not.toBe(0);
    expect(npmCalls).toEqual([PUBLISH_CALL, PUBLISH_CALL, PUBLISH_CALL]);
  });

  test("publishes straight to latest and needs no dist-tag move", () => {
    const { exitCode, stderr, npmCalls } = runWithNpmStub("+ @cosmicdrift/kumiko-types@0.233.0", {
      publishExitCode: 0,
      distTagExitCode: 1,
      distTagOutput: "npm error code E403",
    });
    expect(exitCode).toBe(0);
    expect(stderr).toContain("+ @cosmicdrift/kumiko-types@0.233.0");
    expect(npmCalls).toEqual([PUBLISH_CALL]);
  });

  test("treats E409 'previously staged version' as unconfirmed success when latest never resolves", () => {
    const { exitCode, stdout, stderr } = runWithNpmStub(STAGED_E409, DIST_TAG_404);
    expect(exitCode).toBe(0);
    expect(stderr).toContain("retrying latest move (2/2)");
    expect(stderr).toContain("::warning::");
    expect(stdout).toContain("staged_unconfirmed=1");
  });

  test("E409 staged version resolving during the poll window moves latest and counts as confirmed", () => {
    const { exitCode, stdout, npmCalls } = runWithNpmStub(STAGED_E409, {
      distTagOutput: "+@cosmicdrift/kumiko-types@0.233.0",
    });
    expect(exitCode).toBe(0);
    expect(stdout).toContain("staged_unconfirmed=0");
    expect(npmCalls).toContain("dist-tag add @cosmicdrift/kumiko-types@0.233.0 latest");
  });

  test.each([
    ["for the exact target version", `npm error code E403\n${REPUBLISH}: 0.233.0.`],
    ["without a 'code E403' line (0.238.0 regression)", `${REPUBLISH}: 0.233.0.`],
  ])("treats the E403 message as already released %s", (_label, output) => {
    const { exitCode, stdout } = runWithNpmStub(output, DIST_TAG_404);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("already_published_via_e403=1");
  });

  test.each([
    ["a genuine E403 republish-guard error", `npm error code E403\n${REPUBLISH}`],
    ["an E403 naming a different version", `npm error code E403\n${REPUBLISH}: 0.999.0.`],
  ])("still fails on %s", (_label, output) => {
    const { exitCode, stdout } = runWithNpmStub(output);
    expect(exitCode).not.toBe(0);
    expect(stdout).not.toContain("already_published_via_e403=1");
  });

  test("still fails hard on an unrelated npm error such as E401 auth failure", () => {
    const { exitCode, stdout, npmCalls } = runWithNpmStub(
      "npm error code E401\n" +
        `npm error 401 Unauthorized - ${PUT} You must be logged in to publish packages.`,
    );
    expect(exitCode).not.toBe(0);
    expect(stdout).not.toContain("already_published_via_e403=1");
    expect(npmCalls).toEqual([PUBLISH_CALL]);
  });
});

const BRANCH_PRELUDE = [
  "set -euo pipefail",
  "dist_tag=latest",
  'lockstep_followers=""',
  EMIT_TAG_FN,
  REMOVE_TMP_TAG_FN,
  'name="@cosmicdrift/kumiko-types"',
  'version="0.233.0"',
  "skipped=0",
];

// The per-package outcome branch in the main loop (guarded by
// $already_published_via_e403, set by publish_and_tag() above) is what
// actually decides "published" vs "skipped" for the release-job summary line
// and whether a "New tag:" marker reaches changesets/action. Driving the
// literal extracted branch — rather than re-deriving its behaviour — proves
// the E403-detected case increments `skipped`, not `published`, and never
// emits "New tag:".
function runPublishOutcomeBranch(unconfirmed: "none" | "e403" | "staged", remoteHasTag = false) {
  const script =
    [
      ...BRANCH_PRELUDE,
      LIFT_NEXT_FN,
      "published=0",
      "failed=()",
      'published_json="[]"',
      `already_published_via_e403=${unconfirmed === "e403" ? 1 : 0}`,
      `staged_unconfirmed=${unconfirmed === "staged" ? 1 : 0}`,
      "if true; then",
      PUBLISH_OUTCOME_BRANCH,
      "else",
      '  failed+=("$name@$version")',
      "fi",
      'echo "published=$published"',
      'echo "skipped=$skipped"',
    ].join("\n") + "\n";
  return runBash(script, { STUB_REMOTE_HAS_TAG: remoteHasTag ? "1" : "0" });
}

function runSkipBranch(distTagLs: string, remoteHasTag = true, distTagExitCode = 0) {
  const script =
    [
      ...BRANCH_PRELUDE,
      'registry_version="0.233.0"',
      'exact_version="0.233.0"',
      "for _ in 1; do",
      "if true; then",
      // The extracted branch ends at `continue`; the closing `fi` is re-added below.
      ALREADY_ON_REGISTRY_BRANCH,
      "fi",
      "done",
      'echo "skipped=$skipped"',
    ].join("\n") + "\n";
  return runBash(script, {
    STUB_DIST_TAG_LS: distTagLs,
    STUB_REMOTE_HAS_TAG: remoteHasTag ? "1" : "0",
    STUB_DIST_TAG_EXIT: String(distTagExitCode),
  });
}

describe("publish-with-oidc.sh already-on-registry skip branch", () => {
  test("removes the kumiko-tmp tag only when it exists", () => {
    const withTag = runSkipBranch("latest: 0.233.0\\nkumiko-tmp: 0.233.0\\n");
    expect(withTag.exitCode).toBe(0);
    expect(withTag.npmCalls).toContain(REMOVE_TMP_CALL);

    const withoutTag = runSkipBranch("latest: 0.233.0\\n");
    expect(withoutTag.exitCode).toBe(0);
    expect(withoutTag.npmCalls).not.toContain(REMOVE_TMP_CALL);
  });

  test("a rejected kumiko-tmp removal does not fail the run", () => {
    const { exitCode, stdout, stderr, stepSummary, npmCalls } = runSkipBranch(
      "latest: 0.233.0\\nkumiko-tmp: 0.233.0\\n",
      false,
      1,
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain("skipped=1");
    expect(stdout).toContain(NEW_TAG);
    expect(npmCalls).toContain(REMOVE_TMP_CALL);
    expect(stderr).toContain(`::warning::${TMP_TAG_WARNING}`);
    expect(stepSummary).toContain(`- :warning: ${TMP_TAG_WARNING}`);
  });

  test("emits New tag for a registry version whose tag is missing on origin", () => {
    expect(runSkipBranch("latest: 0.233.0\\n", false).stdout).toContain(NEW_TAG);
    expect(runSkipBranch("latest: 0.233.0\\n", true).stdout).not.toContain("New tag:");
  });
});

describe("publish-with-oidc.sh per-package outcome branch", () => {
  test.each([
    ["the E403-detected already-published case", "e403"],
    ["a staged-but-unconfirmed version", "staged"],
  ] as const)("counts %s as skipped and tags it when origin has no tag", (_label, unconfirmed) => {
    const { exitCode, stdout } = runPublishOutcomeBranch(unconfirmed);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("published=0");
    expect(stdout).toContain("skipped=1");
    expect(stdout).toContain(NEW_TAG);
  });

  test("emits no New tag for an E403-detected version whose tag already exists on origin", () => {
    const { stdout } = runPublishOutcomeBranch("e403", true);
    expect(stdout).toContain("skipped=1");
    expect(stdout).not.toContain("New tag:");
  });

  test("counts a genuine publish as published and emits New tag", () => {
    const { exitCode, stdout, npmCalls } = runPublishOutcomeBranch("none");
    expect(exitCode).toBe(0);
    expect(npmCalls.filter((call) => call.startsWith("dist-tag rm"))).toEqual([]);
    expect(stdout).toContain("published=1");
    expect(stdout).toContain("skipped=0");
    expect(stdout).toContain(NEW_TAG);
  });
});
