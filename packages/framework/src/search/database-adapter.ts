import type { DbConnection } from "../db/connection.ts";
import { holdsCiphertextOrSecret } from "../db/entity-field-encryption.ts";
import {
  searchTargetOf,
  selectScopedTargetRows,
} from "../db/event-store-executor-read-search-target.ts";
import { quoteIdent } from "../db/sql-identifier.ts";
import { physicalColumnName } from "../db/table-builder.ts";
import { createTenantDb } from "../db/tenant-db.ts";
import type { Registry } from "../engine/types/index.ts";
import type { SearchAdapter } from "./types.ts";

const DEFAULT_LIMIT = 1000;

/**
 * Search without a search server: a substring match on the read tables, limited to the searchable
 * text fields stored as plaintext and to rows of the asking tenant. Encrypted and personal fields
 * are never matched; apps that need those use Meilisearch.
 */
export function createDatabaseSearchAdapter({
  db,
  registry,
}: {
  readonly db: DbConnection;
  readonly registry: Registry;
}): SearchAdapter {
  return {
    // The tables are the index: nothing to configure, write or remove.
    async configure() {},
    async index() {},
    async remove() {},
    async search(tenantId, query, options) {
      const entityName = options?.filterType;
      const term = query.trim();
      if (entityName === undefined || term === "") return [];
      const entity = registry.getEntity(entityName);
      if (entity === undefined) return [];
      const target = searchTargetOf(entityName, entity, undefined);
      if (target.table["tenantId"] === undefined) return [];
      const columns = registry
        .getSearchableFields(entityName)
        .filter((field) => {
          const type = entity.fields[field]?.type;
          return (
            (type === "text" || type === "longText") && !holdsCiphertextOrSecret(entity, field)
          );
        })
        .map((field) => quoteIdent(physicalColumnName(target.table, field)));
      if (columns.length === 0) return [];
      // ponytail: unindexed ILIKE scan of one tenant's rows; large tables want Meilisearch.
      const matches = columns.map((column) => `${column} ILIKE $2`).join(" OR ");
      const rows = await selectScopedTargetRows<{ readonly id: string | number }>(
        target,
        createTenantDb({ db, tenantId }),
        { kind: "pass" },
        {
          select: '"id"',
          where: `${quoteIdent(physicalColumnName(target.table, "tenantId"))} = $1 AND (${matches})`,
          params: [tenantId, `%${term.replace(/[\\%_]/g, "\\$&")}%`],
          suffix: ` LIMIT ${Math.max(0, Math.trunc(options?.limit ?? DEFAULT_LIMIT))}`,
        },
      );
      return rows.map((row) => ({ entityType: entityName, entityId: row.id }));
    },
  };
}
