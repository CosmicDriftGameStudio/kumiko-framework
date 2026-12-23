import type { DeclarativeEventMigration, EventUpcastFn } from "@cosmicdrift/kumiko-types/handlers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_CONFIG_EVENTS_JOBS_RULES } from "./boot-validator/definition-config-events-jobs-rules.ts";
import type { FeatureBuilderState } from "./feature-builder-state.ts";
import { qn, toKebab } from "./qualified-name.ts";

// Each entry of defineEvent's `migrations` option registers a single upcast step.
export function registerEventMigration(
  state: FeatureBuilderState,
  featureName: string,
  eventName: string,
  step: {
    readonly fromVersion: number;
    readonly toVersion: number;
    readonly transform: EventUpcastFn | DeclarativeEventMigration;
  },
  piiFieldNames: ReadonlySet<string>,
): void {
  const { fromVersion, toVersion, transform } = step;
  if (toVersion !== fromVersion + 1) {
    throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.eventMigrationStepSize, {
      message:
        `[Feature ${featureName}] defineEvent("${eventName}") migrations: only single-step migrations are allowed — toVersion must be fromVersion + 1 (got ${fromVersion} -> ${toVersion}). ` +
        `Chain larger jumps by declaring each step separately.`,
    });
  }
  if (!Number.isInteger(fromVersion) || fromVersion < 1) {
    throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.eventMigrationFromVersionInvalid, {
      message: `[Feature ${featureName}] defineEvent("${eventName}") migrations: fromVersion must be >= 1, got ${String(fromVersion)}`,
    });
  }
  const qualified = qn(toKebab(featureName), "event", toKebab(eventName));
  const list = state.eventMigrations[eventName] ?? [];
  if (list.some((m) => m.fromVersion === fromVersion)) {
    throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.eventMigrationDuplicateStep, {
      message: `[Feature ${featureName}] defineEvent("${eventName}") migrations: a migration from v${fromVersion} is already declared. Each step may only be declared once.`,
    });
  }
  const transformFn =
    typeof transform === "function"
      ? transform
      : compileEventMigration(eventName, transform, piiFieldNames);
  list.push({ eventName: qualified, fromVersion, toVersion, transform: transformFn });
  state.eventMigrations[eventName] = list;
}

// Compile the declarative {rename, default, map} migration spec into an
// EventUpcastFn. Fixed order: rename → default → map.
function compileEventMigration(
  eventName: string,
  spec: DeclarativeEventMigration,
  piiFieldNames: ReadonlySet<string>,
): EventUpcastFn {
  const renames = Object.entries(spec.rename ?? {});
  // A ciphertext is bound to its field name (AAD = subjectKey|field), and a migration has no
  // KMS access to re-seal it, so renaming a personal field would make every old value unreadable.
  for (const [from, to] of renames) {
    if (piiFieldNames.has(from) || piiFieldNames.has(to)) {
      throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.eventMigrationRenamePiiField, {
        message: `Declarative event migration of "${eventName}": rename "${from}" -> "${to}" touches a piiFields entry. Its ciphertext is bound to the field name and cannot be moved by a migration, so every historical value would become unreadable. Keep the old name in the payload, or add the new field and let the app re-encrypt through a data job.`,
      });
    }
  }
  // Registration-time (not replay-time) check: two rename sources mapping to
  // the same target would silently drop one value on every future replay —
  // event migrations run against the full production event history, so a
  // typo here must fail loud at defineEvent() registration time, not at replay.
  const renameTargets = new Map<string, string>();
  for (const [from, to] of renames) {
    const existing = renameTargets.get(to);
    if (existing !== undefined) {
      throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.eventMigrationRenameCollision, {
        message: `Declarative event migration: rename collision — both "${existing}" and "${from}" rename to "${to}". Only one source may map to a given target.`,
      });
    }
    renameTargets.set(to, from);
  }
  return (payload) => {
    if (!isPlainObject(payload)) {
      throw new Error("Declarative event migration expects an object payload");
    }
    const next = { ...payload };
    for (const [from, to] of Object.entries(spec.rename ?? {})) {
      if (from in next) {
        next[to] = next[from];
        delete next[from];
      }
    }
    for (const [key, value] of Object.entries(spec.default ?? {})) {
      if (!(key in next)) next[key] = value;
    }
    for (const [key, fn] of Object.entries(spec.map ?? {})) {
      if (key in next) next[key] = fn(next[key]);
    }
    return next;
  };
}
