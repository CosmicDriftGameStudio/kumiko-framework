import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { access } from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantMembershipsTable } from "../tenant/index.ts";
import { resolvePersonNames } from "./member-settings-data.ts";
import { deliveryAbsencesTable } from "./tables.ts";

export type AbsenceStored = {
  readonly id: string;
  readonly version: number;
  readonly userId: string;
  readonly substituteUserId: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly cancelledAt: Temporal.Instant | null;
};

const LEADER_ROLES: ReadonlySet<string> = new Set(access.admin);

export function isTeamLeader(user: { readonly roles: readonly string[] }): boolean {
  return user.roles.some((role) => LEADER_ROLES.has(role));
}

export async function membersAmong(
  db: TenantDb,
  tenantId: string,
  userIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await selectMany<{ userId: string }>(
    db,
    tenantMembershipsTable,
    { tenantId, userId: [...userIds] },
    { fields: ["userId"] },
  );
  return new Set(rows.map((row) => row.userId));
}

// A tenant-mode db also reads the platform tenant's rows, so every filter here names the tenant.
// Members of the db's tenant with a readable name, sorted by name; a person without one is left out.
export async function namedMembers(
  db: TenantDb,
  tenantId: string,
  only?: readonly string[],
): Promise<readonly { readonly id: string; readonly name: string }[]> {
  const memberRows = await selectMany<{ userId: string }>(
    db,
    tenantMembershipsTable,
    only === undefined ? { tenantId } : { tenantId, userId: [...only] },
    { fields: ["userId"] },
  );
  const names = await resolvePersonNames(
    db,
    memberRows.map((row) => row.userId),
  );
  return memberRows
    .flatMap((row) => {
      const person = names.get(row.userId);
      return person?.kind === "person" ? [{ id: row.userId, name: person.displayName }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function lastSubstituteOf(
  db: TenantDb,
  tenantId: string,
  userId: string,
): Promise<string | undefined> {
  const [last] = await selectMany<{ substituteUserId: string }>(
    db,
    deliveryAbsencesTable,
    { tenantId, userId },
    { fields: ["substituteUserId"], orderBy: { col: "insertedAt", direction: "desc" }, limit: 1 },
  );
  return last?.substituteUserId;
}
