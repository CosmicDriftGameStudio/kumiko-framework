import { isUndefinedTable, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  definePagedQueryHandler,
  MAX_LIST_LIMIT,
} from "@cosmicdrift/kumiko-framework/engine";
import { mapWithConcurrency, parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { userSessionTable } from "../../sessions/index.ts";
import { KMS_POOL_CONCURRENCY } from "../../shared/index.ts";
import { userTable } from "../../user/index.ts";
import {
  INVITATION_STATUS,
  readInvitationEmail,
  tenantInvitationEntity,
  tenantInvitationsTable,
} from "../invitation-table.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../membership-table.ts";
import { decryptMemberUsers, type MemberUserRow } from "./decrypt-member-users.ts";

type TeamStatus = "active" | "pending";

type TeamRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string | null;
  readonly email: string | null;
  readonly displayName: string | null;
  // Row title: the display name, else the email. secondaryEmail is set only when the title is not already it.
  readonly name: string | null;
  readonly secondaryEmail: string | null;
  readonly roles: readonly string[];
  readonly status: TeamStatus;
  // The user's lifecycle status (active, restricted, ...), unlike `status` which is the membership/invitation state.
  readonly userStatus: string | null;
  readonly createdAt: Temporal.Instant;
  readonly lastSeenAt: Temporal.Instant | null;
  readonly expiresAt: Temporal.Instant | null;
};

// The /members screen exposes one column per field above under the SAME
// name — unlike delivery-log there is no display-alias to map, `sort` on
// the wire already names a TeamRow field directly.
const SORT_FIELDS = ["email", "displayName", "status", "createdAt", "lastSeenAt"] as const;
type SortField = (typeof SORT_FIELDS)[number];

function isSortField(value: string): value is SortField {
  return isOneOf(SORT_FIELDS, value);
}

function compareNullsLast<T>(
  a: T | null,
  b: T | null,
  compare: (x: T, y: T) => number,
  sign: number,
): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return compare(a, b) * sign;
}

// Nulls (no session yet, no name, invitation rows) sort last regardless of
// direction — "unknown" reads as "least recent", not as a magic minimum
// that flips to the top on `desc`.
function compareTeamRows(a: TeamRow, b: TeamRow, field: SortField, dir: "asc" | "desc"): number {
  const sign = dir === "asc" ? 1 : -1;
  if (field === "createdAt") return Temporal.Instant.compare(a.createdAt, b.createdAt) * sign;
  if (field === "status") return a.status.localeCompare(b.status) * sign;
  if (field === "lastSeenAt") {
    return compareNullsLast(a.lastSeenAt, b.lastSeenAt, Temporal.Instant.compare, sign);
  }
  return compareNullsLast(a[field], b[field], (x, y) => x.localeCompare(y), sign);
}

// `undefined` means no userId filter; an empty list means it matches nobody.
function requestedUserIds(
  filters: readonly { field: string; op: string; value: unknown }[],
): readonly string[] | undefined {
  const userIdFilter = filters.find(
    (f) => f.field === "userId" && (f.op === "eq" || f.op === "in"),
  );
  if (userIdFilter === undefined) return undefined;
  const values = userIdFilter.op === "in" ? userIdFilter.value : [userIdFilter.value];
  if (!Array.isArray(values)) return [];
  return values.filter((value): value is string => typeof value === "string");
}

// User-selected facet filters (payload.filters) — `status` is synthesized from
// which table a row came from, not a stored column; `userId` is applied to the
// membership query itself (see requestedUserIds). `filter` (singular, screen-level static filter) is
// accepted for schema-shape parity but unused — no /members screen sets one.
function matchesStatusFilter(
  row: TeamRow,
  filters: readonly { field: string; value: unknown }[],
): boolean {
  const statusFilter = filters.find((f) => f.field === "status");
  if (statusFilter === undefined) return true;
  const allowed = Array.isArray(statusFilter.value) ? statusFilter.value : [statusFilter.value];
  return allowed.includes(row.status);
}

// Apps with generated addresses (guest accounts) search the name alone, or every guest matches.
const SEARCH_FIELDS = ["email", "displayName"] as const;
type SearchField = (typeof SEARCH_FIELDS)[number];

function matchesSearch(
  row: TeamRow,
  search: string,
  fields: readonly SearchField[] = SEARCH_FIELDS,
): boolean {
  if (search === "") return true;
  return fields.some((field) => row[field]?.toLowerCase().includes(search) ?? false);
}

function sortFieldOf(requested: string | undefined): SortField {
  return requested !== undefined && isSortField(requested) ? requested : "createdAt";
}

async function readLastSeenByUserId(
  db: TenantDb,
  tenantId: string,
  userIds: readonly string[],
): Promise<Map<string, Temporal.Instant>> {
  const lastSeenByUserId = new Map<string, Temporal.Instant>();
  if (userIds.length === 0) return lastSeenByUserId;
  try {
    const sessions = await selectMany<{ userId: unknown; lastSeenAt: unknown }>(
      db,
      userSessionTable,
      { tenantId, userId: userIds, lastSeenAt: { ne: null } },
      {
        fields: ["userId", "lastSeenAt"],
        distinctOn: ["userId"],
        // NULL sorts first on DESC in Postgres, hence the ne: null filter above.
        orderBy: [{ col: "userId" }, { col: "lastSeenAt", direction: "desc" }],
      },
    );
    for (const session of sessions) {
      const value = session["lastSeenAt"];
      if (value instanceof Temporal.Instant) {
        lastSeenByUserId.set(String(session["userId"]), value);
      }
    }
  } catch (err) {
    // ponytail: lean sample apps (admin-console) mount auth without
    // sessions — store_user_sessions never gets pushed. Integration tests
    // may seed the table without mounting the feature; prod mounts both.
    if (!isUndefinedTable(err)) throw err;
  }
  return lastSeenByUserId;
}

async function readMemberRows(
  db: TenantDb,
  tenantId: string,
  onlyUserIds: readonly string[] | undefined,
): Promise<{ memberRows: TeamRow[]; users: readonly MemberUserRow[] }> {
  const membershipRows =
    onlyUserIds?.length === 0
      ? []
      : await selectMany(db, tenantMembershipsTable, {
          tenantId,
          ...(onlyUserIds !== undefined && { userId: onlyUserIds }),
        });
  const userIds = [...new Set(membershipRows.map((row) => String(row["userId"])))];
  const users =
    userIds.length > 0 ? await selectMany<MemberUserRow>(db, userTable, { id: userIds }) : [];
  const lastSeenByUserId = await readLastSeenByUserId(db, tenantId, userIds);
  const userStatusById = new Map(
    users.map((user) => [String(user.id), typeof user.status === "string" ? user.status : null]),
  );

  const memberRows: TeamRow[] = membershipRows.map((row) => {
    const userId = String(row["userId"]);
    const createdAt = row["insertedAt"];
    return {
      id: String(row["id"]),
      tenantId,
      userId,
      email: null,
      displayName: null,
      name: null,
      secondaryEmail: null,
      roles: parseRoles(row["roles"]),
      status: "active",
      userStatus: userStatusById.get(userId) ?? null,
      createdAt: createdAt instanceof Temporal.Instant ? createdAt : Temporal.Now.instant(),
      lastSeenAt: lastSeenByUserId.get(userId) ?? null,
      expiresAt: null,
    };
  });
  return { memberRows, users };
}

// Pending only — accepted/cancelled/expired invitations don't belong on
// this screen (accepted ones already surfaced as a membership row above;
// the rest is history for a separate audit feature). SQL-side filter,
// same rationale as invitations.query.ts.
function readPendingInvitations(
  db: TenantDb,
  tenantId: string,
): Promise<readonly Record<string, unknown>[]> {
  return selectMany<Record<string, unknown>>(db, tenantInvitationsTable, {
    tenantId,
    status: INVITATION_STATUS.pending,
  });
}

function invitationRowOf(row: Record<string, unknown>): TeamRow {
  const createdAt = row["insertedAt"];
  const expiresAt = row["expiresAt"];
  return {
    id: String(row["id"]),
    tenantId: String(row["tenantId"]),
    userId: null,
    email: null,
    displayName: null,
    name: null,
    secondaryEmail: null,
    roles: typeof row["role"] === "string" ? [row["role"]] : [],
    status: "pending",
    userStatus: null,
    createdAt: createdAt instanceof Temporal.Instant ? createdAt : Temporal.Now.instant(),
    lastSeenAt: null,
    expiresAt: expiresAt instanceof Temporal.Instant ? expiresAt : null,
  };
}

export const teamListQuery = definePagedQueryHandler({
  name: "team:list",
  schema: z.object({
    limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(50),
    offset: z.number().int().nonnegative().optional(),
    sort: z.string().optional(),
    sortDirection: z.enum(["asc", "desc"]).optional(),
    search: z.string().optional(),
    searchFields: z.array(z.enum(SEARCH_FIELDS)).min(1).optional(),
    totalCount: z.boolean().optional(),
    filter: z
      .object({
        field: z.string(),
        op: z.enum(["eq", "ne", "lt", "gt", "in"]),
        value: z.unknown(),
      })
      .optional(),
    filters: z
      .array(
        z.object({
          field: z.string(),
          op: z.enum(["eq", "ne", "lt", "gt", "in"]),
          value: z.unknown(),
        }),
      )
      .optional(),
  }),
  access: { roles: access.admin },
  // The user rows (name, status) belong to the tenant-less user entity and never signal a tenant.
  liveEntities: [tenantMembershipEntity.name, tenantInvitationEntity.name],
  systemScope: true,
  description:
    "Pages through the caller's tenant team as one list of active members and pending invitations, with email, display name, roles, last-seen time and a status of active or pending, sortable (including by display name), searchable in email and display name or only the fields in searchFields, and filterable by status, or by userId (eq or in), which reads only those members and leaves out invitations.",
  handler: async (query, ctx) => {
    const { systemDb } = ctx;
    const db = systemDb.assertTenantMatch(query.user.tenantId);
    const tenantId = query.user.tenantId;

    const filters = query.payload.filters ?? [];
    const onlyUserIds = requestedUserIds(filters);
    const { memberRows, users } = await readMemberRows(db, tenantId, onlyUserIds);
    // Invitations have no userId, so a userId filter can never match one.
    const pendingInvitations =
      onlyUserIds !== undefined ? [] : await readPendingInvitations(db, tenantId);
    const invitationRows = pendingInvitations.map(invitationRowOf);

    const userById = new Map(users.map((user) => [String(user.id), user]));
    const invitationEmailById = new Map(
      pendingInvitations.flatMap((row): [string, string][] =>
        typeof row["email"] === "string" ? [[String(row["id"]), row["email"]]] : [],
      ),
    );

    // Decrypting is one KMS round-trip per person, so it runs only for the rows that need names.
    const withDecryptedPii = async (rows: readonly TeamRow[]): Promise<TeamRow[]> => {
      // Both passes share the KMS adapter's small dedicated pool (max 4, see
      // decrypt-member-users.ts): run them one after the other, never in Promise.all.
      const decryptedByUserId = await decryptMemberUsers(
        rows.flatMap((row) => (row.userId === null ? [] : (userById.get(row.userId) ?? []))),
        "tenant:team-list",
      );
      return mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, async (row): Promise<TeamRow> => {
        if (row.userId !== null) {
          const decrypted = decryptedByUserId.get(row.userId);
          const email = decrypted?.email ?? null;
          const displayName = decrypted?.displayName ?? null;
          return {
            ...row,
            email,
            displayName,
            name: displayName || email,
            secondaryEmail: displayName ? email : null,
          };
        }
        const email = invitationEmailById.get(row.id);
        if (email === undefined) return row;
        const address = await readInvitationEmail(row.id, email, "tenant:team-list");
        return { ...row, email: address, name: address };
      });
    };

    // Merge → filter → sort → slice, in that order: `total` and the page
    // window both have to be computed against the FILTERED set, not the raw
    // merge, or the pager and the status-facet disagree with each other.
    //
    // ponytail: reads both tables fully and merges/sorts/slices in JS —
    // there is no cursor. A cursor over a list merged from two tables in
    // application code is either wrong (each source paginates
    // independently, so page boundaries don't line up) or has to read
    // everything anyway to know where the boundary falls. This holds up to
    // the order of a few thousand members per tenant; past that the fix is
    // a real combined read-projection (a materialized view/table kept in
    // sync by both tenant-membership and tenant-invitation events), not a
    // cursor bolted onto this merge. Upgrade path: r.multiStreamProjection({
    // name, apply }) — see custom-fields/wire-for-entity.ts,
    // feature-toggles/feature.ts.
    const search = query.payload.search?.trim().toLowerCase() ?? "";
    const sortField = sortFieldOf(query.payload.sort);
    const needsAllNames = search !== "" || sortField === "email" || sortField === "displayName";
    const allRows = [...memberRows, ...invitationRows].filter((row) =>
      matchesStatusFilter(row, filters),
    );
    const candidates = needsAllNames ? await withDecryptedPii(allRows) : allRows;
    const filtered = candidates.filter((row) =>
      matchesSearch(row, search, query.payload.searchFields),
    );

    const sortDirection = query.payload.sortDirection ?? "desc";
    const sorted = [...filtered].sort((a, b) => compareTeamRows(a, b, sortField, sortDirection));

    const offset = query.payload.offset ?? 0;
    const limit = query.payload.limit;
    const pageRows = sorted.slice(offset, offset + limit);
    const page = needsAllNames ? pageRows : await withDecryptedPii(pageRows);

    return {
      rows: page,
      nextCursor: null,
      ...(query.payload.totalCount === true && { total: filtered.length }),
    };
  },
});
