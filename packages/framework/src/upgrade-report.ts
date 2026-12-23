import { collapseLineBreaks } from "@cosmicdrift/kumiko-types/collapse-line-breaks";
import { type ChangelogEntry, compareVersions } from "./engine/index.ts";
import type { UpgradeCliOut } from "./upgrade-cli-internals.ts";
import { manualEntryId, type UpgradeMarkerManual } from "./upgrade-marker-parse.ts";
import { carryOf, hasCodemod, manualIdOf, type UpgradePlan } from "./upgrade-plan.ts";

export function failUpgrade(out: UpgradeCliOut, ...lines: readonly string[]): number {
  out.err("");
  for (const line of lines) out.err(`  ${line}`);
  out.err("");
  return 1;
}

// The marker file is editable repo content; a tampered title must not reach
// the terminal as an escape sequence.
export function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, "");
}

// Detail and migration text of the changelog entries behind the open manual items, keyed by manual id.
export type ManualDetails = ReadonlyMap<string, Pick<ChangelogEntry, "detail" | "migration">>;

export function manualDetailsOf(entries: readonly ChangelogEntry[]): ManualDetails {
  return new Map(
    entries.map((entry) => [
      manualEntryId(entry.version, entry.title),
      { detail: entry.detail, migration: entry.migration },
    ]),
  );
}

export function logOpenManual(
  out: UpgradeCliOut,
  open: readonly UpgradeMarkerManual[],
  details?: ManualDetails,
): void {
  // skip: no open manual migrations, nothing to report
  if (open.length === 0) return;
  out.log(`  ⚠ ${open.length} manual migration(s) still open:`);
  for (const entry of open) {
    out.log(`    ${printable(entry.id)} · ${printable(entry.version)} · ${printable(entry.title)}`);
    const entryDetails = details?.get(entry.id);
    if (entryDetails?.detail)
      out.log(`      ${printable(collapseLineBreaks(entryDetails.detail, " "))}`);
    if (entryDetails?.migration) out.log(`      → Migration: ${printable(entryDetails.migration)}`);
  }
  out.log(
    '  Migrate them by hand, then mark them done: kumiko-upgrade --resolve <id|version> --reason "<what you did>" [--not-applicable]',
  );
}

export function reportUpgradeJson(out: UpgradeCliOut, plan: UpgradePlan): number {
  const { currentVersion, installedVersion } = plan;
  const { pendingManual } = carryOf(plan.markerRead);
  const pendingWithManualId = plan.pending.map((entry) => {
    const manualId = manualIdOf(entry);
    return manualId === undefined ? entry : { ...entry, manualId };
  });
  out.log(
    JSON.stringify(
      { currentVersion, installedVersion, pending: pendingWithManualId, pendingManual },
      null,
      2,
    ),
  );
  return 0;
}

function logEntryDetail(out: UpgradeCliOut, entry: ChangelogEntry, verbose: boolean): void {
  if (verbose && entry.detail) {
    out.log(`      ${entry.detail}`);
  }
}

function logBreakingSection(
  out: UpgradeCliOut,
  breaking: readonly ChangelogEntry[],
  verbose: boolean,
): void {
  // skip: no breaking entries, the section is omitted
  if (breaking.length === 0) return;
  out.log(`  ⚠ BREAKING (${breaking.length})`);
  out.log("");
  for (const e of breaking) {
    const manualId = manualIdOf(e);
    const manualTag = manualId === undefined ? "" : `  [${manualId}]`;
    out.log(`    ${e.version} · ${e.title}${manualTag}`);
    logEntryDetail(out, e, verbose);
    if (e.migration) {
      out.log(`      → Migration: ${e.migration}`);
    }
    out.log("");
  }
}

function logNonBreakingSection(
  out: UpgradeCliOut,
  entries: readonly ChangelogEntry[],
  section: {
    readonly heading: string;
    readonly verbose: boolean;
    readonly showCodemod: boolean;
  },
): void {
  // skip: no entries of this type, the section is omitted
  if (entries.length === 0) return;
  out.log(`  ✓ ${section.heading} (${entries.length})`);
  out.log("");
  for (const e of entries) {
    out.log(`    ${e.version} · ${e.title}`);
    logEntryDetail(out, e, section.verbose);
    if (section.showCodemod && hasCodemod(e)) {
      out.log(`      → codemod: ${e.codemod} (runs on --apply)`);
    }
  }
  out.log("");
}

function logApplyHint(out: UpgradeCliOut, plan: UpgradePlan): void {
  const { markerRead, targetInstalledVersion } = plan;
  const markerBehindInstalled =
    markerRead.kind === "ok" &&
    targetInstalledVersion !== null &&
    compareVersions(markerRead.version, targetInstalledVersion) < 0;
  // skip: nothing differs between marker and installed version, so there is nothing to record.
  if (plan.pending.length === 0 && !markerBehindInstalled) return;
  out.log("  Nothing is recorded yet: the upgrade CHANGELOG and the marker are only");
  out.log("  written by --apply (add --dry-run to preview without writing).");
  out.log("");
}

function logPendingSections(
  out: UpgradeCliOut,
  pending: readonly ChangelogEntry[],
  verbose: boolean,
): void {
  const breaking = pending.filter((e) => e.type === "breaking");
  logBreakingSection(out, breaking, verbose);
  logNonBreakingSection(
    out,
    pending.filter((e) => e.type === "improvement"),
    { heading: "IMPROVEMENTS", verbose, showCodemod: true },
  );
  logNonBreakingSection(
    out,
    pending.filter((e) => e.type === "fix"),
    { heading: "FIXES", verbose, showCodemod: false },
  );
  if (breaking.length > 0) {
    out.log("  ⚠ Review breaking changes above before upgrading.");
    out.log("  Run with --verbose for full migration details.");
    out.log("");
  }
}

export function reportUpgradeText(out: UpgradeCliOut, plan: UpgradePlan, verbose: boolean): number {
  const openManual = carryOf(plan.markerRead).pendingManual;
  const manualDetails = verbose ? manualDetailsOf(plan.allEntries) : undefined;

  out.log("");
  out.log(`  Upgrade: ${plan.currentVersion} → latest`);
  out.log("");
  if (plan.pending.length === 0) {
    out.log("  ✓ Nothing new since your version.");
    out.log("");
  } else {
    logPendingSections(out, plan.pending, verbose);
  }
  logApplyHint(out, plan);
  logOpenManual(out, openManual, manualDetails);
  return 0;
}
