import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  buildOwnershipClause,
  normalizeAccessEntry,
  type OwnershipClause,
} from "../engine/ownership.ts";
import type { SessionUser } from "../engine/types/index.ts";
import type { Table } from "./event-store-executor-context.ts";
import { bindPlaceholders } from "./event-store-executor-read-filter.ts";
import {
  MAX_SEARCH_CANDIDATE_IDS,
  type ReferenceMatch,
  type ReferenceSearchOption,
  type SearchTarget,
  searchIndexTenantOf,
  searchTargetOf,
  searchTargetOwnership,
  selectScopedTargetRows,
  type WiredSearchRequest,
} from "./event-store-executor-read-search-target.ts";
import { quoteIdent } from "./sql-identifier.ts";
import { physicalColumnName } from "./table-builder.ts";

type ChildRelationSearch = NonNullable<
  NonNullable<ReferenceSearchOption>["childRelations"]
>[number];

function areChildSearchFieldsReadable(
  relation: ChildRelationSearch,
  child: EntityDefinition,
  childTable: Table,
  user: SessionUser,
): boolean {
  return relation.searchableFields.every((searchableField) => {
    // Embedded entries are named "parent_sub"; the access lives on the parent field.
    const fieldName =
      searchableField in child.fields ? searchableField : searchableField.split("_")[0];
    const field = fieldName === undefined ? undefined : child.fields[fieldName];
    if (field === undefined) return false;
    const access = normalizeAccessEntry(field.access?.read);
    return buildOwnershipClause(user, access, childTable).kind === "pass";
  });
}

// The child table may only be searched through a child entity whose detail handler admits
// the viewer, with searchable fields they may all read and rows they could open; otherwise
// searching would probe values they cannot see.
function openChildTarget(
  relation: ChildRelationSearch,
  request: WiredSearchRequest,
): { target: SearchTarget; ownership: Exclude<OwnershipClause, { kind: "empty" }> } | undefined {
  const { referenceSearch, user } = request;
  const child = referenceSearch?.resolveEntity(relation.childEntityName);
  if (child === undefined || relation.searchableFields.length === 0) return undefined;
  if (request.parentVisibility?.canReadEntity?.(relation.childEntityName) !== true) {
    return undefined;
  }
  const target = searchTargetOf(relation.childEntityName, child, referenceSearch);
  if (!areChildSearchFieldsReadable(relation, child, target.table, user)) return undefined;
  const ownership = searchTargetOwnership(target, request);
  return ownership.kind === "empty" ? undefined : { target, ownership };
}

type ChildOutcome = { readonly match: ReferenceMatch | undefined; readonly truncated: boolean };

// A parent matches when a child row matches the term. The index only names candidates;
// tenant scope, soft delete and ownership are re-checked against the child table.
async function resolveChildMatch(
  relation: ChildRelationSearch,
  request: WiredSearchRequest,
): Promise<ChildOutcome> {
  const open = openChildTarget(relation, request);
  if (open === undefined) return { match: undefined, truncated: false };
  const { target, ownership } = open;
  const results = await request.searchAdapter.search(
    searchIndexTenantOf(target.entity, request.user),
    request.searchTerm,
    { filterType: relation.childEntityName, limit: MAX_SEARCH_CANDIDATE_IDS },
  );
  if (results.length === 0) return { match: undefined, truncated: false };

  const params: unknown[] = [];
  const candidateIds = results.map((r) => String(r.entityId));
  const foreignKey = quoteIdent(physicalColumnName(target.table, relation.foreignKey));
  const rows = await selectScopedTargetRows<{ parentId: string | null }>(
    target,
    request.db,
    ownership,
    {
      select: `DISTINCT ${foreignKey} AS "parentId"`,
      where: `"id" IN (${bindPlaceholders(params, candidateIds)})`,
      params,
      hideSoftDeleted: true,
    },
  );
  const ids = rows.flatMap((row) => (row.parentId === null ? [] : [String(row.parentId)]));
  return {
    match: ids.length === 0 ? undefined : { ownColumn: "id", ids },
    truncated: results.length >= MAX_SEARCH_CANDIDATE_IDS,
  };
}

export async function resolveChildSearchMatches(
  request: WiredSearchRequest,
): Promise<{ readonly matches: readonly ReferenceMatch[]; readonly truncated: boolean }> {
  const relations = request.referenceSearch?.childRelations ?? [];
  const outcomes = await Promise.all(
    relations.map((relation) => resolveChildMatch(relation, request)),
  );
  return {
    matches: outcomes.flatMap((o) => o.match ?? []),
    truncated: outcomes.some((o) => o.truncated),
  };
}
