import { sortEntries } from "./engine/feature-changelog.ts";
import { type ChangelogEntry, compareVersions, filterEntriesAfter } from "./engine/index.ts";
import {
  dedupeManualById,
  type MarkerCarry,
  manualEntryId,
  SEMVER_RE,
  type StoredMarker,
  type UpgradeMarkerCodemod,
  type UpgradeMarkerManual,
  type UpgradeMarkerResolvedManual,
} from "./upgrade-marker-parse.ts";

export const SEMVER_CORE_RE = /^(\d+\.\d+\.\d+)(?:-[0-9A-Za-z.-]+)?$/;

function releaseCoreOf(version: string): string {
  return SEMVER_CORE_RE.exec(version)?.[1] ?? version;
}

export type UpgradeMarker = {
  readonly version: string;
  readonly appliedAt: string;
  readonly codemods: readonly UpgradeMarkerCodemod[];
  readonly pendingManual?: readonly UpgradeMarkerManual[];
  readonly resolvedManual?: readonly UpgradeMarkerResolvedManual[];
};

export type MarkerRead =
  | { readonly kind: "missing" }
  | { readonly kind: "invalid" }
  | { readonly kind: "ok"; readonly version: string; readonly marker: StoredMarker };

type UpgradeBaseline = {
  readonly currentVersion: string;
  readonly installedVersion: string | null;
  readonly markerRead: MarkerRead;
  readonly explicitFrom: boolean;
};

export type UpgradePlan = UpgradeBaseline & {
  readonly targetInstalledVersion: string | null;
  readonly allEntries: readonly ChangelogEntry[];
  readonly pending: readonly ChangelogEntry[];
};

// The file access of the apply and resolve commands: only upgrade-cli.ts may import node:fs.
export type UpgradeFiles = {
  readonly readMarker: () => MarkerRead;
  readonly writeMarker: (marker: UpgradeMarker) => void;
  // Writes what `rewrite` returns for the current CHANGELOG.md; undefined leaves it alone.
  readonly rewriteChangelog: (
    rewrite: (existing: string | undefined) => string | undefined,
  ) => void;
  // null when no installed feature-ast ships the codemod scripts.
  readonly findCodemodScripts: (from: {
    readonly repoRoot: string;
    readonly resolveFrom?: string | undefined;
  }) => ((codemodField: string) => string | null) | null;
};

export type Planned<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "error"; readonly lines: readonly string[] };

export function planError(...lines: readonly string[]): Planned<never> {
  return { kind: "error", lines };
}

export function resolveUpgradeBaseline(found: {
  readonly installedVersion: string | null;
  readonly markerRead: MarkerRead;
  readonly fromFlag: string | undefined;
}): Planned<UpgradeBaseline> {
  const { installedVersion, markerRead, fromFlag } = found;
  // Filter baseline: explicit --from wins, otherwise the marker recorded
  // under targetDir (what was last actually applied there), falling back to
  // the installed version only when no marker exists yet (bootstrap).
  // Baselining on installedVersion here would silently treat every
  // changelog entry up to the installed version as already handled, even
  // when the marker says otherwise — a bare `--apply` would then always
  // report "Nothing new" and bootstrap the marker onto the installed
  // version, hiding breaking changes the marker never actually saw.
  const marker = fromFlag === undefined ? markerRead : { kind: "missing" as const };
  if (marker.kind === "invalid") {
    return planError("invalid .kumiko/upgrade-state.json, fix it or pass --from <version>");
  }
  const currentVersion =
    fromFlag ?? (marker.kind === "ok" ? marker.version : undefined) ?? installedVersion;
  if (!currentVersion) {
    return planError(
      "Could not detect Kumiko version.",
      "Run from an app directory with node_modules, or use --from <version>.",
    );
  }
  if (!SEMVER_RE.test(currentVersion)) {
    return planError(
      `Invalid version format: "${currentVersion}" — expected x.y.z or x.y.z-<prerelease>`,
    );
  }
  return {
    kind: "ok",
    value: { currentVersion, installedVersion, markerRead, explicitFrom: fromFlag !== undefined },
  };
}

const NO_CARRY: MarkerCarry = { codemods: [], pendingManual: [], resolvedManual: [] };

export function carryOf(read: MarkerRead): MarkerCarry {
  return read.kind === "ok" ? read.marker : NO_CARRY;
}

export function hasCodemod(e: ChangelogEntry): e is ChangelogEntry & { codemod: string } {
  return typeof e.codemod === "string" && e.codemod.length > 0;
}

export function needsManualMigration(e: ChangelogEntry): boolean {
  return !hasCodemod(e) || e.manualAfterCodemod === true;
}

// Breaking entries that need hand work carry the id `kumiko-upgrade --resolve` takes.
export function manualIdOf(entry: ChangelogEntry): string | undefined {
  return entry.type === "breaking" && needsManualMigration(entry)
    ? manualEntryId(entry.version, entry.title)
    : undefined;
}

export function toMarkerManual(entry: ChangelogEntry): UpgradeMarkerManual {
  return {
    id: manualEntryId(entry.version, entry.title),
    version: entry.version,
    title: entry.title,
  };
}

// Open manual items survive every marker write until --resolve or the affects scan moves them.
export function carryOverManual(
  previous: MarkerCarry,
  newManual: readonly UpgradeMarkerManual[],
): Pick<UpgradeMarker, "pendingManual" | "resolvedManual"> {
  const resolvedIds = new Set(previous.resolvedManual.map((entry) => entry.id));
  const pendingManual = dedupeManualById([...previous.pendingManual, ...newManual]).filter(
    (entry) => !resolvedIds.has(entry.id),
  );
  return {
    ...(pendingManual.length > 0 && { pendingManual }),
    ...(previous.resolvedManual.length > 0 && { resolvedManual: previous.resolvedManual }),
  };
}

// A canary baseline (0.425.0-next-…) sorts below 0.425.0, so every 0.425.0
// entry stays after it, also those already handled at that canary. Those the
// marker recorded (codemod run, manual step tracked) and plain notes are done;
// a codemod or manual step added by a later canary is not. Without a marker the
// installed canary is the baseline and all of its release is done, but only when
// the baseline really is the installed version: an explicit --from or an
// unreadable marker says nothing about what the canary already handled.
function isDoneAtCanaryBaseline(
  entry: ChangelogEntry,
  baseline: Pick<
    UpgradePlan,
    "currentVersion" | "markerRead" | "targetInstalledVersion" | "explicitFrom"
  >,
): boolean {
  const { currentVersion, markerRead, targetInstalledVersion, explicitFrom } = baseline;
  const baselineCore = releaseCoreOf(currentVersion);
  if (baselineCore === currentVersion || entry.version !== baselineCore) return false;
  if (markerRead.kind === "missing") {
    return !explicitFrom && currentVersion === targetInstalledVersion;
  }
  if (markerRead.kind !== "ok") return false;
  const { codemods, pendingManual, resolvedManual } = markerRead.marker;
  const codemodRecorded =
    !hasCodemod(entry) ||
    codemods.some((run) => run.version === entry.version && run.codemod === entry.codemod);
  const manualId = manualIdOf(entry);
  const manualRecorded =
    manualId === undefined || [...pendingManual, ...resolvedManual].some((m) => m.id === manualId);
  return codemodRecorded && manualRecorded;
}

export function pendingEntries(
  allEntries: readonly ChangelogEntry[],
  target: Omit<UpgradePlan, "allEntries" | "pending">,
): readonly ChangelogEntry[] {
  const { targetInstalledVersion } = target;
  // Changelogs can be found in a parent workspace's newer install. A change
  // the repo has not installed yet is not pending for it. A canary installs
  // the entries of the release it previews.
  const installedEntries =
    targetInstalledVersion === null
      ? allEntries
      : allEntries.filter(
          (entry) => compareVersions(entry.version, releaseCoreOf(targetInstalledVersion)) <= 0,
        );
  return sortEntries(
    filterEntriesAfter(installedEntries, target.currentVersion).filter(
      (entry) => !isDoneAtCanaryBaseline(entry, target),
    ),
  );
}
