import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { parseTenantId, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import type { ConfigResolver } from "@cosmicdrift/kumiko-types/config";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { collectionScheduleOf } from "./collected-mail-hours.ts";
import { zoneOfTenant } from "./collected-mail-schedule.ts";
import { nextCollectionTime } from "./collection-times.ts";
import { COLLECTED_MAIL_NOTIFICATION } from "./constants.ts";
import { deliveryAttemptsTable } from "./tables.ts";

type LogRowForCollected = {
  readonly id: string;
  readonly tenantId: string;
  readonly notificationType: string;
  readonly status: string;
  readonly error: string | null;
  readonly collectedIntoAttemptId: string | null;
};

// How many notifications each collected mail on the page holds. Counted only among the tenants of
// those mail rows, so another administration's items never add to the number.
export async function loadCollectedCounts(
  db: TenantDb,
  rows: readonly LogRowForCollected[],
): Promise<ReadonlyMap<string, number>> {
  const mails = rows.filter((row) => row.notificationType === COLLECTED_MAIL_NOTIFICATION);
  if (mails.length === 0) return new Map();
  const items = await selectMany<{ collectedIntoAttemptId: string; tenantId: string }>(
    db,
    deliveryAttemptsTable,
    {
      collectedIntoAttemptId: { in: mails.map((mail) => mail.id) },
      tenantId: { in: [...new Set(mails.map((mail) => mail.tenantId))] },
    },
    { fields: ["collectedIntoAttemptId", "tenantId"] },
  );
  // The query matches the page's tenants as a set; an item only counts for the mail of its own tenant.
  const tenantOfMail = new Map(mails.map((mail) => [mail.id, mail.tenantId]));
  const counts = new Map<string, number>();
  for (const item of items) {
    if (tenantOfMail.get(item.collectedIntoAttemptId) !== item.tenantId) continue;
    counts.set(item.collectedIntoAttemptId, (counts.get(item.collectedIntoAttemptId) ?? 0) + 1);
  }
  return counts;
}

export type CollectedWaiting = { readonly nextAt: string; readonly timeZone: string };

// The next collection time of each administration that has a row on the page waiting for or already
// sent in a collected mail, in that administration's own zone; computed once per administration.
export async function loadCollectedWaiting(
  args: {
    readonly db: TenantDb;
    readonly registry: Registry;
    readonly configResolver: ConfigResolver | undefined;
    readonly userId: string;
    readonly now: Temporal.Instant;
  },
  rows: readonly LogRowForCollected[],
): Promise<ReadonlyMap<string, CollectedWaiting>> {
  const { db, registry, configResolver, userId, now } = args;
  const tenantIds = [
    ...new Set(
      rows
        .filter(
          (row) =>
            (row.status === "queued" && row.error === "collected") ||
            row.collectedIntoAttemptId !== null,
        )
        .flatMap((row) => parseTenantId(row.tenantId) ?? []),
    ),
  ];
  const hours = collectionScheduleOf(registry);
  const entries = await Promise.all(
    tenantIds.map(async (tenantId) => {
      const timeZone = await zoneOfTenant(db, registry, configResolver, tenantId, userId);
      const nextAt = nextCollectionTime(now.toZonedDateTimeISO(timeZone), hours).toString();
      return [tenantId, { nextAt, timeZone }] as const;
    }),
  );
  return new Map(entries);
}
