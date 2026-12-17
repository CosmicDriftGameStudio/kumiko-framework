import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  definePagedQueryHandler,
  MAX_LIST_LIMIT,
} from "@cosmicdrift/kumiko-framework/engine";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { decryptStoredPii, KMS_POOL_CONCURRENCY } from "../../shared/index.ts";
import { USER_SESSION_SOURCE } from "../constants.ts";
import { userSessionTable } from "../schema/user-session.ts";
import { formatDeviceLabel, parsedDeviceSchema, parseUserAgent } from "../web/user-agent.ts";

// `sort` arrives raw from the client's query string. selectMany's orderBy
// has no column-existence check — an unrecognised field just gets
// snake_cased and quoted as-is (db/query.ts columnOf) — so this
// allowlist is what stops a client sorting by ip/userAgent or any other
// non-exposed column.
const SORTABLE_COLUMNS = ["id", "userId", "createdAt", "expiresAt", "revokedAt"] as const;
type SortableColumn = (typeof SORTABLE_COLUMNS)[number];

function isSortableColumn(value: string): value is SortableColumn {
  return isOneOf(SORTABLE_COLUMNS, value);
}

// Admin view of every session in the active tenant. ctx.db (TenantDb)
// applies tenant-scoping automatically on selects from tables with a
// tenantId column. Includes revoked rows; UI shows revokedAt distinct.
// No cursor — nextCursor is always null; `limit` only caps the page size,
// it doesn't offset into a further one.
export const createListQuery = (adminRoles: readonly string[] = access.admin) =>
  definePagedQueryHandler({
    name: "user-session:list",
    schema: z.object({
      limit: z.number().int().nonnegative().max(MAX_LIST_LIMIT).optional(),
      sort: z.string().optional(),
      sortDirection: z.enum(["asc", "desc"]).optional(),
    }),
    access: { roles: adminRoles },
    liveSources: [USER_SESSION_SOURCE],
    description:
      "Lists every session in the active tenant, live and revoked, sortable by id, user, creation, expiry or revocation, for an admin auditing who is signed in.",
    outputSchema: z.object({
      rows: z.array(
        z.object({
          id: z.string(),
          userId: z.string(),
          createdAt: z.unknown(),
          expiresAt: z.unknown(),
          revokedAt: z.unknown(),
          ip: z.string().nullable(),
          userAgent: z.string().nullable(),
          device: parsedDeviceSchema,
          deviceLabel: z.string().nullable(),
        }),
      ),
      nextCursor: z.string().nullable(),
    }),
    handler: async (query, ctx) => {
      const requestedSort = query.payload.sort;
      const sortColumn: SortableColumn =
        requestedSort !== undefined && isSortableColumn(requestedSort)
          ? requestedSort
          : "createdAt";
      const rows = await selectMany<{
        id: string;
        userId: string;
        createdAt: unknown;
        expiresAt: unknown;
        revokedAt: unknown;
        ip: string | null;
        userAgent: string | null;
      }>(ctx.db, userSessionTable, undefined, {
        // `id` as a tie-breaker keeps row order (and, with `limit` set, row
        // selection) deterministic across identical requests — sortColumn
        // alone isn't unique (e.g. many NULL revokedAt, or equal timestamps).
        orderBy:
          sortColumn === "id"
            ? { col: "id", direction: query.payload.sortDirection ?? "desc" }
            : [
                { col: sortColumn, direction: query.payload.sortDirection ?? "desc" },
                { col: "id", direction: "asc" },
              ],
        ...(query.payload.limit !== undefined && { limit: query.payload.limit }),
      });
      const decryptedRows = await mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, async (r) => {
        const userAgent = r.userAgent
          ? await decryptStoredPii(r.userAgent, "userAgent", "sessions:list")
          : r.userAgent;
        const device = parseUserAgent(userAgent);
        return {
          id: r.id,
          userId: r.userId,
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
          revokedAt: r.revokedAt,
          ip: r.ip ? await decryptStoredPii(r.ip, "ip", "sessions:list") : r.ip,
          userAgent,
          device,
          deviceLabel: formatDeviceLabel(device),
        };
      });
      return { rows: decryptedRows, nextCursor: null };
    },
  });
