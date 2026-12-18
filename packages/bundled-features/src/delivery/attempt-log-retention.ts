import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { JobContext, Registry } from "@cosmicdrift/kumiko-framework/engine";
import { deleteRowsWithoutReplayableStream } from "@cosmicdrift/kumiko-framework/event-store";
import {
  ConsumerLagError,
  type PruneEventsOptions,
  pruneEvents,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { proofKeepDaysOf } from "./notification-catalog.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import { deleteExpiredProofs } from "./proofs.ts";
import { deliveryAttemptsTable } from "./tables.ts";

export const DEFAULT_ATTEMPT_LOG_RETENTION_DAYS = 90;
export const SECURITY_ATTEMPT_LOG_RETENTION_DAYS = 1095;
const ROW_DELETE_BATCH_SIZE = 1000;
const HOURS_PER_DAY = 24;

export type AttemptLogRetentionOptions = Pick<
  PruneEventsOptions,
  "olderThan" | "olderThanDays" | "registry"
> & {
  // The moment the cutoffs count back from; only tests set it.
  readonly now?: Temporal.Instant;
};

export function resolveAttemptLogRetentionDays(
  option: number | false | undefined,
): number | undefined {
  if (option === false) return undefined;
  const days = option ?? DEFAULT_ATTEMPT_LOG_RETENTION_DAYS;
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error(
      `delivery: attemptLogRetentionDays must be a positive integer or false, got ${String(option)}`,
    );
  }
  return days;
}

// Days a notification type must stay by its kind or its proof, under every former name too; types
// that fall under neither are left out. A type that is both gets the longer of the two.
function typesByMinimumKeepDays(registry: Registry): Map<number, string[]> {
  const byDays = new Map<number, string[]>();
  for (const [type, definition] of registry.getAllNotifications()) {
    const catalog = definition.catalog;
    if (catalog === undefined) continue;
    const days = Math.max(
      catalog.kind === "security" ? SECURITY_ATTEMPT_LOG_RETENTION_DAYS : 0,
      proofKeepDaysOf(catalog) ?? 0,
    );
    if (days === 0) continue;
    byDays.set(days, [...(byDays.get(days) ?? []), ...notificationTypeNames(registry, type)]);
  }
  return byDays;
}

function cutoffOf(options: AttemptLogRetentionOptions, now: Temporal.Instant): Temporal.Instant {
  if (options.olderThan) return options.olderThan;
  const days = options.olderThanDays;
  if (days === undefined || days <= 0) {
    throw new Error(
      "runAttemptLogRetention: pass olderThan (Temporal.Instant) or olderThanDays (positive number).",
    );
  }
  return now.subtract({ hours: days * HOURS_PER_DAY });
}

function earlierOf(first: Temporal.Instant, second: Temporal.Instant): Temporal.Instant {
  return Temporal.Instant.compare(first, second) <= 0 ? first : second;
}

type AttemptScope = {
  readonly cutoff: Temporal.Instant;
  // Unset covers every type.
  readonly notificationType?: { readonly notIn: string[] } | string[];
};

// Prunes the attempt events first and then their projection rows: a rebuild would not recreate rows
// whose events are gone. A lagging event consumer makes pruneEvents throw ConsumerLagError before
// anything is deleted; the caller retries on its next run.
async function pruneScope(
  db: DbConnection,
  options: AttemptLogRetentionOptions,
  scope: AttemptScope,
): Promise<{ readonly deletedEvents: number; readonly deletedRows: number }> {
  let deletedEvents = 0;
  let deletedRows = 0;
  let afterId: string | undefined;
  for (;;) {
    const page = await selectMany<{ id: string }>(
      db,
      deliveryAttemptsTable,
      {
        createdAt: { lt: scope.cutoff },
        ...(scope.notificationType === undefined
          ? {}
          : { notificationType: scope.notificationType }),
        ...(afterId === undefined ? {} : { id: { gt: afterId } }),
      },
      { fields: ["id"], orderBy: { col: "id", direction: "asc" }, limit: ROW_DELETE_BATCH_SIZE },
    );
    if (page.length === 0) break;
    const ids = page.map((row) => row.id);
    const pruned = await pruneEvents(db, {
      olderThan: scope.cutoff,
      aggregateTypes: ["deliveryAttempt"],
      aggregateIds: ids,
      ...(options.registry !== undefined && { registry: options.registry }),
    });
    deletedEvents += pruned.deletedCount;
    const deleted = await deleteRowsWithoutReplayableStream(db, {
      table: deliveryAttemptsTable,
      ids,
    });
    deletedRows += deleted.length;
    if (page.length < ROW_DELETE_BATCH_SIZE) break;
    afterId = page[page.length - 1]?.id;
  }
  return { deletedEvents, deletedRows };
}

// An attempt event is stored before its projection row and not in one transaction, so a crash in
// between leaves an event no row leads to. Its kind is unknown here, hence the longest cutoff.
async function pruneRowless(
  db: DbConnection,
  options: AttemptLogRetentionOptions,
  cutoff: Temporal.Instant,
): Promise<number> {
  const pruned = await pruneEvents(db, {
    olderThan: cutoff,
    aggregateTypes: ["deliveryAttempt"],
    ...(options.registry !== undefined && { registry: options.registry }),
  });
  return pruned.deletedCount;
}

// Messages of kind "security" and of notifications with `proof` (also under a former name) stay for
// their own number of days unless the app's own period is longer; everything else goes after the
// period of the app. Without a registry or such a notification the whole log goes after the period
// of the app.
export async function runAttemptLogRetention(
  db: DbConnection,
  options: AttemptLogRetentionOptions,
): Promise<{ readonly deletedEvents: number; readonly deletedRows: number }> {
  const keptGroups =
    options.registry === undefined
      ? new Map<number, string[]>()
      : typesByMinimumKeepDays(options.registry);
  const now = options.now ?? Temporal.Now.instant();
  const cutoff = cutoffOf(options, now);
  if (keptGroups.size === 0) {
    const all = await pruneScope(db, options, { cutoff });
    return { ...all, deletedEvents: all.deletedEvents + (await pruneRowless(db, options, cutoff)) };
  }
  const keptTypes = [...keptGroups.values()].flat();
  let longestCutoff = cutoff;
  let deletedEvents = 0;
  let deletedRows = 0;
  const others = await pruneScope(db, options, {
    cutoff,
    notificationType: { notIn: keptTypes },
  });
  deletedEvents += others.deletedEvents;
  deletedRows += others.deletedRows;
  for (const [days, types] of keptGroups) {
    const groupCutoff = earlierOf(cutoff, now.subtract({ hours: days * HOURS_PER_DAY }));
    longestCutoff = earlierOf(longestCutoff, groupCutoff);
    const pruned = await pruneScope(db, options, {
      cutoff: groupCutoff,
      notificationType: types,
    });
    deletedEvents += pruned.deletedEvents;
    deletedRows += pruned.deletedRows;
  }
  deletedEvents += await pruneRowless(db, options, longestCutoff);
  return { deletedEvents, deletedRows };
}

// The sealed texts of proofs expire even when the attempt log itself is kept for good (days undefined).
export async function pruneDeliveryHistory(
  ctx: Pick<JobContext, "db" | "obs" | "registry">,
  days: number | undefined,
): Promise<void> {
  const db = ctx.db.unsafeRawAllTenants();
  ctx.obs.log.info("delivery proofs pruned", {
    deleted: await deleteExpiredProofs(db, Temporal.Now.instant()),
  });
  if (days === undefined) return;
  try {
    const pruned = await runAttemptLogRetention(db, {
      olderThanDays: days,
      registry: ctx.registry,
    });
    ctx.obs.log.info("delivery attempt log pruned", pruned);
  } catch (error) {
    if (!(error instanceof ConsumerLagError)) throw error;
    ctx.obs.log.warn("delivery attempt log retention postponed: an event consumer lags", {
      consumer: error.laggingConsumer,
    });
  }
}
