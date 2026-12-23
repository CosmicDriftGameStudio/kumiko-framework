import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { type BaselineRegression, compareToBaseline } from "./baseline-compare";
import type { GuardViolation } from "./guard-kit";

type Counts = Readonly<Record<string, number>>;

// No generated/total fields: parallel PRs that freeze different files must not collide on them.
// Older files that still carry them load fine, the extra fields are ignored.
type BaselinePayload = {
  readonly format: number;
  readonly perFile: Record<string, number>;
};

function totalOf(counts: Counts): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

export function baselineRatchet(args: {
  readonly file: string;
  readonly formatVersion: number;
  readonly unit: string;
}) {
  const write = (current: Counts): void => {
    const perFile = Object.fromEntries(
      Object.entries(current).sort(([a], [b]) => a.localeCompare(b)),
    );
    const payload: BaselinePayload = { format: args.formatVersion, perFile };
    writeFileSync(args.file, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`  Baseline written: ${args.file} (total ${totalOf(perFile)})`);
  };

  // A string result says why the file cannot be compared against.
  const readBaseline = (driftHint: string): BaselinePayload | string => {
    let raw: Partial<BaselinePayload>;
    try {
      raw = JSON.parse(readFileSync(args.file, "utf-8"));
    } catch (e) {
      return `Baseline file unreadable (broken JSON, merge marker, aborted write): ${e instanceof Error ? e.message : String(e)}. ${driftHint}`;
    }
    if (raw.format !== args.formatVersion) {
      return `Baseline format drift: expected format=${args.formatVersion}, read format=${raw.format ?? "<missing>"}. ${driftHint}`;
    }
    if (typeof raw.perFile !== "object" || raw.perFile === null) {
      return `Baseline file has no valid "perFile" object. ${driftHint}`;
    }
    return raw as BaselinePayload;
  };

  const check = (
    current: Counts,
    remediation: string,
    opts: {
      readonly formatDriftRemediation?: string;
      readonly resolveLine?: (file: string) => number;
      // No console output; the violations are the same as in a normal run.
      readonly silent?: boolean;
    } = {},
  ): GuardViolation[] => {
    const violationsFor = (
      entries: readonly BaselineRegression[],
      message: (entry: BaselineRegression) => string,
      kind: "headroom" | "regression" = "regression",
    ): GuardViolation[] =>
      entries.map((entry) => ({
        file: entry.file,
        line: opts.resolveLine?.(entry.file) ?? 1,
        message: message(entry),
        kind,
      }));

    if (!existsSync(args.file)) {
      return violationsFor(
        compareToBaseline(current, {}).regressions,
        (regression) =>
          `${args.unit} without a baseline file (${args.file}): ${regression.current} not frozen. Freeze the current state once with \`--write-baseline\`. ${remediation}`,
      );
    }
    const baseline = readBaseline(opts.formatDriftRemediation ?? remediation);
    if (typeof baseline === "string") return [{ file: args.file, line: 1, message: baseline }];

    const { regressions, reductions } = compareToBaseline(current, baseline.perFile);
    const violations = [
      ...violationsFor(
        regressions,
        (regression) =>
          `${args.unit} over baseline: baseline=${regression.baseline} current=${regression.current} (+${regression.current - regression.baseline}). ${remediation}`,
      ),
      ...violationsFor(
        reductions,
        (reduction) =>
          `${args.unit} under baseline: baseline=${reduction.baseline} current=${reduction.current}. The baseline ${basename(args.file)} has headroom that would let new findings in unnoticed; tighten it with \`--write-baseline\` and commit it.`,
        "headroom",
      ),
    ];
    if (violations.length === 0 && !opts.silent) {
      console.log(`  ✓ Baseline (${totalOf(baseline.perFile)}) — current ${totalOf(current)}`);
    }
    return violations;
  };

  const handleCli = (current: Counts): boolean => {
    const cliArgs = process.argv.slice(2);
    if (cliArgs.includes("--write-baseline")) {
      write(current);
      return true;
    }
    if (cliArgs.includes("--no-baseline")) {
      console.log("  Baseline comparison skipped (--no-baseline).");
      return true;
    }
    return false;
  };
  return { write, check, handleCli };
}
