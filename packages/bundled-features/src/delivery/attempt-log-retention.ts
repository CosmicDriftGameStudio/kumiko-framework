import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { deleteRowsWithoutReplayableStream } from "@cosmicdrift/kumiko-framework/event-store";
import { type PruneEventsOptions, pruneEvents } from "@cosmicdrift/kumiko-framework/pipeline";
import { notificationTypeNames } from "./notification-type-aliases.ts";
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

function securityNotificationTypes(registry: Registry): string[] {
  const names = new Set<string>();
  for (const [type, definition] of registry.getAllNotifications()) {
    if (definition.catalog?.kind !== "security") continue;
    for (const name of notificationTypeNames(registry, type)) names.add(name);
  }
  return [...names];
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

// Messages of kind "security" (also under a former name) stay for SECURITY_ATTEMPT_LOG_RETENTION_DAYS
// unless the app's own period is longer; everything else goes after the period of the app.
// Without a registry or a security notification the whole log goes after the period of the app.
export async function runAttemptLogRetention(
  db: DbConnection,
  options: AttemptLogRetentionOptions,
): Promise<{ readonly deletedEvents: number; readonly deletedRows: number }> {
  const securityTypes =
    options.registry === undefined ? [] : securityNotificationTypes(options.registry);
  const now = options.now ?? Temporal.Now.instant();
  const cutoff = cutoffOf(options, now);
  if (securityTypes.length === 0) {
    const all = await pruneScope(db, options, { cutoff });
    return { ...all, deletedEvents: all.deletedEvents + (await pruneRowless(db, options, cutoff)) };
  }
  const securityCutoff = earlierOf(
    cutoff,
    now.subtract({ hours: SECURITY_ATTEMPT_LOG_RETENTION_DAYS * HOURS_PER_DAY }),
  );
  const others = await pruneScope(db, options, {
    cutoff,
    notificationType: { notIn: securityTypes },
  });
  const security = await pruneScope(db, options, {
    cutoff: securityCutoff,
    notificationType: securityTypes,
  });
  const rowless = await pruneRowless(db, options, securityCutoff);
  return {
    deletedEvents: others.deletedEvents + security.deletedEvents + rowless,
    deletedRows: others.deletedRows + security.deletedRows,
  };
}
