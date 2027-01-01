import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";

import {
  configuredPiiSubjectKms,
  isSelfPiiField,
  type SubjectId,
  subjectIdSchema,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  type DbRunner,
  fetchOne,
  recordRowOwningTenantId,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineWriteHandler,
  type EntityDefinition,
  type FeatureDefinition,
  type HandlerContext,
  parseTenantId,
  type TenantId,
  type WriteEvent,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { runInSystemRowLevelSecurityScope } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  appendDomainEventCore,
  assertIrreversibleOperationAllowed,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { resolveRetentionPolicyForTenant, retentionKeepsRows } from "../../data-retention/index.ts";
import {
  eraseNoteBodiesReachingSubject,
  NOTES_HISTORY_FEATURE_NAME,
} from "../../notes-history/index.ts";
import { revokeAllPatTokensForUser } from "../../personal-access-tokens/index.ts";
import { eraseSubjectData, requireForTenant } from "../../shared/index.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
import {
  createUserErasureRun,
  createUserForgetProgress,
  eraseExportJobsOfUser,
  exportJobEntity,
  readUserToErase,
  resolveForgetRunArgs,
  runUserDeleteHooks,
  USER_DATA_RIGHTS_FEATURE,
  updateUserLifecycle,
} from "../../user-data-rights/index.ts";
import {
  CRYPTO_SHREDDING_AGGREGATE_TYPE,
  CRYPTO_SHREDDING_FEATURE_NAME,
  SUBJECT_FORGOTTEN_EVENT_NAME,
} from "../constants.ts";
import {
  refuseWithAudit,
  resolveFormerTenantDenial,
  resolveRetentionDenial,
  resolveTenantScopeDenial,
  subjectOfInput,
} from "../forget-subject-denials.ts";
import { resolveFileBytesDeleter } from "../resolve-file-bytes-deleter.ts";

export { subjectIdSchema };

export const forgetSubjectSchema = z.object({
  subject: subjectIdSchema,
  reason: z.string().min(10),
});

export const subjectForgottenSchema = z.object({
  subjectKey: z.string().min(1),
  reason: z.string().min(10),
  forgottenBy: z.string().min(1),
});

export const subjectForgetDeniedSchema = z.object({
  subjectKeyDigest: z.string().min(1).optional(),
  subjectKind: z.enum(["user", "tenant", "record"]),
  reason: z.string().min(10),
  forgottenBy: z.string().min(1),
  actorTenantId: z.string().min(1),
  denial: z.string().min(1),
});

// Email subscribers and other non-user entities use user-style subject keys without a read_users row: no row means no door to close.
// Runs in the forget's transaction, so a later failure rolls the door back with everything else and a retry redoes it.
async function closeUserLoginDoor(
  ctx: HandlerContext,
  userId: string,
  runner: DbRunner,
): Promise<{ readonly hasAccount: boolean }> {
  const userRow = await fetchOne(runner, userTable, { id: userId });
  // skip: no user row for this subject key (e.g. email subscribers); there is no door to close.
  if (!userRow) return { hasAccount: false };

  await updateUserLifecycle(
    runner,
    userId,
    { status: USER_STATUS.Deleted },
    // includeDeleted: a user whose stream is already deleted but whose status
    // still reads active would otherwise fail with not_found (500) and keep
    // sessions and PATs alive.
    { writePurpose: WritePurposes.erasure, includeDeleted: true },
  );
  if (ctx.registry.features.has("personal-access-tokens")) {
    await revokeAllPatTokensForUser(ctx.registry, runner, userId);
  }
  return { hasAccount: true };
}

export type ForgetSubjectIncomplete = {
  readonly tenantId: TenantId;
  readonly entityName: string;
  readonly reason: string;
};

// The rest of the account's Art.-17 erasure, and it has to happen here: the forget-cleanup run
// never picks up a Deleted account, and the hooks need the e-mail while the subject key lives.
// Runs for an already Deleted account too, which heals one an earlier forget left behind.
async function prepareAccountErasure(ctx: HandlerContext, userId: string, runner: DbRunner) {
  const args = await resolveForgetRunArgs(ctx, runner, "crypto-shredding:forget-subject");
  const run = createUserErasureRun({
    ...args,
    escapeHatchAuditSink: ctx.services._escapeHatchAuditSink,
    escapeHatchAuditLog: ctx.obs.log,
    actor: ctx.user.id,
  });
  const user = await readUserToErase(runner, userId);
  const progress = createUserForgetProgress();
  const skippedBundles: ForgetSubjectIncomplete[] = [];
  // A key erased by an earlier forget leaves no address, so rows that are found only through it
  // (e.g. invitations sent to the user) cannot be located any more.
  const unlocatable: ForgetSubjectIncomplete[] =
    user.userEmailBeforeDelete === null
      ? user.hookTenantIds.map((tenantId) => ({
          tenantId,
          entityName: "user",
          reason: "email_already_erased",
        }))
      : [];
  return {
    runDeleteHooks: () =>
      runInSystemRowLevelSecurityScope(
        "forget-subject erases a user's data across all tenants",
        () => runUserDeleteHooks(run, runner, userId, user, progress),
      ),
    eraseExportJobs: () =>
      runInSystemRowLevelSecurityScope(
        "forget-subject erases a user's data across all tenants",
        () =>
          eraseExportJobsOfUser({
            tx: runner,
            userId,
            now: getTemporal().Now.instant(),
            buildStorageProvider: run.buildStorageProvider,
            warnMissingStorage: (tenantId) =>
              skippedBundles.push({
                tenantId,
                entityName: exportJobEntity.name,
                reason: "missing_file_storage",
              }),
            onBundleTenant: () => {},
          }),
      ),
    incomplete: (): readonly ForgetSubjectIncomplete[] => [
      ...progress.incomplete.map(({ tenantId, entityName, reason }) => ({
        tenantId,
        entityName,
        reason,
      })),
      ...skippedBundles,
      ...unlocatable,
    ],
  };
}

// The tenant that owns a record subject's row; the file purge is scoped to it.
async function owningTenantOfRecordSubject(
  runner: DbRunner,
  features: ReadonlyMap<string, FeatureDefinition>,
  subject: SubjectId,
): Promise<TenantId | undefined> {
  if (subject.kind !== "record") return undefined;
  const owner = await recordRowOwningTenantId(runner, features, subject.entity, subject.id);
  return parseTenantId(owner) ?? undefined;
}

// The row id a forgetWithSubject entity keys its own subject on, if this subject is one of its rows.
function ownRowIdOfSubject(
  subject: SubjectId,
  entityName: string,
  entity: EntityDefinition,
): string | undefined {
  switch (subject.kind) {
    case "record":
      return subject.entity === entityName ? subject.id : undefined;
    case "user":
      return Object.values(entity.fields).some(isSelfPiiField) ? subject.userId : undefined;
    case "tenant":
      return undefined;
    default: {
      const unreachable: never = subject;
      return unreachable;
    }
  }
}

// Rows that exist only for their subject (subscriber, share recipient) go with it, through the
// executor so the forgotten event, child projections and stream close happen like any forget.
async function forgetSubjectRows(ctx: HandlerContext, subject: SubjectId): Promise<void> {
  const features = ctx.registry.features;
  for (const proj of ctx.registry.getAllProjections().values()) {
    if (proj.isImplicit !== true || typeof proj.source !== "string" || !proj.table) continue;
    const entityName = proj.source;
    const entity = ctx.registry.getEntity(entityName);
    if (entity?.forgetWithSubject !== true) continue;
    const rowId = ownRowIdOfSubject(subject, entityName, entity);
    if (rowId === undefined) continue;
    const rowTenantId = parseTenantId(
      await recordRowOwningTenantId(ctx.db.unsafeRawAllTenants(), features, entityName, rowId),
    );
    // skip: no live row (never existed, already forgotten, or hard-deleted by the calling handler)
    if (!rowTenantId) continue;
    if (features.has("data-retention")) {
      const effective = await resolveRetentionPolicyForTenant({
        db: ctx.db.unsafeRawAllTenants(),
        registry: ctx.registry,
        tenantId: rowTenantId,
        entityName,
      });
      // skip: the tenant's retention keeps the row; the key erase still shreds its PII
      if (retentionKeepsRows(effective)) continue;
    }
    const target = requireForTenant(ctx, rowTenantId);
    const result = await createEventStoreExecutor(proj.table, entity, { entityName }).forget(
      { id: rowId },
      createSystemUser(rowTenantId),
      target.db,
      target.streamTenantId ? { streamTenantId: target.streamTenantId } : undefined,
    );
    if (!result.isSuccess) {
      throw new InternalError({
        message: `[crypto-shredding] forget-subject could not forget its ${entityName} row (${result.error.code})`,
      });
    }
  }
}

// Manual crypto-shred for a DPO / platform operator. Forgets the subject's opted-in rows and derived data (for a user also, when opted in, the record keys of rows the user owns) and appends subject-forgotten in one transaction; the subject-key-eraser consumer erases the DEK after commit (reads then render "[[erased]]").
// Forget is final — the adapter keeps a tombstone. The automated Art.-17 path (user-data-rights forget-cleanup) erases keys inside its per-user sub-tx and shares the erasure core (eraseSubjectData).
export type ForgetSubjectOptions = {
  /** Opt-in, default off: forgetting a user also erases the record keys of rows the user owns. */
  readonly eraseOwnedRecordKeys?: boolean;
};

export function createForgetSubjectWrite(opts: ForgetSubjectOptions = {}) {
  return defineWriteHandler({
    name: "forget-subject",
    schema: forgetSubjectSchema,
    access: { roles: [ROLES.DataProtectionOfficer, ROLES.SystemAdmin] },
    description:
      "Irreversibly crypto-shreds one user, tenant or record subject: forgets the rows of entities that declare forgetWithSubject, and, when the app opts in with eraseOwnedRecordKeys, erases the record keys of rows the user owns, purges its search documents, files and blind indexes, closes the user's login and has its encryption key erased right after commit. For a user with an account in an app with user-data-rights it also runs the full Art. 17 erasure in the same transaction (every EXT_USER_DATA delete hook in all current and former tenants, plus the user's export bundles), also on an account that is already Deleted; only a SystemAdmin may do so for a user who is or was in another tenant than the caller's. `incomplete` in the response lists what could not be erased (email_already_erased: an earlier forget destroyed the key, so rows found only through the e-mail address cannot be located). For supervisory-authority requests and operator recovery without a grace period.",
    // Erasing the subject key is irreversible: there is no undo, so an agent must
    // not be able to reach it at all.
    agent: { expose: false, risk: "high" },
    escapeHatch: {
      grants: ["crossTenantReads", "unsafeRaw"],
      reason:
        "the subject user's memberships and roles are read across tenants via crossTenantReads; the denial audit appends name the caller's own tenant stream on the outside-transaction db; " +
        "the tenant-scope and retention checks and the row-owner lookups run against the subject's tenant, not necessarily the caller's; " +
        "the blind-index sweep, search purge and file purge address the subject across tenants; " +
        "the subject-forgotten events of owned record subjects land in each row's own tenant; " +
        "the account's delete hooks and export bundles are erased in every tenant the user is or was in, which across tenants only a SystemAdmin may do; " +
        "the user lifecycle update and PAT revoke run on the SYSTEM user stream.",
    },
    handler: async (event, ctx) => {
      assertIrreversibleOperationAllowed("forget-subject key erase");
      // Without a KMS the consumer could never erase the key.
      if (!configuredPiiSubjectKms()) {
        return writeFailure(
          new InternalError({
            message:
              "[crypto-shredding] forget-subject called but no KMS adapter is configured — " +
              "pass runProdApp({ kms }) / configurePiiSubjectKms(adapter) at boot.",
          }),
        );
      }

      const raw = event.payload.subject;

      const tenantScopeDenial = await resolveTenantScopeDenial(
        ctx.db.unsafeRawAllTenants(),
        ctx.crossTenantReads,
        ctx.registry.features,
        event.user,
        raw,
      );
      if (tenantScopeDenial) return refuseWithAudit(ctx, event, tenantScopeDenial);

      const formerTenantDenial = await resolveFormerTenantDenial(
        () => ctx.db.unsafeRawAllTenants(),
        ctx.registry.features,
        event.user,
        raw,
      );
      if (formerTenantDenial) return refuseWithAudit(ctx, event, formerTenantDenial);

      // Runs after the tenant gate but before any key is touched: a retention
      // check ahead of the tenant gate would leak a foreign entity's retention
      // posture to a cross-tenant prober.
      const retentionDenial = await resolveRetentionDenial(ctx, raw, () =>
        ctx.db.unsafeRawAllTenants(),
      );
      if (retentionDenial) return refuseWithAudit(ctx, event, retentionDenial);

      const subject = subjectOfInput(raw);
      const incomplete = await forgetInHandlerTransaction(ctx, event, {
        subject,
        eraseOwnedRecordKeys: opts.eraseOwnedRecordKeys === true,
      });
      return {
        isSuccess: true as const,
        data: { subjectKey: subjectIdToKey(subject), incomplete },
      };
    },
  });
}

// Everything here runs in the handler transaction: a failure rolls the whole forget back and
// a retry redoes it. The key is erased only after commit, by the subject-key-eraser consumer.
async function forgetInHandlerTransaction(
  ctx: HandlerContext,
  event: WriteEvent<z.infer<typeof forgetSubjectSchema>>,
  forget: { readonly subject: SubjectId; readonly eraseOwnedRecordKeys: boolean },
): Promise<readonly ForgetSubjectIncomplete[]> {
  const { subject, eraseOwnedRecordKeys } = forget;
  const requestId = requestContext.get()?.requestId ?? "crypto-shredding:forget-subject";
  const crossTenantRunner = ctx.db.unsafeRawAllTenants();
  // DEK erase makes passwordHash unreadable, but status and PATs are separate credentials: the PAT
  // resolver only checks revokedAt/expiresAt. Sessions re-check the user row on every request.
  let accountErasure: Awaited<ReturnType<typeof prepareAccountErasure>> | undefined;
  if (subject.kind === "user" && ctx.registry.features.has("user")) {
    const { hasAccount } = await closeUserLoginDoor(ctx, subject.userId, crossTenantRunner);
    if (hasAccount && ctx.registry.features.has(USER_DATA_RIGHTS_FEATURE)) {
      accountErasure = await prepareAccountErasure(ctx, subject.userId, crossTenantRunner);
    }
  }
  const recordTenantId = await owningTenantOfRecordSubject(
    crossTenantRunner,
    ctx.registry.features,
    subject,
  );
  const ownedRecordSubjects = await eraseSubjectData({
    registry: ctx.registry,
    db: crossTenantRunner,
    subject,
    searchAdapter: ctx.services.searchAdapter,
    eraseOwnedRecordKeys,
    ...(recordTenantId !== undefined && { recordTenantId }),
    resolveDeleteBytes: resolveFileBytesDeleter(ctx),
    missingStorage: { mode: "fail" },
    eraseRows: async () => {
      // Hooks first: they find their rows and the user's e-mail still intact.
      await accountErasure?.runDeleteHooks();
      await forgetSubjectRows(ctx, subject);
      // Note bodies are keyed per note, so the subject's own key never reaches them.
      if (ctx.registry.features.has(NOTES_HISTORY_FEATURE_NAME)) {
        await eraseNoteBodiesReachingSubject({
          db: crossTenantRunner,
          subject,
          erasedBy: event.user.id,
          requestId,
        });
      }
    },
  });
  await accountErasure?.eraseExportJobs();
  // Fresh stream: the subject's own id may be an entity stream this forget just closed.
  await ctx.events.unsafeAppend({
    aggregateId: generateId(),
    aggregateType: CRYPTO_SHREDDING_AGGREGATE_TYPE,
    type: SUBJECT_FORGOTTEN_EVENT_NAME,
    payload: {
      subjectKey: subjectIdToKey(subject),
      reason: event.payload.reason,
      forgottenBy: event.user.id,
    },
    expectedVersion: 0,
  });
  // No tenant or retention filter: pii/record-key-one-owner keeps these keys to the owner's data, which the user-key erase shreds in every tenant anyway.
  for (const owned of ownedRecordSubjects) {
    // In the row's own tenant: the actor's stream must not carry another tenant's row ids.
    await runInSystemRowLevelSecurityScope(
      "an owned record's subject-forgotten event lands in the row's own tenant",
      () =>
        appendDomainEventCore(
          {
            registry: ctx.registry,
            db: crossTenantRunner,
            tenantId: owned.tenantId,
            userId: String(event.user.id),
            callSiteLabel: "forget-subject owned record",
            callerFeature: CRYPTO_SHREDDING_FEATURE_NAME,
          },
          {
            aggregateId: generateId(),
            aggregateType: CRYPTO_SHREDDING_AGGREGATE_TYPE,
            type: SUBJECT_FORGOTTEN_EVENT_NAME,
            payload: {
              subjectKey: subjectIdToKey(owned.subject),
              reason: event.payload.reason,
              forgottenBy: event.user.id,
            },
            expectedVersion: 0,
          },
        ),
    );
  }
  return accountErasure?.incomplete() ?? [];
}

export const forgetSubjectWrite = createForgetSubjectWrite();
