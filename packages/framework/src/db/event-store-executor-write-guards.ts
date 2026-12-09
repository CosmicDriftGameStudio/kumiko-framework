import { isDeclaredEntityVerb } from "@cosmicdrift/kumiko-types/fields";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { fieldsAwaitingApproval } from "../engine/field-approval.ts";
import type { SessionUser } from "../engine/types/index.ts";
import {
  AccessDeniedError,
  FrameworkReasons,
  InternalError,
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "../errors/index.ts";
import { buildInvalidTransitionDetails } from "../errors/transition-details.ts";
import type { DbRow } from "./connection.ts";
import {
  type ExecutorContext,
  isForeignTenantOnGlobalEntity,
} from "./event-store-executor-context.ts";
import { isFrameworkSystemUser } from "./lock-guard.ts";

// Payload and tenant guards of the write verbs; they only need the entity, its name and its table.
export function createWriteGuards({
  table,
  entity,
  entityName,
}: Pick<ExecutorContext, "table" | "entity" | "entityName">) {
  function assertTenantAllowedOnGlobalEntity(
    verb: "create" | "update",
    payloadField: string,
    tenantId: unknown,
  ): void {
    if (isForeignTenantOnGlobalEntity(entity, tenantId)) {
      throw new AccessDeniedError({
        message: `${entityName}.${verb}: entity is tenancy: "global" — ${payloadField} must be SYSTEM_TENANT_ID or omitted.`,
      });
    }
  }

  // Writes into another tenant are legitimate for the framework system user (operator flow,
  // seedTenantMembership) and for trusted server code on a system-mode db (r.systemScope(),
  // ctx.systemWriteAs); for a normal tenant-mode caller a foreign tenantId would move a row out
  // of its stream's tenant when row level security is off.
  function assertTenantKeyStaysInStreamTenant(
    verb: "create" | "update",
    payloadField: string,
    submitted: unknown,
    allowedTenantIds: readonly unknown[],
    user: SessionUser,
    db: TenantDb,
  ): void {
    if (
      submitted === undefined ||
      allowedTenantIds.includes(submitted) ||
      db.mode === "system" ||
      isFrameworkSystemUser(user)
    ) {
      return;
    }
    throw new AccessDeniedError({
      message: `${entityName}.${verb}: ${payloadField} must be the tenant of the stream.`,
    });
  }

  // A key that is neither entity field nor table column would sit in the stored event, be dropped
  // by the live projection and applied on rebuild once a field of that name appears. Throwing keeps
  // a typo in a hook or job loud instead of a silent success without the field.
  function assertOnlyEntityColumns(
    verb: "create" | "update",
    values: Record<string, unknown>,
  ): Record<string, unknown> {
    const unknownKeys = Object.keys(values).filter(
      (key) => !(key in entity.fields || key in table),
    );
    if (unknownKeys.length > 0) {
      throw new InternalError({
        message: `${entityName}.${verb}: unknown keys [${unknownKeys.join(", ")}] are neither fields nor columns.`,
      });
    }
    return values;
  }

  function resolveVerbChanges(
    verbName: string | undefined,
    changes: Record<string, unknown>,
    previous: DbRow,
  ): { readonly verbChanges: Record<string, unknown> } | { readonly failure: WriteFailure } {
    if (verbName === undefined) return { verbChanges: changes };
    const verbDef = entity.verbs?.[verbName];
    if (verbDef === undefined || !isDeclaredEntityVerb(entity, verbName)) {
      throw new InternalError({
        message: `update: verb "${verbName}" is not declared in verbs of entity "${entityName}"`,
      });
    }
    const transition = verbDef.transition;
    if (transition === undefined) return { verbChanges: changes };
    const submitted = changes[transition.field];
    if (submitted !== undefined && submitted !== transition.to) {
      throw new InternalError({
        message: `update with verb "${verbName}" on "${entityName}": changes.${transition.field} is ${JSON.stringify(submitted)}, the verb sets "${transition.to}"`,
      });
    }
    const current = previous[transition.field];
    if (typeof current !== "string" || !transition.from.includes(current)) {
      return {
        failure: writeFailure(
          new UnprocessableError(FrameworkReasons.invalidTransition, {
            i18nKey: "errors.invalidTransition",
            details: buildInvalidTransitionDetails(String(current ?? ""), transition.to, []),
          }),
        ),
      };
    }
    return { verbChanges: { ...changes, [transition.field]: transition.to } };
  }

  function fieldApprovalFailure(
    user: SessionUser,
    data: DbRow,
    previous: DbRow | undefined,
  ): WriteFailure | undefined {
    // Framework system writes (seeds, retention, forget) are trusted code, not a second person's decision.
    if (isFrameworkSystemUser(user)) return undefined;
    const fields = fieldsAwaitingApproval(entity, user, data, previous);
    if (fields.length === 0) return undefined;
    return writeFailure(
      new AccessDeniedError({
        message: `${entityName}: ${fields.join(", ")} change only through an approved field-approval request`,
        i18nKey: "errors.access.fieldApprovalRequired",
        details: {
          reason: FrameworkReasons.fieldApprovalRequired,
          entity: entityName,
          fields,
        },
      }),
    );
  }
  function assertChangesKeepId(payload: { id: EntityId; changes: Record<string, unknown> }): void {
    if (payload.changes["id"] !== undefined && payload.changes["id"] !== payload.id) {
      throw new AccessDeniedError({
        message: `${entityName}.update: payload.changes.id must not change the id of the row.`,
      });
    }
  }

  return {
    assertTenantAllowedOnGlobalEntity,
    assertTenantKeyStaysInStreamTenant,
    assertOnlyEntityColumns,
    resolveVerbChanges,
    fieldApprovalFailure,
    assertChangesKeepId,
  };
}
