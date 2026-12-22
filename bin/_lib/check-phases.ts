export const CHECK_PHASES = ["static", "tests"] as const;

export type CheckPhase = (typeof CHECK_PHASES)[number];

const PHASE_FLAG_PREFIX = "--phase=";

function parseFlagValues<Value extends string>(
  args: readonly string[],
  prefix: string,
  valid: readonly Value[],
  label: string,
): ReadonlySet<Value> {
  const isValid = (value: string): value is Value => (valid as readonly string[]).includes(value);
  const requested = args
    .filter((arg) => arg.startsWith(prefix))
    .map((arg) => arg.slice(prefix.length));
  if (requested.length === 0) return new Set(valid);
  const unknown = requested.filter((value) => !isValid(value));
  if (unknown.length > 0) {
    throw new Error(`Unknown ${label}(s): ${unknown.join(", ")}. Valid: ${valid.join(", ")}`);
  }
  return new Set(requested.filter(isValid));
}

/** `static` = Biome, TypeScript, guards and audits; `tests` = unit, DOM (and integration locally).
 *  Without `--phase` every phase runs, so a plain `kumiko check` is unchanged. */
export function parseCheckPhases(args: readonly string[]): ReadonlySet<CheckPhase> {
  return parseFlagValues(args, PHASE_FLAG_PREFIX, CHECK_PHASES, "check phase");
}

export const GUARD_SUITES_STEP_NAME = "kumiko check (boot + guard suites)";

/** `guard-suites` = the published `kumiko check`, `other` = every other static step. CI runs them
 *  on separate runners: the guard suites take longer than all other static steps together. */
export const STATIC_GROUPS = ["guard-suites", "other"] as const;

export type StaticGroup = (typeof STATIC_GROUPS)[number];

const STATIC_GROUP_FLAG_PREFIX = "--static-group=";

/** Without `--static-group` every group runs. */
export function parseStaticGroups(args: readonly string[]): ReadonlySet<StaticGroup> {
  return parseFlagValues(args, STATIC_GROUP_FLAG_PREFIX, STATIC_GROUPS, "static group");
}

export function selectStaticSteps<Step extends { readonly name: string }>(
  steps: readonly Step[],
  groups: ReadonlySet<StaticGroup>,
): readonly Step[] {
  return steps.filter((step) =>
    groups.has(step.name === GUARD_SUITES_STEP_NAME ? "guard-suites" : "other"),
  );
}
