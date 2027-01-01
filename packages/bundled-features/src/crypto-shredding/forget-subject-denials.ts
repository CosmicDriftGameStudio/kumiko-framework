import {
  computeBlindIndex,
  configuredBlindIndexKey,
  type SubjectId,
  type subjectIdSchema,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  type DbRunner,
  recordEventsOwnedExclusivelyByTenant,
  recordRowExistsInTenant,
  recordRowOwningTenantId,
  subjectRowExistsInTenant,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type FeatureDefinition,
  findEntity,
  type HandlerContext,
  type SessionUser,
  type WriteEvent,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  InternalError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { appendDomainEventCore } from "@cosmicdrift/kumiko-framework/pipeline";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import type { CrossTenantReads } from "@cosmicdrift/kumiko-types/tenant-db-types";
import type * as z from "zod";
import { resolveRetentionPolicyForTenant, retentionKeepsRows } from "../data-retention/index.ts";
import {
  isSystemAdminActor,
  readUserToErase,
  resolveAdminReachOverUser,
  TARGET_USER_IN_OTHER_TENANTS,
  USER_DATA_RIGHTS_FEATURE,
} from "../user-data-rights/index.ts";
import {
  CRYPTO_SHREDDING_AGGREGATE_TYPE,
  CRYPTO_SHREDDING_FEATURE_NAME,
  RECORD_ENTITY_NOT_REGISTERED,
  SUBJECT_FORGET_DENIED_EVENT_NAME,
  TARGET_RECORD_NOT_ADMIN_TENANT,
  TARGET_RECORD_RETENTION_BLOCK_DELETE,
  TARGET_TENANT_NOT_ADMIN_TENANT,
} from "./constants.ts";
import type {
  forgetSubjectSchema,
  subjectForgetDeniedSchema,
} from "./handlers/forget-subject.write.ts";

type SubjectIdInput = z.infer<typeof subjectIdSchema>;

export function subjectOfInput(raw: SubjectIdInput): SubjectId {
  switch (raw.kind) {
    case "user":
      return { kind: "user", userId: raw.userId };
    case "tenant":
      return { kind: "tenant", tenantId: raw.tenantId };
    case "record":
      return { kind: "record", entity: raw.entity, id: raw.id };
    default: {
      const unreachable: never = raw;
      return unreachable;
    }
  }
}

// Tenant-scope guard: DataProtectionOfficer is a tenant-scoped role,
// but the handler otherwise erases ANY subject cross-tenant on a raw
// (un-scoped) client — a Tenant-A DPO who learns a Tenant-B subject id
// (export, support ticket, log line) could destroy it. SystemAdmin
// (platform-wide) always bypasses.
export async function resolveTenantScopeDenial(
  db: DbRunner,
  reads: CrossTenantReads,
  features: ReadonlyMap<string, FeatureDefinition>,
  user: SessionUser,
  raw: SubjectIdInput,
): Promise<WriteFailure | undefined> {
  if (isSystemAdminActor(user)) return undefined;

  if (raw.kind === "tenant") {
    if (raw.tenantId === user.tenantId) return undefined;
    return writeFailure(
      new AccessDeniedError({ details: { reason: TARGET_TENANT_NOT_ADMIN_TENANT } }),
    );
  }

  if (raw.kind === "record") {
    // Same fail-open rule as the user branch below — without the tenant
    // feature there is no tenant concept to enforce.
    if (!features.has("tenant")) return undefined;
    // The record subject names its own entity — resolve it against the registry
    // instead of trusting the payload straight into resolveTableName/SQL.
    const entity = findEntity(features, raw.entity);
    const rowInTenant =
      entity !== undefined &&
      (await recordRowExistsInTenant(db, features, raw.entity, raw.id, user.tenantId));
    if (rowInTenant) return undefined;
    // A deleted row or a custom aggregate without an entity has no projection
    // row to check; its event stream still proves which tenant owns it.
    if (await recordEventsOwnedExclusivelyByTenant(db, raw.entity, raw.id, user.tenantId)) {
      return undefined;
    }
    return writeFailure(
      new AccessDeniedError({
        details: {
          reason: entity ? TARGET_RECORD_NOT_ADMIN_TENANT : RECORD_ENTITY_NOT_REGISTERED,
        },
      }),
    );
  }

  // Without the tenant feature there's no membership table to check against —
  // no scoping concept exists to enforce (single/no-tenant apps only;
  // ponytail: fail-open here, not a gap in multi-tenant apps).
  if (!features.has("tenant")) return undefined;

  const reach = await resolveAdminReachOverUser(reads, user, raw.userId, features.has("user"));
  if (reach.kind === "within-reach") return undefined;

  // Only a subject without any membership may still be a self-owned PII subject
  // (share-token recipient, email subscriber, ...) whose own row carries a real
  // tenant_id. A real user beyond the admin's reach never falls back.
  if (!reach.hasNoMembership) return reach.denial;
  const ownedInTenant = await subjectRowExistsInTenant(db, features, raw.userId, user.tenantId);
  return ownedInTenant ? undefined : reach.denial;
}

// The account erasure reaches former tenants too, which the reach check above does not see: across
// tenants only a SystemAdmin erases. Refused as a whole, since a partial run would erase the key
// and with it the e-mail that finds the rest.
export async function resolveFormerTenantDenial(
  getRunner: () => DbRunner,
  features: ReadonlyMap<string, FeatureDefinition>,
  user: SessionUser,
  raw: SubjectIdInput,
): Promise<WriteFailure | undefined> {
  if (isSystemAdminActor(user) || raw.kind !== "user") return undefined;
  if (!["user", "tenant", USER_DATA_RIGHTS_FEATURE].every((name) => features.has(name))) {
    return undefined;
  }
  const { memberTenantIds } = await readUserToErase(getRunner(), raw.userId);
  if (memberTenantIds.every((tenantId) => tenantId === user.tenantId)) return undefined;
  return writeFailure(new AccessDeniedError({ details: { reason: TARGET_USER_IN_OTHER_TENANTS } }));
}

// blockDelete (legally mandated physical retention, e.g.
// ledger/invoice text) means this command must refuse, not silently
// anonymize or proceed. Refused when the host entity itself declares
// blockDelete OR the owning tenant's effective data-retention policy
// (preset/override layering) does, so a tenant preset cannot be bypassed here.
// The entity declaration is checked first and independent of the tenant
// feature/gate and of data-retention being mounted: a retention obligation
// holds in single-tenant apps too.
export async function resolveRetentionDenial(
  ctx: HandlerContext,
  raw: SubjectIdInput,
  // Lazy: unsafeRaw writes an audit entry per call, so only request it once a read is needed.
  getRunner: () => DbRunner,
): Promise<WriteFailure | undefined> {
  if (raw.kind !== "record") return undefined;
  const features = ctx.registry.features;
  const deny = () =>
    writeFailure(
      new AccessDeniedError({ details: { reason: TARGET_RECORD_RETENTION_BLOCK_DELETE } }),
    );
  const entity = findEntity(features, raw.entity);
  if (entity?.retention?.strategy === "blockDelete") return deny();
  if (!features.has("data-retention")) return undefined;

  // The row's own tenant, not the actor's: a SystemAdmin acts across tenants.
  const runner = getRunner();
  const owningTenantId = await recordRowOwningTenantId(runner, features, raw.entity, raw.id);
  if (owningTenantId === undefined) return undefined;
  const effective = await resolveRetentionPolicyForTenant({
    db: runner,
    registry: ctx.registry,
    tenantId: owningTenantId,
    entityName: raw.entity,
  });
  return retentionKeepsRows(effective) ? deny() : undefined;
}

// AccessDeniedError.code is the generic "access_denied" for every branch;
// the specific branch lives in details.reason.
function denialReasonOf(failure: WriteFailure): string {
  const details = failure.error.details;
  if (typeof details === "object" && details !== null && "reason" in details) {
    const { reason } = details;
    if (typeof reason === "string") return reason;
  }
  return failure.error.code;
}

// Denied cross-tenant probes must still leave an audit trail.
// Appended outside the handler tx: returning the denial rolls that tx back.
export async function refuseWithAudit(
  ctx: HandlerContext,
  event: WriteEvent<z.infer<typeof forgetSubjectSchema>>,
  denial: WriteFailure,
): Promise<WriteFailure> {
  const denialAuditRunner = ctx.db.outsideTransaction?.unsafeRawAllTenants();
  if (!denialAuditRunner) {
    return writeFailure(
      new InternalError({
        message:
          "[crypto-shredding] forget-subject denial audit event cannot be appended without " +
          "ctx.db.outsideTransaction — dispatch wiring is missing the outside-tx db source.",
      }),
    );
  }
  const raw = event.payload.subject;
  const blindIndexKey = configuredBlindIndexKey();
  const payload: z.infer<typeof subjectForgetDeniedSchema> = {
    // The denial lands in the REQUESTING actor's own tenant-scoped stream —
    // it must never materialise the foreign subject's identifiers there. A
    // plaintext subjectKey/aggregateId would survive as a permanent record
    // for the prober and would still be present when the owning tenant
    // later runs its own (legitimate) forget-subject for that subject. The
    // digest is keyed (a bare hash of a guessable id could be recomputed from
    // a candidate id) and lets an operator correlate repeated probes of the
    // same subject; without a blind-index key no digest is stored at all.
    ...(blindIndexKey !== undefined && {
      subjectKeyDigest: computeBlindIndex(blindIndexKey, subjectIdToKey(subjectOfInput(raw))),
    }),
    subjectKind: raw.kind,
    reason: event.payload.reason,
    forgottenBy: event.user.id,
    actorTenantId: event.user.tenantId,
    denial: denialReasonOf(denial),
  };
  await appendDomainEventCore(
    {
      registry: ctx.registry,
      db: denialAuditRunner,
      // MUST be event.user.tenantId, never SYSTEM_TENANT_ID — unsafeRaw
      // bypasses TenantDb's scoping, so this is the only guard against a cross-tenant denial event.
      tenantId: event.user.tenantId,
      userId: String(event.user.id),
      callSiteLabel: "forget-subject denial audit",
      callerFeature: CRYPTO_SHREDDING_FEATURE_NAME,
    },
    {
      // Fresh stream per denial: no version to read, nothing to conflict with.
      aggregateId: generateId(),
      aggregateType: CRYPTO_SHREDDING_AGGREGATE_TYPE,
      type: SUBJECT_FORGET_DENIED_EVENT_NAME,
      payload,
      expectedVersion: 0,
    },
  );
  return denial;
}
