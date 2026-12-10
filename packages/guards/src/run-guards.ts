#!/usr/bin/env bun
// Shared-project guard runner. Loads ONE ts-morph project and runs all
// registered AST guards serially in-process over it — instead of N
// subprocesses each with their own project (memory thrashing at pool=6).
//
// `--explain` prints the root, scan scope, and file count per guard without checking.
// `--only=<name>[,<name>]` runs just those guards, so a repo with legacy findings can enforce
// the clean guards on their own; an unknown name fails with the list of valid names.
// `--strict-security-baseline` also fails on security-baseline headroom; only for
// the maintenance run that rewrites the committed baseline. It runs only the
// security guards.
import {
  buildSharedProject,
  cliFlagsError,
  explainGuards,
  filesForGuard,
  isSecurityGuard,
  printGuardKitBanner,
  reportResults,
  runGuards,
} from "./_lib/guard-kit";
import type { RepoRoot } from "./_lib/roots";
import { acquireGuardRunSlot } from "./_lib/run-slots";
import { writeSecurityBaselines } from "./_lib/security-baseline-cli";
import { guard as asCasts } from "./check-as-casts";
import { guard as complexity } from "./check-complexity";
import { guard as appFeatureStructure } from "./guard-app-feature-structure";
import { guard as commentIssueRefOnly } from "./guard-comment-issue-ref-only";
import { guard as crossFeatureImports } from "./guard-cross-feature-imports";
import { guard as dataTestid } from "./guard-data-testid";
import { guard as directEntityWrites } from "./guard-direct-entity-writes";
import { guard as fakeTests } from "./guard-fake-tests";
import { guard as featureImportCycles } from "./guard-feature-import-cycles";
import { guard as fileSize } from "./guard-file-size";
import { guard as handlerDefinitions } from "./guard-handler-definitions";
import { guard as htmlEscape } from "./guard-html-escape";
import { guard as i18nKeys } from "./guard-i18n-keys";
import { guard as i18nLocaleMount } from "./guard-i18n-locale-mount";
import { guard as ignoreTagReason } from "./guard-ignore-tag-reason";
import { guard as importExtensions } from "./guard-import-extensions";
import { guard as internalSubpathImports } from "./guard-internal-subpath-imports";
import { guard as libTestCoverage } from "./guard-lib-test-coverage";
import { guard as noLogicInViews } from "./guard-no-logic-in-views";
import { guard as rlsSessionSettings } from "./guard-rls-session-settings";
import { guard as screenConventions } from "./guard-screen-conventions";
import { guard as securityPluginSuppression } from "./guard-security-plugin-suppression";
import { guard as seedRuntimeImports } from "./guard-seed-runtime-imports";
import { guard as tenantEscalation } from "./guard-tenant-escalation";
import { guard as testEnvWrites } from "./guard-test-env-writes";
import { guard as testEsRowWrites } from "./guard-test-es-row-writes";
import { guard as testTemplateDrift } from "./guard-test-template-drift";
import { guard as testTimeouts } from "./guard-test-timeouts";
import { guard as weakAssertions } from "./guard-weak-assertions";
import { guard as writeHandlerQns } from "./guard-write-handler-qns";

export const GUARDS = [
  directEntityWrites,
  tenantEscalation,
  htmlEscape,
  importExtensions,
  crossFeatureImports,
  internalSubpathImports,
  rlsSessionSettings,
  fakeTests,
  noLogicInViews,
  i18nKeys,
  i18nLocaleMount,
  complexity,
  screenConventions,
  writeHandlerQns,
  asCasts,
  appFeatureStructure,
  libTestCoverage,
  testTimeouts,
  testEnvWrites,
  seedRuntimeImports,
  testEsRowWrites,
  testTemplateDrift,
  fileSize,
  dataTestid,
  commentIssueRefOnly,
  ignoreTagReason,
  securityPluginSuppression,
  handlerDefinitions,
  featureImportCycles,
  weakAssertions,
];

export const GUARD_FLAGS = [
  "--explain",
  "--write-security-baseline",
  "--strict-security-baseline",
  "--write-baseline",
] as const;

const GUARD_NAME_PREFIX = "--guard=";
const ONLY_PREFIX = "--only=";
const WRITE_FLAGS = ["--write-security-baseline", "--write-baseline"] as const;

export type RunGuardsCliDeps = {
  readonly writeBaselineRoots?: readonly RepoRoot[];
  readonly acquireSlot?: () => () => void;
  readonly buildProject?: typeof buildSharedProject;
};

// Shared by the direct `bun run-guards.ts` invocation below and by the
// `guards` subcommand in cli.ts — one place for the flag behavior so the
// two entry points can never drift.
export function runGuardsCli(argv: readonly string[], deps: RunGuardsCliDeps = {}): number {
  const guardNameArg = argv.find((arg) => arg.startsWith(GUARD_NAME_PREFIX));
  const onlyArg = argv.find((arg) => arg.startsWith(ONLY_PREFIX));
  const flags = argv.filter((arg) => arg !== guardNameArg && arg !== onlyArg);
  const flagsError = cliFlagsError("guards", flags, GUARD_FLAGS);
  if (flagsError !== undefined) {
    console.error(flagsError);
    return 1;
  }
  if (guardNameArg !== undefined && !flags.includes("--write-baseline")) {
    console.error("--guard=<name> is only valid with --write-baseline");
    return 1;
  }
  const only = onlyArg === undefined ? undefined : selectOnlyGuards(onlyArg);
  if (typeof only === "string") {
    console.error(only);
    return 1;
  }
  const writing = guardNameArg !== undefined || WRITE_FLAGS.some((flag) => flags.includes(flag));
  if (only !== undefined && writing) {
    console.error(
      "--only=<name> selects guards to run; it cannot be combined with the write flags",
    );
    return 1;
  }
  if (flags.includes("--explain")) return explainSelected(only ?? GUARDS, deps);
  if (flags.includes("--write-security-baseline")) {
    writeSecurityBaselines(
      GUARDS.filter(isSecurityGuard),
      buildSharedProject(GUARDS.filter(isSecurityGuard)),
    );
    return 0;
  }
  if (flags.includes("--write-baseline")) return writeGuardBaseline(guardNameArg, deps);
  return runAllGuards(flags.includes("--strict-security-baseline"), deps, only);
}

function explainSelected(
  explained: readonly (typeof GUARDS)[number][],
  deps: RunGuardsCliDeps,
): number {
  for (const line of explainGuards(
    explained,
    (deps.buildProject ?? buildSharedProject)(explained),
  )) {
    console.log(line);
  }
  return 0;
}

// --write-baseline always needs --guard=<name> — baselines get frozen
// deliberately, one at a time, never as a drive-by "refreeze everything".
function writeGuardBaseline(guardNameArg: string | undefined, deps: RunGuardsCliDeps): number {
  if (guardNameArg === undefined) {
    console.error(
      "--write-baseline needs --guard=<name>. Freeze a baseline only deliberately, one guard at a time — fix the cause first (https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/test-failures.md).",
    );
    return 1;
  }
  const guardName = guardNameArg.slice(GUARD_NAME_PREFIX.length);
  const target = GUARDS.find((g) => g.name === guardName);
  if (target === undefined) {
    console.error(
      `Unknown guard "${guardName}". Known guard names: ${GUARDS.map((g) => g.name).join(", ")}`,
    );
    return 1;
  }
  if (target.writeBaseline === undefined) {
    console.error(`Guard "${guardName}" has no ratchet baseline to write.`);
    return 1;
  }
  const project = buildSharedProject([target], deps.writeBaselineRoots);
  target.writeBaseline(
    filesForGuard(project, target, deps.writeBaselineRoots),
    deps.writeBaselineRoots,
  );
  return 0;
}

// A string result is the error message.
function selectOnlyGuards(onlyArg: string): readonly (typeof GUARDS)[number][] | string {
  const names = onlyArg
    .slice(ONLY_PREFIX.length)
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  if (names.length === 0) {
    return `--only needs at least one guard name. Known guard names: ${GUARDS.map((g) => g.name).join(", ")}`;
  }
  const unknown = names.filter((name) => !GUARDS.some((g) => g.name === name));
  if (unknown.length > 0) {
    return `Unknown guard${unknown.length > 1 ? "s" : ""} ${unknown.map((n) => `"${n}"`).join(", ")} in --only. Known guard names: ${GUARDS.map((g) => g.name).join(", ")}`;
  }
  return GUARDS.filter((g) => names.includes(g.name));
}

function runAllGuards(
  strictSecurityBaseline: boolean,
  deps: RunGuardsCliDeps,
  only: readonly (typeof GUARDS)[number][] | undefined,
): number {
  const selected = only ?? GUARDS;
  const guards = strictSecurityBaseline ? selected.filter(isSecurityGuard) : selected;
  // Taken before the ts-morph project is built: that is where the memory goes.
  const releaseSlot = (deps.acquireSlot ?? acquireGuardRunSlot)();
  try {
    const project = (deps.buildProject ?? buildSharedProject)(guards);
    printGuardKitBanner(guards.length, project);
    return reportResults(runGuards(guards, project, { strictSecurityBaseline }));
  } finally {
    releaseSlot();
  }
}

// Only run on direct invocation — otherwise `import { GUARDS }` would kick
// off the whole suite and the list wouldn't be testable.
if (import.meta.main) {
  // Exit codes wrap at 256, so a raw failure count could read as success.
  process.exit(runGuardsCli(process.argv.slice(2)) > 0 ? 1 : 0);
}
