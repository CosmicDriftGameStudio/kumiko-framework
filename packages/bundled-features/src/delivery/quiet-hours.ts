import type { DbConnection, TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { type Registry, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { QuietHours } from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { userTable } from "../user/index.ts";
import { hasUserFeature } from "./member-settings-data.ts";
import { deliveryQuietHoursTable } from "./tables.ts";

// Milliseconds until the quiet window that contains `now` ends, undefined outside of it. The window
// is wall-clock time in `timeZone` and crosses midnight when `from` is later than `to`.
export function quietHoursRemainingMs(
  now: Temporal.Instant,
  timeZone: string,
  quietHours: QuietHours,
): number | undefined {
  const local = now.toZonedDateTimeISO(timeZone);
  const time = local.toPlainTime();
  const from = Temporal.PlainTime.from(quietHours.from);
  const to = Temporal.PlainTime.from(quietHours.to);
  const afterFrom = Temporal.PlainTime.compare(time, from) >= 0;
  const beforeTo = Temporal.PlainTime.compare(time, to) < 0;
  const inside =
    Temporal.PlainTime.compare(from, to) < 0 ? afterFrom && beforeTo : afterFrom || beforeTo;
  if (!inside) return undefined;
  const endDay = beforeTo ? local.toPlainDate() : local.toPlainDate().add({ days: 1 });
  const endWallClock = endDay.toPlainDateTime(to);
  let end = endWallClock.toZonedDateTime(timeZone).toInstant();
  // In the repeated hour of a clock change the earlier reading of `to` is already over.
  if (Temporal.Instant.compare(end, now) <= 0) {
    end = endWallClock.toZonedDateTime(timeZone, { disambiguation: "later" }).toInstant();
  }
  return end.epochMilliseconds - now.epochMilliseconds;
}

export async function readQuietHours(
  db: DbConnection | TenantDb,
  userId: string,
): Promise<{ readonly id: string; readonly quietHours: QuietHours } | undefined> {
  const [row] = await selectMany<{ id: string; startTime: string; endTime: string }>(
    db,
    deliveryQuietHoursTable,
    { tenantId: SYSTEM_TENANT_ID, userId },
  );
  if (row === undefined) return undefined;
  return { id: row.id, quietHours: { from: row.startTime, to: row.endTime } };
}

// The zone a person's quiet hours are counted in: their own, else the one of the tenant.
export async function quietHoursZone(
  db: DbConnection | TenantDb,
  registry: Registry,
  userId: string,
  tenantZone: () => string,
): Promise<string> {
  if (hasUserFeature(registry)) {
    const [user] = await selectMany<{ timezone: string | null }>(db, userTable, { id: userId });
    const own = user?.timezone;
    if (typeof own === "string" && isValidIanaTimeZone(own)) return own;
  }
  return tenantZone();
}
