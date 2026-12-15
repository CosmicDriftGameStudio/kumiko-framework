/// <reference types="temporal-polyfill/global" preserve="true" />
import {
  configuredPiiSubjectKms,
  isRecordKeyedField,
  isSelfPiiField,
  type SubjectId,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  createTenantDataDestroyDb,
  type DbRunner,
  purgeTenantRefRows,
  selectMany,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type EntityDefinition,
  type EscapeHatchAuditSink,
  EXT_EXTERNAL_RESOURCE,
  EXT_INFRA_RESOURCE,
  EXT_SEARCH_ADAPTER,
  EXT_STORAGE_PROVIDER,
  EXT_TENANT_DATA,
  extensionUsageEscapeHatchReason,
  isTenantDataExtensionHooks,
  isTenantResourceExtensionHooks,
  type Registry,
  type TenantDataDestroyPhase,
  type TenantDataHookCtx,
  type TenantDestroyHookResult,
  type TenantId,
  type TenantResourceExtensionName,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import type { FileProviderResolver } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger, type Logger } from "@cosmicdrift/kumiko-framework/logging";
import {
  createEscapeHatchReporter,
  UNATTRIBUTED_ACTOR,
} from "@cosmicdrift/kumiko-framework/pipeline";
import {
  purgeSearchDocumentsForSubject,
  type SearchAdapter,
} from "@cosmicdrift/kumiko-framework/search";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  type DestructionHold,
  holdBlockDeleteRowsForDestruction,
} from "../data-retention/index.ts";
import { entitiesOf } from "../shared/index.ts";
import {
  type TenantLifecycleStatus,
  tenantEntity,
  tenantMembershipEntity,
  tenantMembershipsTable,
  tenantTable,
} from "../tenant/index.ts";
import type { TenantDestructionStageName } from "./constants.ts";
import { invalidateTenantLifecycleGate } from "./lifecycle-gate.ts";

export type DestructionStageCtx = {
  readonly db: DbRunner;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly log?: (message: string) => void;
  // Only threaded through for the "files" stage (EXT_STORAGE_PROVIDER
  // "destroyTenant" hooks) — undefined when no file-provider is wired,
  // which those hooks must treat as "nothing to clean up", not an error.
  readonly fileProviderResolver?: FileProviderResolver;
  // The tenant record's derived search docs (its name) sit in the SYSTEM bucket; the subject-keys stage purges them.
  readonly searchAdapter?: SearchAdapter;
  // Sourced from the owning job's ctx (_escapeHatchAuditSink,
  // systemUser.id); runTenantDataHooks uses them to attribute+audit any
  // EXT_TENANT_DATA usage's declared escapeHatch.
  readonly escapeHatchAuditSink?: EscapeHatchAuditSink;
  readonly escapeHatchAuditLog?: Logger;
  readonly actor?: string;
  // Epoch ms the stage must hand back by returning { done: false }.
  readonly deadlineAt: number;
  // Sweep clock, so retention cut-offs follow the injected clock instead of wall time.
  readonly now: Temporal.Instant;
};

export type StageRunOutcome = {
  readonly done: boolean;
  readonly processed: number;
  readonly pending?: boolean;
};

const STAGE_DONE: StageRunOutcome = { done: true, processed: 0 };

export type DestructionStage = {
  readonly name: TenantDestructionStageName;
  readonly maxAttempts: number;
  readonly run: (ctx: DestructionStageCtx) => Promise<StageRunOutcome>;
};

const tenantCrud = createEventStoreExecutor(tenantTable, tenantEntity, { entityName: "tenant" });
const tenantMembershipCrud = createEventStoreExecutor(
  tenantMembershipsTable,
  tenantMembershipEntity,
  {
    entityName: "tenant-membership",
  },
);

// Every hook runs each tick (they are idempotent) but all share one ctx.deadlineAt: an
// earlier hook that keeps reporting done:false can use up the budget, so later chunking
// hooks time out with nothing processed until it finishes.
function newOutcomeAccumulator(): {
  // biome-ignore lint/suspicious/noConfusingVoidType: takes the awaited result of a destroy hook, whose public type allows void
  add: (result: TenantDestroyHookResult | void) => void;
  outcome: () => StageRunOutcome;
} {
  let allDone = true;
  let pending = false;
  let stuck = false;
  let processed = 0;
  return {
    add: (result) => {
      if (result?.done === false) allDone = false;
      if (result?.done === false && result.pending === true) pending = true;
      if (result?.done === false && result.processed === 0 && result.pending !== true) stuck = true;
      processed += result?.processed ?? 0;
    },
    // A genuinely stuck hook must not hide behind another hook's legitimate pending.
    outcome: () => ({ done: allDone, processed, pending: pending && !stuck }),
  };
}

async function runExtensionDestroyHooks(
  registry: Registry,
  extensionName: TenantResourceExtensionName,
  ctx: DestructionStageCtx,
): Promise<StageRunOutcome> {
  const usages = registry.getExtensionUsages(extensionName);
  const total = newOutcomeAccumulator();
  for (const usage of usages) {
    if (!isTenantResourceExtensionHooks(usage.options)) {
      throw new Error(
        `${extensionName} registration for "${usage.entityName}" has no destroy function`,
      );
    }
    total.add(await usage.options.destroyTenant(ctx.tenantId, ctx));
  }
  return total.outcome();
}

const NOTHING_HELD: DestructionHold = { entityNames: new Set(), fileRefIds: new Set() };

async function runTenantDataHooks(
  ctx: DestructionStageCtx,
  phase: TenantDataDestroyPhase,
): Promise<StageRunOutcome> {
  const usages = ctx.registry.getExtensionUsages(EXT_TENANT_DATA);
  const total = newOutcomeAccumulator();
  // Rows inside a blockDelete keepFor must outlive the account; their hook is skipped, the rows are
  // anonymized and the fileRefs they point at are handed to the other hooks. Recomputed every tick.
  const hold =
    phase === "app-data" && ctx.registry.features.has("data-retention")
      ? await holdBlockDeleteRowsForDestruction({
          db: ctx.db,
          registry: ctx.registry,
          tenantId: ctx.tenantId,
          now: ctx.now,
        })
      : NOTHING_HELD;
  for (const usage of usages) {
    if (!isTenantDataExtensionHooks(usage.options)) {
      throw new Error(
        `${EXT_TENANT_DATA} registration for "${usage.entityName}" has no destroy function`,
      );
    }
    if ((usage.options["phase"] ?? "app-data") !== phase) continue;
    if (hold.entityNames.has(usage.entityName)) continue;
    const destroy = usage.options.destroy;
    const reason = extensionUsageEscapeHatchReason(usage);
    const report = createEscapeHatchReporter({
      handler: `${EXT_TENANT_DATA}:${usage.entityName}`,
      tenantId: ctx.tenantId,
      actor: ctx.actor ?? UNATTRIBUTED_ACTOR,
      sink: ctx.escapeHatchAuditSink,
      log: ctx.escapeHatchAuditLog ?? createFallbackLogger("tenant-lifecycle"),
    });
    const hookCtx: TenantDataHookCtx = {
      db: createTenantDataDestroyDb({
        db: ctx.db,
        tenantId: ctx.tenantId,
        grants: {
          unsafeRaw: reason !== undefined ? { reason, grants: ["unsafeRaw"] } : undefined,
          report,
        },
      }),
      registry: ctx.registry,
      tenantId: ctx.tenantId,
      deadlineAt: ctx.deadlineAt,
      fileProviderResolver: ctx.fileProviderResolver,
      heldFileRefIds: hold.fileRefIds,
      log: ctx.log,
    };
    total.add(await destroy(hookCtx));
  }
  if (phase === "app-data") await purgeProjectionRowsReferencingTenant(ctx);
  return total.outcome();
}

// Idempotent, so a retried stage deletes nothing the second time.
async function purgeProjectionRowsReferencingTenant(ctx: DestructionStageCtx): Promise<void> {
  const deleted = await purgeTenantRefRows({
    db: ctx.db,
    registry: ctx.registry,
    tenantId: ctx.tenantId,
    report: createEscapeHatchReporter({
      handler: "tenant-lifecycle:tenant-ref",
      tenantId: ctx.tenantId,
      actor: ctx.actor ?? UNATTRIBUTED_ACTOR,
      sink: ctx.escapeHatchAuditSink,
      log: ctx.escapeHatchAuditLog ?? createFallbackLogger("tenant-lifecycle"),
    }),
  });
  if (deleted > 0) ctx.log?.(`[tenant-lifecycle] removed ${deleted} projection rows via tenantRef`);
}

const IRREVERSIBLY_DESTROYED_STATUSES: ReadonlySet<string> = new Set<TenantLifecycleStatus>([
  "destroying",
  "destroyed",
]);

// A user key outlives the tenant while the user still belongs to another live tenant:
// erasing it would tombstone the key and break every later PII write for that user.
async function userIdsWithoutOtherLiveTenant(
  ctx: DestructionStageCtx,
  userIds: readonly string[],
): Promise<readonly string[]> {
  // skip: no members, nothing to look up.
  if (userIds.length === 0) return [];
  const otherMemberships = (
    await selectMany<{ userId: string; tenantId: string }>(ctx.db, tenantMembershipsTable, {
      userId: { in: [...userIds] },
    })
  ).filter((membership) => membership.tenantId !== ctx.tenantId);
  // skip: every member belongs to this tenant only.
  if (otherMemberships.length === 0) return userIds;
  const otherTenants = await selectMany<{ id: string; status: string }>(ctx.db, tenantTable, {
    id: { in: [...new Set(otherMemberships.map((membership) => membership.tenantId))] },
  });
  // A tenant already destroying is past the point of return: two overlapping destructions with a
  // shared member must not each count the other as live, or the user key would never be erased.
  const liveTenantIds = new Set(
    otherTenants
      .filter((tenant) => !IRREVERSIBLY_DESTROYED_STATUSES.has(tenant.status))
      .map((tenant) => tenant.id),
  );
  const retainedUserIds = new Set(
    otherMemberships
      .filter((membership) => liveTenantIds.has(membership.tenantId))
      .map((membership) => membership.userId),
  );
  return userIds.filter((userId) => !retainedUserIds.has(userId));
}

const AGGREGATE_ID_CHUNK_SIZE = 1000;

type EntityKeyShape = { readonly selfUserKeyed: boolean; readonly recordKeyed: boolean };

function entityKeyShape(entity: EntityDefinition): EntityKeyShape {
  const fields = Object.values(entity.fields);
  return {
    selfUserKeyed: fields.some((field) => isSelfPiiField(field)),
    recordKeyed: fields.some((field) => isRecordKeyedField(field)),
  };
}

// Self-PII fields of a tenant's entities sit under user:<rowId>, record-owned and whenAbsent "self"
// fields under record:<entity>:<rowId>. None of them is reachable through the tenant key or a member,
// yet their ciphertext stays in kumiko_events, so the keys have to go with the tenant.
async function selfAndRecordSubjectsOfTenant(
  ctx: DestructionStageCtx,
): Promise<{ users: readonly string[]; records: readonly SubjectId[] }> {
  const userIds = new Set<string>();
  const records: SubjectId[] = [];
  for (const feature of ctx.registry.features.values()) {
    for (const [entityName, entity] of entitiesOf(feature)) {
      const shape = entityKeyShape(entity);
      if (!shape.selfUserKeyed && !shape.recordKeyed) continue;
      const created = await selectMany<{ aggregateId: string }>(
        ctx.db,
        eventsTable,
        { tenantId: ctx.tenantId, aggregateType: entityName, version: 1 },
        { fields: ["aggregateId"] },
      );
      for (const { aggregateId } of created) {
        if (shape.selfUserKeyed) userIds.add(aggregateId);
        if (shape.recordKeyed) {
          records.push({ kind: "record", entity: entityName, id: aggregateId });
        }
      }
    }
  }
  return { users: [...userIds], records };
}

async function userIdsWithoutOtherLiveTenantChunked(
  ctx: DestructionStageCtx,
  userIds: readonly string[],
): Promise<readonly string[]> {
  const erasable: string[] = [];
  for (let start = 0; start < userIds.length; start += AGGREGATE_ID_CHUNK_SIZE) {
    erasable.push(
      ...(await userIdsWithoutOtherLiveTenant(
        ctx,
        userIds.slice(start, start + AGGREGATE_ID_CHUNK_SIZE),
      )),
    );
  }
  return erasable;
}

async function eraseSubjectKeys(ctx: DestructionStageCtx): Promise<StageRunOutcome> {
  const kms = configuredPiiSubjectKms();
  if (!kms) {
    ctx.log?.("[tenant-lifecycle] subject-keys stage skipped: no KMS adapter configured");
    // skip: KMS optional — apps without crypto-shredding still run other destroy stages
    return STAGE_DONE;
  }
  const memberships = await selectMany<{ userId: string }>(ctx.db, tenantMembershipsTable, {
    tenantId: ctx.tenantId,
  });
  const tenantRecordSubject: SubjectId = { kind: "record", entity: "tenant", id: ctx.tenantId };
  const owned = await selfAndRecordSubjectsOfTenant(ctx);
  const userIds = new Set(
    await userIdsWithoutOtherLiveTenantChunked(ctx, [
      ...new Set([...memberships.map((m) => m.userId), ...owned.users]),
    ]),
  );
  const subjects: SubjectId[] = [
    { kind: "tenant", tenantId: ctx.tenantId },
    tenantRecordSubject,
    ...[...userIds].map((userId) => ({ kind: "user" as const, userId })),
    ...owned.records,
  ];
  for (const subject of subjects) {
    await kms.eraseKey(subject, {
      requestId: `tenant-lifecycle:destroy:${ctx.tenantId}`,
      eraseReason: "tenant-destroy stage subject-keys",
    });
  }
  if (ctx.searchAdapter) {
    await purgeSearchDocumentsForSubject(
      ctx.db,
      ctx.registry.features,
      ctx.searchAdapter,
      subjectIdToKey(tenantRecordSubject),
      tenantRecordSubject,
    );
  }
  return STAGE_DONE;
}

async function purgeTenantCache(ctx: DestructionStageCtx): Promise<StageRunOutcome> {
  // ponytail: Redis SCAN+DEL is wired when ctx carries a redis client; until
  // then this stage is a documented no-op (no cache layer in test stack).
  ctx.log?.("[tenant-lifecycle] cache stage: no redis client in ctx — skipped");
  return STAGE_DONE;
}

async function tombstoneTenantRow(ctx: DestructionStageCtx): Promise<StageRunOutcome> {
  const lateHooks = await runTenantDataHooks(ctx, "tenant-row");
  if (!lateHooks.done) return lateHooks;
  const now = getTemporal().Now.instant();
  const user = createSystemUser(ctx.tenantId);
  const db = createTenantDb({
    db: ctx.db,
    tenantId: ctx.tenantId,
    mode: "system",
    reason: "destruction stage tombstones the row of the tenant being destroyed",
  });
  // Per-row forget() through the executor, not a bulk deleteMany: memberships
  // are an ES-managed projection (add/remove/update-roles all go through
  // tenantMembershipCrud), so a store table write here is eventless — a future
  // projection rebuild would replay the historical add-member events and
  // resurrect rows this stage removed. forget() (Art.17 hard-purge) keeps the
  // erasure rebuild-safe and gives each membership its own audit event.
  const memberships = await selectMany<{ id: string }>(ctx.db, tenantMembershipsTable, {
    tenantId: ctx.tenantId,
  });
  for (const membership of memberships) {
    const result = await tenantMembershipCrud.forget({ id: membership.id }, user, db);
    // executor writes return {isSuccess:false} on failure, they don't throw —
    // a silently-discarded result here would report this stage "succeeded"
    // while membership PII survives. Throw so the pipeline's retry/abandon
    // handling (runNextDestructionStage) sees it instead.
    if (!result.isSuccess) {
      throw new Error(
        `tenant-lifecycle: failed to forget membership ${membership.id} for tenant ${ctx.tenantId}: ${result.error.message}`,
      );
    }
  }
  const tombstone = await tenantCrud.update(
    {
      id: ctx.tenantId,
      changes: {
        status: "destroyed",
        destroyedAt: now,
        isEnabled: false,
      },
    },
    user,
    db,
    { skipOptimisticLock: true, writePurpose: WritePurposes.erasure },
  );
  if (!tombstone.isSuccess) {
    throw new Error(
      `tenant-lifecycle: failed to mark tenant ${ctx.tenantId} destroyed: ${tombstone.error.message}`,
    );
  }
  invalidateTenantLifecycleGate(ctx.tenantId);
  return STAGE_DONE;
}

export const DESTRUCTION_STAGES: readonly DestructionStage[] = [
  {
    name: "external-resources",
    maxAttempts: 3,
    run: (ctx) => runExtensionDestroyHooks(ctx.registry, EXT_EXTERNAL_RESOURCE, ctx),
  },
  {
    name: "search-indices",
    maxAttempts: 3,
    run: (ctx) => runExtensionDestroyHooks(ctx.registry, EXT_SEARCH_ADAPTER, ctx),
  },
  {
    name: "cache",
    maxAttempts: 1,
    run: purgeTenantCache,
  },
  {
    name: "app-data",
    maxAttempts: 3,
    run: (ctx) => runTenantDataHooks(ctx, "app-data"),
  },
  {
    name: "subject-keys",
    maxAttempts: 3,
    run: eraseSubjectKeys,
  },
  {
    name: "files",
    maxAttempts: 3,
    run: (ctx) => runExtensionDestroyHooks(ctx.registry, EXT_STORAGE_PROVIDER, ctx),
  },
  {
    name: "infra-resources",
    maxAttempts: 3,
    run: (ctx) => runExtensionDestroyHooks(ctx.registry, EXT_INFRA_RESOURCE, ctx),
  },
  {
    name: "tenant-row",
    maxAttempts: 1,
    run: tombstoneTenantRow,
  },
];

export function pickNextStage(
  completedStages: ReadonlySet<string>,
  abandonedStages: ReadonlySet<string>,
): DestructionStage | null {
  if (abandonedStages.size > 0) return null;
  for (const stage of DESTRUCTION_STAGES) {
    if (completedStages.has(stage.name)) continue;
    return stage;
  }
  return null;
}

export function isDestructionPipelineComplete(completedStages: ReadonlySet<string>): boolean {
  return DESTRUCTION_STAGES.every((stage) => completedStages.has(stage.name));
}
