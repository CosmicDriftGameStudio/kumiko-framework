import { type DbConnection, fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { ConfigAccessor } from "@cosmicdrift/kumiko-types/config";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantMembershipsTable } from "../tenant/index.ts";
import { type AbsencePeriod, isAbsenceActive } from "./absence.ts";
import { resolvePersonNames } from "./member-settings-data.ts";
import { deliveryAbsencesTable, deliveryAttemptsTable } from "./tables.ts";

const TENANT_TIMEZONE_KEY = "tenant:config:timezone";

export type AbsenceRow = AbsencePeriod & {
  readonly id: string;
  readonly userId: string;
  readonly substituteUserId: string;
  readonly insertedAt: Temporal.Instant;
};

// One copy per substitute: when several absent people share a substitute, the copy names them all.
export type SubstituteCopy = {
  readonly substituteUserId: string;
  readonly onBehalfOfUserId: string;
  readonly absenceIds: readonly string[];
  readonly absentNames: readonly string[];
};

// A missing or invalid zone falls back to UTC, like the tenant's own jobs.
export async function tenantToday(
  tenantConfig: ConfigAccessor | undefined,
): Promise<Temporal.PlainDate> {
  const zone = tenantConfig === undefined ? undefined : await tenantConfig(TENANT_TIMEZONE_KEY);
  const timeZone = typeof zone === "string" && isValidIanaTimeZone(zone) ? zone : "UTC";
  return Temporal.Instant.fromEpochMilliseconds(Date.now())
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();
}

// Concurrent requests can leave two running absences for one person; only the newest one counts.
export function newestPerPerson<T extends { userId: string; insertedAt: Temporal.Instant }>(
  absences: readonly T[],
): T[] {
  const newest = new Map<string, T>();
  for (const absence of absences) {
    const kept = newest.get(absence.userId);
    if (kept === undefined || Temporal.Instant.compare(absence.insertedAt, kept.insertedAt) > 0) {
      newest.set(absence.userId, absence);
    }
  }
  return [...newest.values()];
}

// The lookup runs for the original recipients only, so a substitute's own absence never chains on.
export async function resolveSubstituteCopies(args: {
  readonly db: DbConnection;
  readonly tenantId: TenantId;
  readonly recipientIds: readonly string[];
  readonly today: Temporal.PlainDate;
}): Promise<readonly SubstituteCopy[]> {
  const { db, tenantId, recipientIds, today } = args;
  if (recipientIds.length === 0) return [];
  const absences = await selectMany<AbsenceRow>(db, deliveryAbsencesTable, {
    tenantId,
    userId: [...recipientIds],
    cancelledAt: null,
    endsOn: { gte: today.toString() },
  });
  const recipients = new Set(recipientIds);
  const running = newestPerPerson(
    absences.filter((absence) => isAbsenceActive(absence, today)),
  ).filter((absence) => !recipients.has(absence.substituteUserId));
  if (running.length === 0) return [];

  const members = await selectMany<{ userId: string }>(
    db,
    tenantMembershipsTable,
    { tenantId, userId: [...new Set(running.map((absence) => absence.substituteUserId))] },
    { fields: ["userId"] },
  );
  const stillMembers = new Set(members.map((member) => member.userId));
  const active = running.filter((absence) => stillMembers.has(absence.substituteUserId));
  if (active.length === 0) return [];

  const names = await resolvePersonNames(
    createTenantDb({ db, tenantId, mode: "tenant" }),
    active.map((absence) => absence.userId),
  );
  const bySubstitute = new Map<
    string,
    { onBehalfOfUserId: string; absenceIds: string[]; absentNames: string[] }
  >();
  for (const absence of active) {
    const name = names.get(absence.userId);
    const entry = bySubstitute.get(absence.substituteUserId) ?? {
      onBehalfOfUserId: absence.userId,
      absenceIds: [],
      absentNames: [],
    };
    entry.absenceIds.push(absence.id);
    if (name?.kind === "person" && !entry.absentNames.includes(name.displayName)) {
      entry.absentNames.push(name.displayName);
    }
    bySubstitute.set(absence.substituteUserId, entry);
  }
  return [...bySubstitute].map(([substituteUserId, entry]) => ({ substituteUserId, ...entry }));
}

// Ending a substitution also stops the copies already waiting for it; its regular end does not.
// A copy shared by several absent people stays as long as one of those substitutions was not ended.
export async function wasSubstitutionEnded(
  db: DbConnection,
  tenantId: TenantId,
  deliveryAttemptId: string,
): Promise<boolean> {
  const attempt = await fetchOne<{ onBehalfAbsenceIds: string | null }>(db, deliveryAttemptsTable, {
    id: deliveryAttemptId,
  });
  if (attempt?.onBehalfAbsenceIds == null) return false;
  const absences = await selectMany<{ cancelledAt: Temporal.Instant | null }>(
    db,
    deliveryAbsencesTable,
    { tenantId, id: { in: attempt.onBehalfAbsenceIds.split(",") } },
    { fields: ["cancelledAt"] },
  );
  return absences.length > 0 && absences.every((absence) => absence.cancelledAt !== null);
}
