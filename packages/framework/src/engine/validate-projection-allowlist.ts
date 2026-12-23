// Boot-validation for r.step.unsafeProjection* allowlist.
//
// Q10 declared the allowlist a hard requirement: every unsafeProjection*
// step must target a table that the owning feature explicitly declared
// via r.requires.projection("table_name"), and that table must NOT be
// one of the registered aggregate-tables (those are managed via
// r.entity / r.step.aggregate.*). Boot-error otherwise.
//
// Mechanism: each writeHandler that uses the perform-pipeline form ships
// a closure. We invoke it once at boot with a minimal dummy event to
// extract the immutable step-list, then walk the list looking for the
// known unsafeProjection-* kinds. Resolvers (the per-step arg-callbacks)
// don't run at build time, so dummy event-payloads are fine.
//
// CLOSURE-BODY CONTRACT: the pipeline-closure body (the function passed
// to `stepsPipeline(...)`) must produce its step-list deterministically based
// on the step-builder `r` alone. Reading `event.payload` outside of
// resolvers (i.e. at the top of the closure, not inside a step's `row:`
// or `data:` callback) is forbidden — at boot the dummy payload is `{}`
// and a closure that branches on payload-fields would pass validation
// while production calls produce a different step-list. A throw at
// boot-time is surfaced cleanly; a quietly-different step-list is not
// caught by this validator. A future lint-rule will enforce the contract
// statically; today it lives in this comment + the StepBuilder doc.

import type { WriteEvent } from "@cosmicdrift/kumiko-types/handlers";
import { KUMIKO_META_SYMBOL } from "@cosmicdrift/kumiko-types/schema-table-types";
import { errorMessageOf, isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { resolveTableName } from "../db/entity-table-meta.ts";
import { schemaTableName } from "../db/table-introspection.ts";
import { getStep } from "./define-step.ts";
import { buildPipelineSteps } from "./pipeline.ts";
import type { FeatureDefinition, SessionUser } from "./types/index.ts";

import type { StepInstance } from "./types/step.ts";
import { walkStepInstances } from "./walk-step-instances.ts";

// Listed step-kinds whose `args.table` must be in the owning feature's
// r.requires.projection allowlist. Extend as further unsafeProjection.*
// steps land — don't pre-list hypothetical kinds (CLAUDE.md: don't design
// for scenarios that can't happen).
const UNSAFE_PROJECTION_KINDS = new Set(["unsafeProjectionUpsert", "unsafeProjectionDelete"]);

function hasTableName(value: unknown): value is { readonly tableName: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "tableName" in value &&
    typeof value.tableName === "string"
  );
}

// table()/buildEntityTable spread column handles as enumerable props, so an
// entity field named `tableName`/`source` would shadow the matching meta key —
// the canonical meta under KUMIKO_META_SYMBOL is the only collision-safe source.
function resolveTableNameFromStep(table: unknown): string {
  if (typeof table === "object" && table !== null) {
    // Canonical meta under the unshadowable symbol — preferred path.
    const meta: unknown = Reflect.get(table, KUMIKO_META_SYMBOL);
    if (hasTableName(meta)) return meta.tableName;
    // Plain meta (deriveEntityTableMeta / defineUnmanagedTable — no handle-spread).
    if ("source" in table && hasTableName(table)) return table.tableName;
    const name = schemaTableName(table);
    if (name !== undefined) return name;
  }
  throw new Error(`validate-projection-allowlist: cannot resolve table name from ${String(table)}`);
}

const DUMMY_USER: SessionUser = {
  id: "00000000-0000-0000-0000-000000000000",
  tenantId: "00000000-0000-0000-0000-000000000000",
  roles: [],
};

// Aggregate-tables across all features, table-name → owning feature.
// Two features registering r.entity on the same table is always a bug —
// physical PG-collision aside, the second feature's writes would replay
// the first feature's projections (and vice-versa). Detect and surface
// here so the error names BOTH owners; without this, the silent-set
// would point any later unsafeProjection-error at the wrong feature.
function collectAggregateTables(
  features: readonly FeatureDefinition[],
): ReadonlyMap<string, string> {
  const aggregateTables = new Map<string, string>();
  for (const f of features) {
    for (const [entityName, entity] of Object.entries(f.entities ?? {})) {
      // r.entity strips backingTable from the stored entity, so its physical name lives in entityTables only.
      const backingTable = f.entityTables?.[entityName];
      const tableName =
        backingTable !== undefined
          ? resolveTableNameFromStep(backingTable)
          : resolveTableName(entityName, entity, undefined);
      const existing = aggregateTables.get(tableName);
      if (existing && existing !== f.name) {
        throw new Error(
          `Aggregate-table "${tableName}" is registered by both feature "${existing}" and feature "${f.name}" via r.entity. ` +
            `Each aggregate-table must have a single owning feature — pick distinct table names ` +
            `(via createEntity({ table: "..." })) or remove the duplicate r.entity registration.`,
        );
      }
      aggregateTables.set(tableName, f.name);
    }
  }
  return aggregateTables;
}

function buildStepsAtBoot(
  perform: Parameters<typeof buildPipelineSteps>[0],
  handlerName: string,
  where: string,
): readonly StepInstance[] {
  const dummyEvent: WriteEvent<unknown> = { type: handlerName, payload: {}, user: DUMMY_USER };
  try {
    return buildPipelineSteps(perform, dummyEvent);
  } catch (err) {
    throw new Error(
      `${where} pipeline-closure threw at boot: ${errorMessageOf(err)}. ` +
        `Closure body must produce the step list without reading event-payload fields ` +
        `(those belong inside step resolvers).`,
    );
  }
}

function assertProjectionStepAllowed(
  step: StepInstance,
  feature: FeatureDefinition,
  where: string,
  aggregateTables: ReadonlyMap<string, string>,
): void {
  const stepTable = isPlainObject(step.args) ? step.args["table"] : undefined;
  if (!stepTable) {
    throw new Error(`${where} has a ${step.kind} step without a \`table\` argument.`);
  }
  const tableName = resolveTableNameFromStep(stepTable);

  const aggregateOwner = aggregateTables.get(tableName);
  if (aggregateOwner) {
    throw new Error(
      `${where} uses ${step.kind} on table "${tableName}", ` +
        `but that table is the aggregate-projection of feature "${aggregateOwner}" (registered via r.entity). ` +
        `Aggregate-tables MUST be mutated through r.step.aggregate.* — see step-vocabulary.md Q10.`,
    );
  }

  if (!feature.requiredProjections.has(tableName)) {
    throw new Error(
      `${where} uses ${step.kind} on table "${tableName}", ` +
        `but the feature did not declare it via r.requires.projection("${tableName}"). ` +
        `Add the declaration in defineFeature("${feature.name}", r => { r.requires.projection("${tableName}"); ... }).`,
    );
  }
}

/**
 * Validate every feature's pipeline-form writeHandlers against:
 *   1. the owning feature's r.requires.projection allowlist
 *   2. the cross-feature aggregate-table set (registered via r.entity)
 *
 * Throws on the first violation (fail-fast, consistent with other
 * boot-validations).
 */
export function validateProjectionAllowlist(features: readonly FeatureDefinition[]): void {
  const aggregateTables = collectAggregateTables(features);

  for (const f of features) {
    for (const [handlerName, handler] of Object.entries(f.writeHandlers)) {
      const perform = handler.perform;
      if (perform?.__kind !== "pipeline") continue;

      const where = `[Feature ${f.name}] writeHandler "${handlerName}"`;
      const steps = buildStepsAtBoot(perform, handlerName, where);
      for (const step of walkStepInstances(steps, where)) {
        // Tier-2 step-discovery: require explicit opt-in via
        // r.requires.step("<kind>") for any tier-2+ step. Tier-1 is implicit.
        if (getStep(step.kind)?.tier === 2 && !f.requiredSteps.has(step.kind)) {
          throw new Error(
            `${where} uses tier-2 step "${step.kind}" ` +
              `but did not declare it via r.requires.step("${step.kind}"). ` +
              `Add the declaration in defineFeature("${f.name}", r => { r.requires.step("${step.kind}"); ... }).`,
          );
        }
        if (UNSAFE_PROJECTION_KINDS.has(step.kind)) {
          assertProjectionStepAllowed(step, f, where, aggregateTables);
        }
      }
    }
  }
}
