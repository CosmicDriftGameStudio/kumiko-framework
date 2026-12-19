import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { parseTenantId, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { NotificationTargetRef } from "./notification-link.ts";

export type NotificationSubjectFor = (
  target: NotificationTargetRef,
  args: { readonly tenantId: TenantId; readonly db: TenantDb },
) => string | undefined | Promise<string | undefined>;

export type SubjectRow = {
  readonly tenantId: string;
  readonly targetScreenId: string | null;
  readonly targetEntityId: string | null;
};

export function targetRefOfRow(row: SubjectRow): NotificationTargetRef | undefined {
  if (row.targetScreenId === null) return undefined;
  return row.targetEntityId === null
    ? { screenId: row.targetScreenId }
    : { screenId: row.targetScreenId, entityId: row.targetEntityId };
}

export function subjectKeyOf(row: SubjectRow): string {
  return JSON.stringify([row.tenantId, row.targetScreenId, row.targetEntityId]);
}

// One option call per distinct target; a failing call costs only the rows of that target. The db
// is limited to the administration of the row, so a lookup never reads another one.
export async function loadSubjects(
  rows: readonly SubjectRow[],
  subjectFor: NotificationSubjectFor | undefined,
  dbForTenant: (tenantId: string) => TenantDb | undefined,
  onError: (error: unknown) => void,
): Promise<ReadonlyMap<string, string>> {
  const subjects = new Map<string, string>();
  if (subjectFor === undefined) return subjects;
  const distinct = new Map<string, SubjectRow>();
  for (const row of rows) {
    if (targetRefOfRow(row) !== undefined) distinct.set(subjectKeyOf(row), row);
  }
  for (const [key, row] of distinct) {
    const target = targetRefOfRow(row);
    const db = dbForTenant(row.tenantId);
    const tenantId = parseTenantId(row.tenantId);
    if (target === undefined || db === undefined || tenantId === null) continue;
    try {
      const subject = await subjectFor(target, { tenantId, db });
      if (subject !== undefined && subject !== "") subjects.set(key, subject);
    } catch (error) {
      onError(error);
    }
  }
  return subjects;
}
