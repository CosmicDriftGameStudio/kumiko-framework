import { join } from "node:path";
import { getFlag, type ParsedArgs } from "./arg-parser.ts";
import { type ChangelogEntry, compareVersions } from "./engine/index.ts";
import { type AffectsDetectors, autoResolveUnaffected } from "./upgrade-affects.ts";
import {
  mergeUpgradeSection,
  syncResolvedManualStatuses,
  type UpgradeChangelogManual,
} from "./upgrade-changelog.ts";
import {
  codemodResolverFor,
  rewriteUpgradeChangelog,
  type UpgradeCliOut,
  writeUpgradeMarker,
} from "./upgrade-cli-internals.ts";
import {
  type MarkerCarry,
  manualEntryId,
  type UpgradeMarkerCodemod,
} from "./upgrade-marker-parse.ts";
import {
  carryOf,
  carryOverManual,
  hasCodemod,
  needsManualMigration,
  toMarkerManual,
  type UpgradePlan,
} from "./upgrade-plan.ts";
import {
  failUpgrade,
  logOpenManual,
  type ManualDetails,
  manualDetailsOf,
} from "./upgrade-report.ts";
import { syncedChangelog } from "./upgrade-resolve.ts";

export type CodemodLocation = {
  // Working directory of the codemod subprocess and the fallback search start.
  readonly repoRoot: string;
  readonly resolveFrom?: string | undefined;
  readonly affectsDetectors?: AffectsDetectors | undefined;
};

type CodemodRunResult = { readonly ok: boolean; readonly output: string };

// Array-form argv only — never a shell string. The script itself decides
// what to touch inside targetDir; this just invokes it as a subprocess.
async function runCodemodScript(
  scriptPath: string,
  targetDir: string,
  repoRoot: string,
  dryRun: boolean,
): Promise<CodemodRunResult> {
  const cmd = ["bun", scriptPath, targetDir, ...(dryRun ? ["--dry-run"] : [])];
  const proc = Bun.spawn({ cmd, cwd: repoRoot, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { ok: exitCode === 0, output: `${stdout}${stderr}`.trim() };
}

// One codemod can back the breaking entries of many features in the same release
// (each feature's changelog names its own removed export); it runs once per version.
function uniqueCodemodRunsPerVersion<
  E extends { readonly version: string; readonly codemod: string },
>(entries: readonly E[]): E[] {
  const seenRuns = new Set<string>();
  return entries.filter((e) => {
    const runKey = `${e.version}\0${e.codemod}`;
    if (seenRuns.has(runKey)) return false;
    seenRuns.add(runKey);
    return true;
  });
}

function manualWithStatus(
  manualEntries: readonly ChangelogEntry[],
  previous: MarkerCarry,
): readonly UpgradeChangelogManual[] {
  return manualEntries.map((entry) => {
    const id = manualEntryId(entry.version, entry.title);
    const resolved = previous.resolvedManual.find((candidate) => candidate.id === id);
    return {
      id,
      version: entry.version,
      title: entry.title,
      status: resolved === undefined ? "open" : resolved.resolution,
    };
  });
}

// Runs only for a real bump: an app that is already current keeps its CHANGELOG.md untouched.
function changelogWithBump(
  existing: string | undefined,
  bump: {
    readonly from: string;
    readonly to: string;
    readonly pending: readonly ChangelogEntry[];
    readonly manualEntries: readonly ChangelogEntry[];
    readonly ran: readonly UpgradeMarkerCodemod[];
    readonly previous: MarkerCarry;
  },
): string {
  const merged = mergeUpgradeSection(existing, {
    from: bump.from,
    to: bump.to,
    date: Temporal.Now.instant().toString().slice(0, 10),
    breaking: bump.pending.filter((entry) => entry.type === "breaking"),
    manual: manualWithStatus(bump.manualEntries, bump.previous),
    codemods: bump.ran,
  });
  return syncResolvedManualStatuses(merged, bump.previous.resolvedManual);
}

type ApplyRun = {
  readonly out: UpgradeCliOut;
  readonly targetDir: string;
  readonly plan: UpgradePlan;
  readonly location: CodemodLocation;
  readonly dryRun: boolean;
  // Installed version for the zero-pending bootstrap marker — never a
  // `--from` filter override (that would permanently skip real pending
  // codemods once the CI guard compares against the fake marker).
  readonly markerVersion: string;
  readonly previous: MarkerCarry;
  readonly manualDetails: ManualDetails | undefined;
};

// Records the codemods that already wrote files before a later one failed, so
// a re-run resumes after them instead of replaying non-idempotent codemods.
function writePartialMarker(
  run: ApplyRun,
  failure: {
    readonly failedVersion: string;
    readonly manualEntries: readonly ChangelogEntry[];
    readonly ran: readonly UpgradeMarkerCodemod[];
  },
): void {
  const { out, targetDir, plan, previous } = run;
  const { failedVersion, manualEntries, ran } = failure;
  // skip: no codemod wrote files before the failure, nothing to resume after
  if (ran.length === 0) return;
  const version = plan.pending
    .map((e) => e.version)
    .filter((candidate) => compareVersions(candidate, failedVersion) < 0)
    .sort((a, b) => compareVersions(b, a))
    .at(0);
  // skip: no pending entry completed before the failure, so no marker version to record
  if (version === undefined) return;
  writeUpgradeMarker(targetDir, {
    version,
    appliedAt: Temporal.Now.instant().toString(),
    // The marker keeps every codemod ever applied, so the CI guard and a resumed run see the whole history.
    codemods: uniqueCodemodRunsPerVersion([...previous.codemods, ...ran]),
    ...carryOverManual(previous, manualEntries.map(toMarkerManual)),
  });
  out.err(
    `  ⚠ ${ran.length} codemod(s) already applied; wrote marker at ${version} so a re-run resumes at the failed one.`,
  );
}

// Writes the marker and the CHANGELOG.md of a successful --apply.
function recordUpgrade(
  run: ApplyRun,
  applied: {
    readonly manualEntries: readonly ChangelogEntry[];
    readonly ran: readonly UpgradeMarkerCodemod[];
    readonly codemods: readonly UpgradeMarkerCodemod[];
    // undefined when there is no version bump to add a CHANGELOG.md section for.
    readonly bumpedFrom: string | undefined;
  },
): void {
  const { out, targetDir, plan, markerVersion } = run;
  const { manualEntries, ran, codemods, bumpedFrom } = applied;
  const afterAffectsScan = autoResolveUnaffected(
    out,
    targetDir,
    manualEntries,
    plan.allEntries,
    run.previous,
    Temporal.Now.instant().toString(),
    run.location.affectsDetectors,
  );
  const carried = carryOverManual(afterAffectsScan, manualEntries.map(toMarkerManual));
  writeUpgradeMarker(targetDir, {
    version: markerVersion,
    appliedAt: Temporal.Now.instant().toString(),
    codemods,
    ...carried,
  });
  rewriteUpgradeChangelog(
    targetDir,
    bumpedFrom === undefined
      ? syncedChangelog(afterAffectsScan.resolvedManual)
      : (existing) =>
          changelogWithBump(existing, {
            from: bumpedFrom,
            to: markerVersion,
            pending: plan.pending,
            manualEntries,
            ran,
            previous: afterAffectsScan,
          }),
  );
  out.log(
    `  ✓ Applied ${ran.length} codemod(s). Wrote ${join(targetDir, ".kumiko/upgrade-state.json")}`,
  );
  logOpenManual(out, carried.pendingManual ?? [], run.manualDetails);
}

// Stops on the first failure and returns null; codemods that already ran are
// kept in a partial marker.
async function runCodemods(
  run: ApplyRun,
  codemodEntries: readonly (ChangelogEntry & { readonly codemod: string })[],
  manualEntries: readonly ChangelogEntry[],
): Promise<UpgradeMarkerCodemod[] | null> {
  const { out, targetDir, dryRun } = run;
  const { repoRoot, resolveFrom } = run.location;
  const resolveScript = codemodResolverFor(run.location);
  if (resolveScript === null) {
    const searched = resolveFrom === undefined ? repoRoot : `${resolveFrom} and ${repoRoot}`;
    out.err(
      `  ✗ could not locate @cosmicdrift/kumiko-feature-ast/src/scripts/codemod — is @cosmicdrift/kumiko-cli or @cosmicdrift/kumiko-dev-server installed? searched from ${searched} upward`,
    );
    return null;
  }
  const ran: UpgradeMarkerCodemod[] = [];
  const abortAt = (failedVersion: string, message: string): null => {
    out.err(message);
    if (!dryRun) writePartialMarker(run, { failedVersion, manualEntries, ran });
    return null;
  };
  for (const e of codemodEntries) {
    const scriptPath = resolveScript(e.codemod);
    if (!scriptPath) {
      return abortAt(
        e.version,
        `  ✗ ${e.version} · ${e.title} — invalid codemod path "${e.codemod}"`,
      );
    }

    out.log(`  → ${e.version} · running ${e.codemod}${dryRun ? " (dry-run)" : ""}`);
    const result = await runCodemodScript(scriptPath, targetDir, repoRoot, dryRun);
    if (result.output) out.log(result.output);
    if (!result.ok) return abortAt(e.version, `  ✗ ${e.version} · ${e.codemod} failed`);
    ran.push({ version: e.version, codemod: e.codemod, title: e.title });
  }
  return ran;
}

// A canary baseline filters its release entries out, so the bump to the release has no pending entry but still needs its section.
function markerBumpedFrom({ plan, markerVersion }: ApplyRun): string | undefined {
  // Bootstrap and --from are no real bump.
  if (plan.explicitFrom || plan.markerRead.kind !== "ok") return undefined;
  return plan.markerRead.version === markerVersion ? undefined : plan.markerRead.version;
}

function logManualWork(out: UpgradeCliOut, manualEntries: readonly ChangelogEntry[]): void {
  for (const e of manualEntries) {
    out.log(
      hasCodemod(e)
        ? `  ⚠ ${e.version} · ${e.title} — codemod covers only part, manual migration still required`
        : `  ⚠ ${e.version} · ${e.title} — no codemod, manual migration required`,
    );
  }
}

// Runs every pending entry's codemod, oldest version first (so a
// later codemod can assume an earlier one already ran). Writes the marker
// whenever dryRun is false — even with zero pending entries, so an
// already-current app still gets a bootstrap marker recording its installed version.
async function applyCodemods(run: ApplyRun): Promise<number> {
  const { out, plan, dryRun, previous } = run;
  const { pending } = plan;
  if (pending.length === 0) {
    out.log("  ✓ Nothing new since your version.");
    if (!dryRun) {
      recordUpgrade(run, {
        manualEntries: [],
        ran: [],
        codemods: previous.codemods,
        bumpedFrom: markerBumpedFrom(run),
      });
    }
    return 0;
  }

  const breaking = pending.filter((e) => e.type === "breaking");
  // A codemod is worth running whatever the entry's type: an improvement that
  // moves a module ships one too, and skipping it leaves the deprecated path in place.
  const codemodEntries = uniqueCodemodRunsPerVersion(
    pending.filter(hasCodemod).sort((a, b) => compareVersions(a.version, b.version)),
  );
  const manualEntries = breaking.filter(needsManualMigration);

  logManualWork(out, manualEntries);

  if (codemodEntries.length === 0) {
    out.log(
      breaking.length > 0
        ? "  No automatable codemods among the pending changes."
        : "  ✓ No breaking changes pending.",
    );
    if (!dryRun) {
      recordUpgrade(run, {
        manualEntries,
        ran: [],
        codemods: previous.codemods,
        bumpedFrom: plan.currentVersion,
      });
    }
    return 0;
  }

  const ran = await runCodemods(run, codemodEntries, manualEntries);
  if (ran === null) return 1;
  if (dryRun) {
    out.log(`  ✓ Dry-run: ${ran.length} codemod(s) would run. Nothing written.`);
    return 0;
  }
  recordUpgrade(run, {
    manualEntries,
    ran,
    codemods: uniqueCodemodRunsPerVersion([...previous.codemods, ...ran]),
    bumpedFrom: plan.currentVersion,
  });
  return 0;
}

export async function applyPlannedUpgrade(
  args: ParsedArgs,
  target: Pick<ApplyRun, "out" | "targetDir" | "plan" | "location">,
): Promise<number> {
  const { out, targetDir, plan } = target;
  // Marker must reflect what is actually installed under the target (or
  // cwd), not the --from/marker filter baseline — otherwise CI stays green forever.
  const dryRun = getFlag(args, "dry-run");
  if (plan.targetInstalledVersion === null && !dryRun) {
    return failUpgrade(
      out,
      `Could not detect the installed Kumiko version under ${targetDir}.`,
      "Refusing to write an upgrade marker without it (--from is only a filter).",
    );
  }
  out.log("");
  const code = await applyCodemods({
    ...target,
    dryRun,
    markerVersion: plan.targetInstalledVersion ?? plan.currentVersion,
    previous: carryOf(plan.markerRead),
    manualDetails: getFlag(args, "verbose") ? manualDetailsOf(plan.allEntries) : undefined,
  });
  out.log("");
  return code;
}
