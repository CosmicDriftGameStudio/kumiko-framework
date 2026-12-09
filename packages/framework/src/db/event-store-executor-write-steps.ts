import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import type { ZodType } from "zod";
import { findMissingConditionalRequirements } from "../engine/field-state.ts";
import {
  findUnavailableSelectOptions,
  type UnavailableSelectOption,
} from "../engine/screen-helpers.ts";
import type { FieldDefinition } from "../engine/types/fields.ts";
import type { UnprocessableOpts } from "../errors/classes.ts";
import {
  VersionConflictError as FrameworkVersionConflict,
  isKumikoError,
  UnprocessableError,
  ValidationError,
  type WriteFailure,
  writeFailure,
} from "../errors/index.ts";

import type { StoredEvent } from "../event-store/index.ts";
import {
  hasLiveProjectionsForEvent,
  markEventProjected,
  runProjectionsForEvent,
} from "../pipeline/projections-runner.ts";
import type { DbRow, DbRunner } from "./connection.ts";
import { projectionRegistryOf } from "./projection-registry-binding.ts";
import { runInSavepointIfSupported } from "./query.ts";

// Custom projections for a write that did not go through the dispatcher (hook or
// job writing a second aggregate). Savepoint like applyEntityEvent: a throwing
// projection fails the write and the caller's transaction rolls it back.
// Projections get the stored event (PII as ciphertext, sensitive fields present) so live equals
// rebuild; the plaintext echo only goes to hooks and the response and is marked as projected.
export async function projectEntityEvent(
  db: TenantDb,
  runner: DbRunner,
  storedEvent: StoredEvent,
  echoEvent: StoredEvent,
): Promise<void> {
  const registry = projectionRegistryOf(db);
  // skip: runner of a connection never bound to an app registry (CLI tools, a bare createTestDb connection): no custom projections to run
  if (!registry) return;
  // skip: no live projection listens — avoid a SAVEPOINT round trip on every plain write
  if (!hasLiveProjectionsForEvent(storedEvent, registry)) return;
  await runInSavepointIfSupported(runner, (sp) =>
    runProjectionsForEvent(storedEvent, registry, sp),
  );
  markEventProjected(echoEvent);
}

export function selectOptionNotAvailableFailure(entries: readonly UnavailableSelectOption[]) {
  const [first] = entries;
  if (!first) return undefined;
  const i18nKey = "kumiko.validation.optionNotAvailable";
  return writeFailure(
    new UnprocessableError("select_option_not_available", {
      i18nKey,
      details: {
        field: first.field,
        value: first.value,
        allowed: first.allowed,
        fields: entries.map((entry) => ({
          path: entry.field,
          code: "select_option_not_available",
          i18nKey,
          params: { allowed: entry.allowed },
        })),
      },
    }),
  );
}

export function missingConditionalRequirementFailure(paths: readonly string[]) {
  if (paths.length === 0) return undefined;
  return writeFailure(
    new ValidationError({
      fields: paths.map((path) => ({
        path,
        code: "required",
        i18nKey: "kumiko.validation.required",
      })),
    }),
  );
}

/** Value-consistency checks on the merged row (create: no `previous`): options a
 *  conditionalOptions rule no longer allows, and requiredWhen values still missing. */
export function fieldStateFailure(
  fields: Readonly<Record<string, FieldDefinition>>,
  values: Record<string, unknown>,
  previous?: Record<string, unknown>,
) {
  return (
    selectOptionNotAvailableFailure(findUnavailableSelectOptions(fields, values, previous)) ??
    missingConditionalRequirementFailure(
      findMissingConditionalRequirements(fields, values, previous),
    )
  );
}

export type PreSaveFn = (
  changes: Record<string, unknown>,
  previous: Record<string, unknown>,
  isNew: boolean,
) => Promise<Record<string, unknown>>;

// preSave runs before ownership checks: authorization must evaluate the row
// as it will actually be persisted, including hook-derived fields. A thrown
// KumikoError is the hook's answer and reaches the caller unchanged; any other
// throw is an app-author bug and maps to presave_hook_failed (422) instead of
// an internal_error 500.
export async function runPreSave(
  preSave: PreSaveFn | undefined,
  changes: Record<string, unknown>,
  previous: Record<string, unknown>,
  isNew: boolean,
  entityName: string,
  action: "create" | "update",
  outputSchema: () => ZodType,
): Promise<{ readonly data: DbRow } | { readonly failure: ReturnType<typeof writeFailure> }> {
  if (!preSave) return { data: changes as DbRow };
  try {
    const hookResult = await preSave(changes, previous, isNew);
    // A hook that echoes `id`/`version` back (e.g. `{ ...changes, id: x }`)
    // must not leak them into the persisted row — aggregateId already comes
    // from generateId()/the loaded row, not from hook output.
    const { id: _hookId, version: _hookVersion, ...safe } = hookResult;
    // Hook output skips the handler's input validation yet goes straight into the projection.
    // Validated only, not replaced by the parse result: hooks may set fields in storage form.
    const parsed = outputSchema().safeParse(safe);
    if (!parsed.success) {
      return {
        failure: writeFailure(
          new UnprocessableError("presave_hook_invalid_output", {
            i18nKey: "errors.presaveHookInvalidOutput",
            details: {
              entityName,
              action,
              handler: `${entityName}:${action}`,
              issues: parsed.error.issues.map((issue) => ({
                path: issue.path.join("."),
                message: issue.message,
              })),
            },
          }),
        ),
      };
    }
    return { data: safe as DbRow };
  } catch (e) {
    if (isKumikoError(e)) return { failure: writeFailure(e) };
    return {
      failure: writeFailure(
        new UnprocessableError("presave_hook_failed", {
          i18nKey: "errors.presaveHookFailed",
          details: { entityName, action, message: e instanceof Error ? e.message : String(e) },
        }),
      ),
    };
  }
}

export function ownershipDeniedFailure(
  details: NonNullable<UnprocessableOpts["details"]>,
): WriteFailure {
  return writeFailure(
    new UnprocessableError("ownership_denied", { i18nKey: "errors.ownershipDenied", details }),
  );
}

export function optimisticLockFailure(
  entityId: EntityId,
  submittedVersion: number | undefined,
  currentVersion: number,
  skip: boolean | undefined,
): WriteFailure | undefined {
  if (skip) return undefined;
  if (submittedVersion === undefined) {
    return writeFailure(
      new FrameworkVersionConflict({ entityId, expectedVersion: 0, currentVersion }),
    );
  }
  if (currentVersion !== submittedVersion) {
    return writeFailure(
      new FrameworkVersionConflict({ entityId, expectedVersion: submittedVersion, currentVersion }),
    );
  }
  return undefined;
}
