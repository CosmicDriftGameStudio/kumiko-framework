import { UnprocessableError } from "../errors/index.ts";
import { bindPlaceholders, type ListWhere } from "./event-store-executor-read-filter.ts";
import { resolveChildSearchMatches } from "./event-store-executor-read-search-child.ts";
import { resolveReferenceSearchMatches } from "./event-store-executor-read-search-reference.ts";
import {
  type ListSearchRequest,
  MAX_SEARCH_CANDIDATE_IDS,
} from "./event-store-executor-read-search-target.ts";

export type ListSearchOutcome =
  { readonly kind: "noMatches" } | { readonly kind: "applied"; readonly searchTruncated: boolean };

// Narrows the list to rows matching the term on their own text, a referenced label or a child.
export async function applyListSearch(
  request: ListSearchRequest,
  where: ListWhere,
): Promise<ListSearchOutcome> {
  const { searchAdapter } = request;
  // A search term with no adapter wired must fail loud, not
  // silently return the unfiltered list dressed up as a search result.
  if (!searchAdapter) {
    throw new UnprocessableError("search_adapter_not_wired", {
      details: {
        entity: request.entityName,
        hint: "Wire a SearchAdapter for this entity, or remove `searchable` from the field/screen.",
      },
    });
  }
  // Same choke-point as writes/index: systemStream docs live under
  // SYSTEM_TENANT_ID; everything else under the session tenant — db.mode
  // must not invent a second predicate.
  const searchTenantId = request.streamTenantFor(request.user);
  const results = await searchAdapter.search(searchTenantId, request.searchTerm, {
    filterType: request.entityName,
    limit: MAX_SEARCH_CANDIDATE_IDS,
  });
  const wired = { ...request, searchAdapter };
  const childSearch = await resolveChildSearchMatches(wired);
  const matches = [
    ...(results.length > 0 ? [{ ownColumn: "id", ids: results.map((r) => r.entityId) }] : []),
    ...(await resolveReferenceSearchMatches(wired)),
    ...childSearch.matches,
  ];
  if (matches.length === 0) return { kind: "noMatches" };

  const anyMatch = matches
    .map((m) => `${where.colSql(m.ownColumn)} IN (${bindPlaceholders(where.params, m.ids)})`)
    .join(" OR ");
  // Parenthesized as one whereSql entry — whereSql is joined with " AND ", an
  // unparenthesized OR would leak past the tenant filter that follows.
  where.whereSql.push(`(${anyMatch})`);
  return {
    kind: "applied",
    searchTruncated: results.length >= MAX_SEARCH_CANDIDATE_IDS || childSearch.truncated,
  };
}
