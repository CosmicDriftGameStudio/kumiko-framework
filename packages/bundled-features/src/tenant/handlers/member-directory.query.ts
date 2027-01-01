import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  definePagedQueryHandler,
  isUuid,
  MAX_LIST_LIMIT,
} from "@cosmicdrift/kumiko-framework/engine";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import * as z from "zod";
import { decryptStoredPii, KMS_POOL_CONCURRENCY } from "../../shared/index.ts";
import { userTable } from "../../user/index.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { isSystemAdmin } from "./is-system-admin.ts";

// Display names are encrypted PII, so a search cannot run in SQL: candidates
// are decrypted and filtered in memory. The cap keeps a SystemAdmin's global
// search from decrypting every user.
const SEARCH_SCAN_CAP = 1000;

// A member without a readable name still has to be pickable. Ids that are no
// member are left out instead: the renderer shows its translated "unknown".
const NAMELESS_MEMBER_LABEL = "—";

// Display names are encrypted, so id is the only stable SQL-side key; uuid text
// order equals the uuid column's byte order.
async function loadMemberUserIds(db: TenantDb, tenantId: string): Promise<readonly string[]> {
  const memberships = await selectMany(db, tenantMembershipsTable, { tenantId });
  return [...new Set(memberships.map((row) => String(row["userId"])))].sort(compareByCodepoint);
}

// Label source behind every `user:user` reference column. The
// entity-convention lookup, user:query:user:list, is a SystemAdmin
// cross-tenant roster, so a TenantAdmin got a 403 and every actor cell fell
// back to the raw UUID. Deliberately narrower than tenant:query:members:
// id + display name only, no email, so the screens that only need a name
// never decrypt an address.
//
// A SystemAdmin keeps the global scope the roster gave them: operators act in
// tenants they are no member of, and their own audit entries and sessions must
// still resolve. A TenantAdmin only ever sees their own tenant's members.
// ponytail: capped at `limit` (200 list lookup, 50 combobox) like every
// reference lookup; beyond that the cell falls back to the raw id.
export function createMemberDirectoryQuery(additionalRoles: readonly string[] = []) {
  return definePagedQueryHandler({
    name: "memberDirectory",
    schema: z.object({
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(MAX_LIST_LIMIT),
      // Sent by the reference combobox while the user types.
      search: z.string().trim().min(1).optional(),
      // Resolves exactly these users; callers that know their ids must not depend on the cap.
      ids: z.array(z.string().min(1)).max(MAX_LIST_LIMIT).optional(),
    }),
    access: { roles: [...access.admin, ...additionalRoles] },
    systemScope: true,
    description:
      "Lists users as id/label pairs for resolving user references to display names: the caller's own tenant members for an admin or a role the app names, every user for a SystemAdmin; carries no email or role data.",
    agent: { expose: false },
    handler: async (query, ctx) => {
      const { systemDb } = ctx;
      const { limit, search, ids } = query.payload;
      if (ids?.length === 0) return { rows: [], nextCursor: null };
      // Without a search the first `limit` rows are enough; with one, every
      // candidate must be decrypted before the limit can apply.
      const scanLimit = search === undefined ? limit : SEARCH_SCAN_CAP;
      let users: readonly { id: unknown; displayName?: unknown }[];
      if (isSystemAdmin(query.user)) {
        const db = systemDb.acknowledgeCrossTenant(
          "SystemAdmin reference labels span every tenant, as user:query:user:list did",
        );
        // Audit actors can be non-uuid ("anonymous"); binding them to the uuid column would fail the query.
        const uuidIds = ids?.filter(isUuid);
        users =
          uuidIds?.length === 0
            ? []
            : await selectMany(db, userTable, uuidIds === undefined ? undefined : { id: uuidIds }, {
                limit: scanLimit,
                orderBy: { col: "id", direction: "asc" },
              });
      } else {
        const db = systemDb.assertTenantMatch(query.user.tenantId);
        const requestedIds = ids === undefined ? undefined : new Set(ids);
        const userIds = (await loadMemberUserIds(db, query.user.tenantId))
          .filter((id) => requestedIds === undefined || requestedIds.has(id))
          .slice(0, scanLimit);
        users =
          userIds.length > 0
            ? await selectMany(
                db,
                userTable,
                { id: [...userIds] },
                {
                  orderBy: { col: "id", direction: "asc" },
                },
              )
            : [];
      }
      const resolved = await mapWithConcurrency(users, KMS_POOL_CONCURRENCY, async (user) => {
        const id = String(user.id);
        const label =
          typeof user.displayName === "string"
            ? await decryptStoredPii(user.displayName, "displayName", "tenant:member-directory")
            : null;
        const named = label && label !== PII_ERASED_SENTINEL;
        return { id, label: named ? label : NAMELESS_MEMBER_LABEL };
      });
      const needle = search?.toLowerCase();
      const rows =
        needle === undefined
          ? resolved
          : resolved.filter((row) => row.label.toLowerCase().includes(needle)).slice(0, limit);
      return { rows, nextCursor: null };
    },
  });
}
