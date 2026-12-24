// Auto-generated soft-delete maintenance. Hard-deletes entity rows that have
// been soft-deleted longer than the per-tenant grace period. Injected into the
// registry (the job + its config key) whenever ANY entity opts into softDelete
// — see createRegistry. Runtime twin to the auto restore-handler: softDelete:
// true buys an entity restore + trash (ctx.includeDeleted) + this cleanup, with
// no feature to wire.
//
// Each expired row is purged through the executor's forget verb: the `<entity>.forgotten`
// event replays on a projection rebuild, so the purged row stays gone. The earlier events stay
// in the log; irreversible event-log purging is data-retention's job (pruneEvents), a separate,
// consumer-lag-guarded path.
//
// A row under a blockDelete retention goes only once its keepFor has run out as well,
// and so does a file deleted on its own while its record is held.

import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { createEventStoreExecutor, type EventStoreExecutor } from "../db/event-store-executor.ts";
import { type AnyDb, asEntityTableMeta, selectMany, type WhereObject } from "../db/query.ts";
import { hasFieldProperty } from "../db/table-introspection.ts";
import { tenantDbRunner } from "../db/tenant-db-runner.ts";
import { deleteFileRefBytes } from "../derivatives/delete-stored-file.ts";
import { InternalError, reraiseAsKumikoError } from "../errors/index.ts";
import { getFileRefExecutor } from "../files/create-file-ref.ts";
import { fileHeldByRetention, releasedByRetention } from "../files/file-held-by-retention.ts";
import { purgeExpiredFileRefsWithBytes } from "../files/purge-expired-file-ref-bytes.ts";
import {
  collectSingleFileHolders,
  type FileRefPurgeOutcome,
  planFileFields,
  purgeRowFileRefs,
} from "../files/purge-row-file-refs.ts";
import { rebindFileRef } from "../files/rebind-file-ref.ts";
import { FILE_REF_ENTITY_NAME } from "../files/types.ts";
import { EXT_RETENTION_HOLD } from "./extension-names.ts";
import { type BlockDeleteWindow, isRetentionHoldPlugin } from "./retention-hold.ts";
import { createSystemUser, SYSTEM_USER_ID } from "./system-user.ts";
import type { ConfigKeyDefinition, JobDefinition, JobHandlerFn } from "./types/config.ts";
import { SYSTEM_TENANT_ID, type TenantId } from "./types/identifiers.ts";
import type { Registry, SessionUser } from "./types/index.ts";

// qualifyEntityName convention (feature:type:kebab-name) with a reserved
// "soft-delete" owner — no real feature owns these; the framework synthesizes
// them. The job-runner keys cron scheduling off the name, the config-resolver
// off the key.
export const SOFT_DELETE_CLEANUP_JOB = "soft-delete:job:cleanup";
export const SOFT_DELETE_CLEANUP_SYSTEM_JOB = "soft-delete:job:cleanup-system";
export const SOFT_DELETE_GRACE_DAYS_KEY = "soft-delete:config:grace-days";
export const DEFAULT_GRACE_DAYS = 30;

export const softDeleteGraceDaysConfig: ConfigKeyDefinition = {
  type: "number",
  default: DEFAULT_GRACE_DAYS,
  scope: "tenant",
  access: { read: ["TenantAdmin", "SystemAdmin"], write: ["SystemAdmin"] },
  // min: 1, not 0 (565/2) — graceDays: 0 doesn't mean "no cleanup", it means
  // "hard-delete every currently soft-deleted row on the next cron run".
  // Clamping (not rejecting) keeps the resolve-config-or-param clamp path's
  // existing silent-below-bound / audited-crossing behavior.
  bounds: { min: 1 },
};

// ctx.config skips the key's read roles, so a plain user's trash query can show the period.
export async function readSoftDeleteGraceDays(
  config: ((qualifiedKey: string) => Promise<unknown>) | undefined,
): Promise<number> {
  const value = await config?.(SOFT_DELETE_GRACE_DAYS_KEY);
  return typeof value === "number" && value >= 1 ? value : DEFAULT_GRACE_DAYS;
}

/** How long a soft-deleted row is kept, counted from its deletedAt. */
export function softDeleteGracePeriod(graceDays: number): { readonly hours: number } {
  return { hours: graceDays * 24 };
}

function hasTenantIdColumn(table: unknown): boolean {
  return hasFieldProperty(table, "tenantId");
}

// The entity declaration decides, not the column: a `tenancy: "global"` table
// (e.g. user) still carries a tenantId column (SYSTEM_TENANT_ID), yet no
// tenant-mode delete can ever match its rows.
export function isSystemScopedSoftDeleteTable(
  table: unknown,
  entity: Pick<EntityDefinition, "tenancy">,
): boolean {
  return entity.tenancy === "global" || !hasTenantIdColumn(table);
}

function isGlobalTenancyTable(table: unknown): boolean {
  return asEntityTableMeta(table)?.tenancy === "global";
}

/** Whether the records of an entity must be kept: they then have no single expiry date. */
export async function isUnderRetention(args: {
  readonly db: NonNullable<JobContext["db"]>;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly now: Temporal.Instant;
  readonly entityName: string;
  readonly entity: Pick<EntityDefinition, "tenancy" | "retention">;
  readonly table: unknown;
}): Promise<boolean> {
  const holds = isSystemScopedSoftDeleteTable(args.table, args.entity)
    ? undefined
    : await loadRetentionHolds(args);
  return holds?.has(args.entityName) ?? args.entity.retention?.strategy === "blockDelete";
}

async function resolveGraceDays(
  ctx: Pick<JobContext, "services">,
  tenantId: string,
  db: NonNullable<JobContext["db"]>,
): Promise<number> {
  const resolved = await ctx.services.configResolver?.get(
    SOFT_DELETE_GRACE_DAYS_KEY,
    softDeleteGraceDaysConfig,
    tenantId,
    SYSTEM_USER_ID,
    db,
  );
  return typeof resolved === "number" && resolved >= 1 ? resolved : DEFAULT_GRACE_DAYS;
}

export const softDeleteCleanupJob: JobHandlerFn = async (_payload, ctx) => {
  const { db, registry } = ctx;
  if (!db || !registry) {
    throw new Error("soft-delete cleanup: ctx.db + ctx.registry required (JobContext incomplete)");
  }
  // perTenant fan-out → one run per active tenant plus the system tenant, systemUser scoped to it.
  // The job's db is a tenant-filtered TenantDb, but every delete is still
  // explicitly tenant-filtered below as defense-in-depth — otherwise a
  // tenant with a short grace would purge another tenant's still-within-grace
  // rows.
  const tenantId = ctx.systemUser.tenantId;

  const graceDays = await resolveGraceDays(ctx, tenantId, db);
  const now = ctx.tz.now();
  const cutoff = now.subtract(softDeleteGracePeriod(graceDays));
  const holds = await loadRetentionHolds({ db, registry, tenantId, now });

  // System-global entities (tenancy "global" or no tenantId column, e.g. `user`) are NOT swept
  // here: this handler runs once PER TENANT, so a tenant-scoped grace value
  // would purge every OTHER tenant's still-within-grace rows too (effective
  // grace = min() across all tenants). softDeleteCleanupSystemJob handles
  // these separately, once, with a fixed grace period.
  for (const { source, table, entity } of softDeleteTables(registry, "tenant")) {
    const where: WhereObject = { isDeleted: true, deletedAt: { lt: cutoff }, tenantId };
    const executor = createEventStoreExecutor(table, entity, { entityName: source });
    const writer = { db, executor, user: ctx.systemUser ?? createSystemUser(tenantId) };
    await purgeExpiredRows(
      { writer, source, table, entity, holds, ctx },
      { where, cutoff, readDb: db, purgeHeldFiles: true },
    );
  }
};

function softDeleteTables(registry: Registry, scope: "tenant" | "system") {
  return [...registry.getAllProjections().values()].flatMap((proj) => {
    const { source, table } = proj;
    if (proj.isImplicit !== true || typeof source !== "string" || !table) return [];
    const entity = registry.getEntity(source);
    if (!entity?.softDelete) return [];
    const isSystem = isSystemScopedSoftDeleteTable(table, entity);
    return isSystem === (scope === "system") ? [{ source, table, entity }] : [];
  });
}

type JobContext = Parameters<JobHandlerFn>[1];
type PurgeTable = Parameters<typeof selectMany>[1];
type PurgeWriter = {
  readonly db: NonNullable<JobContext["db"]>;
  readonly executor: EventStoreExecutor;
  readonly user: SessionUser;
};

const PURGE_PAGE_SIZE = 500;

async function forgetRow(writer: PurgeWriter, id: string): Promise<void> {
  // ponytail: one append per expired row, batch when purge volume needs it
  const result = await writer.executor.forget({ id }, writer.user, writer.db);
  if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
}

type PurgeTarget = {
  readonly writer: PurgeWriter;
  readonly source: string;
  readonly table: PurgeTable;
  readonly entity: EntityDefinition;
  readonly holds: RetentionHolds | undefined;
  readonly ctx: Pick<JobContext, "obs" | "services" | "registry">;
};

type ExpiredRows = {
  readonly where: WhereObject;
  readonly cutoff: Temporal.Instant;
  readonly readDb: AnyDb;
  readonly purgeHeldFiles: boolean;
};

type RetentionHolds = ReadonlyMap<string, BlockDeleteWindow>;

/** Undefined when no feature resolves retention policies in this app. */
export async function loadRetentionHolds(args: {
  readonly db: NonNullable<JobContext["db"]>;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly now: Temporal.Instant;
}): Promise<RetentionHolds | undefined> {
  const [usage, ...others] = args.registry.getExtensionUsages(EXT_RETENTION_HOLD);
  if (!usage) return undefined;
  if (others.length > 0 || !isRetentionHoldPlugin(usage.options)) {
    throw new InternalError({
      message:
        `soft-delete cleanup: "${EXT_RETENTION_HOLD}" needs exactly one provider ` +
        "with a blockDeleteWindowsOfTenant function.",
    });
  }
  return await usage.options.blockDeleteWindowsOfTenant({ ...args, db: tenantDbRunner(args.db) });
}

/** Empty when the retention of the entity cannot be dated, so none of its rows may go. */
function outsideRetentionHold(
  { source, entity, holds }: PurgeTarget,
  expired: ExpiredRows,
): readonly ExpiredRows[] {
  if (holds === undefined) {
    return entity.retention?.strategy === "blockDelete" ? [] : [expired];
  }
  const hold = holds.get(source);
  if (hold === undefined) return [expired];
  const { referenceField } = hold;
  if (referenceField === null) return [];
  const holdIsLonger = hold.cutoff.epochMilliseconds < expired.cutoff.epochMilliseconds;
  const cutoff = holdIsLonger ? hold.cutoff : expired.cutoff;
  return releasedByRetention(referenceField, hold.cutoff, cutoff).map((released) => ({
    ...expired,
    cutoff: "deletedAt" in released ? cutoff : expired.cutoff,
    where: { ...expired.where, ...released },
  }));
}

async function purgeExpiredRows(target: PurgeTarget, candidates: ExpiredRows): Promise<void> {
  const { source, ctx } = target;
  const expiredSets = outsideRetentionHold(target, candidates);
  if (expiredSets.length === 0) {
    ctx.obs.log.warn(
      `[soft-delete-cleanup] ${source} kept: the end of its retention is unknown (data-retention ` +
        "not mounted, the reference column is missing, or the tenant's override is incomplete or unreadable)",
    );
    // skip: without a known end of the retention every row stays
    return;
  }
  for (const expired of expiredSets) await purgeExpiredSet(target, expired);
}

async function purgeExpiredSet(target: PurgeTarget, expired: ExpiredRows): Promise<void> {
  const { writer, source, table, ctx, holds } = target;
  if (source === FILE_REF_ENTITY_NAME) {
    const { registry } = ctx;
    if (!registry)
      throw new InternalError({ message: "soft-delete cleanup: ctx.registry missing" });
    const holdArgs = {
      db: tenantDbRunner(writer.db),
      registry,
      tenantId: writer.user.tenantId,
      holds,
    };
    // The row is the only record of the storageKey, so its bytes go first.
    return await purgeExpiredFileRefsWithBytes({
      db: writer.db,
      table,
      where: expired.where,
      expiredBefore: expired.cutoff,
      files: ctx.services.files,
      log: ctx.obs.log,
      forgetRow: (id) => forgetRow(writer, id),
      isHeld: (row) => fileHeldByRetention(holdArgs, row),
    });
  }
  await forgetExpiredPages(target, expired);
}

// Soft-deleted rows kept their files for a restore; once the row is forgotten nothing can
// restore it, so bytes and fileRef go first (fail-closed: the row stays until they are gone).
async function purgeRowFilesBeforeForget(
  { writer, source, table, ctx }: PurgeTarget,
  { entity, registry, fileHolders }: RowFilePurgePlan,
  row: Record<string, unknown>,
): Promise<FileRefPurgeOutcome> {
  const { files } = ctx.services;
  return await purgeRowFileRefs({
    db: tenantDbRunner(writer.db),
    tenantId: writer.user.tenantId,
    entityName: source,
    entity,
    table,
    fileHolders,
    row,
    deleteBytes: files
      ? (storageKey) => deleteFileRefBytes(files, { storageKey }, "soft-delete-cleanup:row")
      : undefined,
    fileRefForget: async (fileRefId) =>
      (await getFileRefExecutor().forget({ id: fileRefId }, writer.user, writer.db)).isSuccess,
    fileRefRebind: async (fileRefId, from, to) => {
      try {
        const outcome = await rebindFileRef(
          { db: writer.db, registry, user: writer.user },
          { fileRefId, from, to },
        );
        return outcome === "rebound";
      } catch (err) {
        ctx.obs.log.warn(
          `[soft-delete-cleanup] ${source} ${String(row["id"])} fileRef ${fileRefId} not rebound: ${errorMessageOf(err)}`,
        );
        return false;
      }
    },
  });
}

type RowFilePurgePlan = {
  readonly entity: EntityDefinition;
  readonly registry: Registry;
  readonly fileHolders: ReturnType<typeof collectSingleFileHolders>;
};

function planRowFilePurge(
  registry: Registry | undefined,
  source: string,
  purgeHeldFiles: boolean,
): RowFilePurgePlan | undefined {
  const entity = registry?.getEntity(source);
  if (!purgeHeldFiles || !registry || !entity) return undefined;
  const plan = planFileFields(entity.fields);
  if (plan.singleFields.length === 0 && plan.multiFields.length === 0) return undefined;
  return { entity, registry, fileHolders: collectSingleFileHolders(registry) };
}

async function purgeAndForgetRow(
  target: PurgeTarget,
  filePlan: RowFilePurgePlan | undefined,
  row: Record<string, unknown> & { id: string },
): Promise<void> {
  const { writer, source, ctx } = target;
  try {
    if (filePlan) {
      const outcome = await purgeRowFilesBeforeForget(target, filePlan, row);
      if (outcome !== "purged") {
        ctx.obs.log.warn(`[soft-delete-cleanup] ${source} ${row.id} kept: ${outcome}`);
        return;
      }
    }
    await forgetRow(writer, row.id);
  } catch (err) {
    ctx.obs.log.warn(
      `[soft-delete-cleanup] ${source} ${row.id} not purged: ${errorMessageOf(err)}`,
    );
  }
}

// Keyset on id: a row whose forget fails is logged and skipped, it must not hide the rows behind it.
// purgeHeldFiles is off for the system job: fileRefs of a global row sit in the uploader's tenant
// and holder tables are invisible to a tenant-mode ctx.db there, so sharing cannot be judged.
async function forgetExpiredPages(target: PurgeTarget, expired: ExpiredRows): Promise<void> {
  const { source, table, ctx } = target;
  const { where, readDb, purgeHeldFiles } = expired;
  const filePlan = planRowFilePurge(ctx.registry, source, purgeHeldFiles);
  let afterId: string | undefined;
  for (;;) {
    const page = await selectMany<Record<string, unknown> & { id: string }>(
      readDb,
      table,
      { ...where, ...(afterId === undefined ? {} : { id: { gt: afterId } }) },
      { orderBy: { col: "id", direction: "asc" }, limit: PURGE_PAGE_SIZE },
    );
    const last = page[page.length - 1];
    if (last === undefined) break;
    for (const row of page) {
      await purgeAndForgetRow(target, filePlan, row);
    }
    afterId = last.id;
  }
}

// System-global soft-deleted entities (tenancy "global" or no tenantId column) can't take a
// per-tenant grace period — there's no "this tenant's view" of a row that
// isn't scoped to any tenant. Runs once (not perTenant) with a fixed grace
// period; a future system-scope config key could make this configurable
// without reintroducing the per-tenant-fanout bug.
export const softDeleteCleanupSystemJob: JobHandlerFn = async (_payload, ctx) => {
  const { db, registry } = ctx;
  if (!db || !registry) {
    throw new Error(
      "soft-delete system cleanup: ctx.db + ctx.registry required (JobContext incomplete)",
    );
  }
  const now = ctx.tz.now();
  const cutoff = now.subtract(softDeleteGracePeriod(DEFAULT_GRACE_DAYS));
  const holds = await loadRetentionHolds({ db, registry, tenantId: SYSTEM_TENANT_ID, now });
  for (const { source, table, entity } of softDeleteTables(registry, "system")) {
    const where: WhereObject = { isDeleted: true, deletedAt: { lt: cutoff } };
    const writer: PurgeWriter = {
      db,
      executor: createEventStoreExecutor(table, entity, { entityName: source }),
      user: ctx.systemUser ?? createSystemUser(SYSTEM_TENANT_ID),
    };
    // A global-tenancy table is invisible to a tenant-mode ctx.db, so its candidates are read unscoped.
    const readDb = isGlobalTenancyTable(table) ? db.unsafeRawAllTenants() : db;
    await purgeExpiredRows(
      { writer, source, table, entity, holds, ctx },
      { where, cutoff, readDb, purgeHeldFiles: false },
    );
  }
};

export function buildSoftDeleteCleanupJob(): JobDefinition {
  return {
    name: SOFT_DELETE_CLEANUP_JOB,
    handler: softDeleteCleanupJob,
    trigger: { maintenance: true },
    perTenant: true,
    includeSystemTenant: true,
    concurrency: "skip",
    runIn: "worker",
    irreversibleWithoutEntryHandler: "high-risk-or-cron-pipeline",
  };
}

export function buildSoftDeleteCleanupSystemJob(): JobDefinition {
  return {
    name: SOFT_DELETE_CLEANUP_SYSTEM_JOB,
    handler: softDeleteCleanupSystemJob,
    trigger: { maintenance: true },
    concurrency: "skip",
    runIn: "worker",
    irreversibleWithoutEntryHandler: "high-risk-or-cron-pipeline",
    escapeHatch: {
      reason:
        "hard-deletes expired soft-deleted rows of global entities (e.g. user) once, system-wide",
      grants: ["unsafeRaw"],
    },
  };
}
