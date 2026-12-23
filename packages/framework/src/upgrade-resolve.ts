import { getFlag, getStringFlag, type ParsedArgs } from "./arg-parser.ts";
import { syncResolvedManualStatuses } from "./upgrade-changelog.ts";
import {
  readMarker,
  rewriteUpgradeChangelog,
  type UpgradeCliOut,
  writeUpgradeMarker,
} from "./upgrade-cli-internals.ts";
import {
  dedupeManualById,
  MAX_RESOLVE_REASON_LENGTH,
  type ManualResolution,
  type UpgradeMarkerManual,
  type UpgradeMarkerResolvedManual,
} from "./upgrade-marker-parse.ts";
import { failUpgrade, logOpenManual, printable } from "./upgrade-report.ts";

// An app that never ran a bump has no CHANGELOG.md to keep in step.
export function syncedChangelog(
  resolvedManual: readonly UpgradeMarkerResolvedManual[],
): (existing: string | undefined) => string | undefined {
  return (existing) =>
    existing === undefined ? undefined : syncResolvedManualStatuses(existing, resolvedManual);
}

function parseResolveInput(
  args: ParsedArgs,
): { readonly refs: readonly string[]; readonly reason: string } | { readonly error: string } {
  if (getFlag(args, "apply")) return { error: "--resolve cannot be combined with --apply." };
  if (getFlag(args, "dry-run")) return { error: "--resolve cannot be combined with --dry-run." };
  const refs = (getStringFlag(args, "resolve") ?? "")
    .split(",")
    .map((ref) => ref.trim())
    .filter((ref) => ref.length > 0);
  if (refs.length === 0) return { error: "--resolve needs at least one id or version." };
  const reason = getStringFlag(args, "reason")?.trim() ?? "";
  if (reason.length === 0) return { error: '--resolve requires --reason "<text>".' };
  if (reason.length > MAX_RESOLVE_REASON_LENGTH) {
    return { error: `--reason is too long (max ${MAX_RESOLVE_REASON_LENGTH} characters).` };
  }
  return { refs, reason };
}

function matchManualRefs(
  open: readonly UpgradeMarkerManual[],
  refs: readonly string[],
): { readonly resolvedIds: ReadonlySet<string>; readonly errors: readonly string[] } {
  const resolvedIds = new Set<string>();
  const errors: string[] = [];
  for (const ref of refs) {
    const byVersion = open.filter((entry) => entry.version === ref);
    const match =
      open.find((entry) => entry.id === ref) ?? (byVersion.length === 1 ? byVersion[0] : undefined);
    if (match !== undefined) {
      resolvedIds.add(match.id);
    } else if (byVersion.length > 1) {
      const ids = byVersion.map((entry) => entry.id).join(", ");
      errors.push(`"${ref}" matches ${byVersion.length} open entries, pass one of: ${ids}`);
    } else {
      errors.push(`"${ref}" matches no open manual migration`);
    }
  }
  return { resolvedIds, errors };
}

export function resolveManualMigrations(
  out: UpgradeCliOut,
  args: ParsedArgs,
  targetDir: string,
): number {
  const input = parseResolveInput(args);
  if ("error" in input) return failUpgrade(out, input.error);
  const read = readMarker(targetDir);
  if (read.kind === "missing") {
    return failUpgrade(
      out,
      `No .kumiko/upgrade-state.json under ${targetDir}, nothing to resolve.`,
    );
  }
  if (read.kind === "invalid")
    return failUpgrade(out, "invalid .kumiko/upgrade-state.json, fix it first.");

  const open = read.marker.pendingManual;
  const { resolvedIds, errors } = matchManualRefs(open, input.refs);
  if (errors.length > 0) return failUpgrade(out, ...errors, "Nothing was written.");
  const { reason } = input;

  const resolution: ManualResolution = getFlag(args, "not-applicable")
    ? "not-applicable"
    : "migrated";
  const resolvedAt = Temporal.Now.instant().toString();
  const newlyResolved = open
    .filter((entry) => resolvedIds.has(entry.id))
    .map((entry): UpgradeMarkerResolvedManual => ({ ...entry, resolution, reason, resolvedAt }));
  const remaining = open.filter((entry) => !resolvedIds.has(entry.id));
  const resolvedManual = dedupeManualById([...read.marker.resolvedManual, ...newlyResolved]);
  writeUpgradeMarker(targetDir, {
    version: read.marker.version,
    appliedAt: read.marker.appliedAt,
    codemods: read.marker.codemods,
    ...(remaining.length > 0 && { pendingManual: remaining }),
    resolvedManual,
  });
  rewriteUpgradeChangelog(targetDir, syncedChangelog(resolvedManual));
  out.log("");
  out.log(`  ✓ Marked ${newlyResolved.length} manual migration(s) as ${resolution}:`);
  for (const entry of newlyResolved) {
    out.log(`    ${printable(entry.id)} · ${printable(entry.title)}`);
  }
  if (remaining.length > 0) logOpenManual(out, remaining);
  out.log("");
  return 0;
}
