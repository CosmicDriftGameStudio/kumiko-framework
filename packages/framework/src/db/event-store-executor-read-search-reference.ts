import { escapeLikePattern } from "../crypto/ciphertext-pattern.ts";
import { buildOwnershipClause, normalizeAccessEntry } from "../engine/ownership.ts";
import { LIST_ROW_META_REFERENCES } from "../ui-types/list-row-meta.ts";
import { hasSearchablePlaintext, isSensitiveLabelField } from "./entity-field-encryption.ts";
import { bindPlaceholders } from "./event-store-executor-read-filter.ts";
import {
  isSoftDeletedTargetHidden,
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

// Above this many target-row matches, drop the reference clause
// entirely instead of truncating: an arbitrary 200-row slice of "which
// targets match" would silently hide rows a full-cardinality match would
// have found. Native text search on the entity's own fields still applies.
const MAX_REFERENCE_SEARCH_IDS = 200;

type ReferenceSearchDescriptor = {
  readonly ownColumn: string;
  readonly targetEntityName: string;
  readonly labelField: string;
};

// Registry-declared `searchable` reference fields, plus the implicit
// tenantId→tenant.name row-meta reference.
function collectReferenceSearchDescriptors(
  { table, db }: WiredSearchRequest,
  referenceSearch: NonNullable<ReferenceSearchOption>,
): readonly ReferenceSearchDescriptor[] {
  const declared = referenceSearch.fields.map((f) => ({
    ownColumn: f.fieldName,
    targetEntityName: f.targetEntityName,
    labelField: f.labelField,
  }));
  // In "tenant" mode the outer tenant filter already pins tenantId to one of exactly two
  // values, so a by-name lookup there can never narrow it further.
  const rowMeta = Object.entries(LIST_ROW_META_REFERENCES)
    .filter(([ownColumn]) => table[ownColumn] !== undefined)
    .filter(([ownColumn]) => !(ownColumn === "tenantId" && db.mode === "tenant"))
    .map(([ownColumn, ref]) => ({
      ownColumn,
      targetEntityName: ref.refEntity,
      labelField: ref.refLabelField,
    }));
  return [...declared, ...rowMeta];
}

async function matchLabelByIlike(
  labelField: string,
  target: SearchTarget,
  request: WiredSearchRequest,
): Promise<readonly string[] | undefined> {
  // The label must not leak through match counts: a viewer who cannot read the
  // target row or its label field would otherwise probe names by searching.
  const labelAccess = buildOwnershipClause(
    request.user,
    normalizeAccessEntry(target.entity.fields[labelField]?.access?.read),
    target.table,
  );
  if (labelAccess.kind !== "pass") return undefined;
  const ownership = searchTargetOwnership(target, request);
  if (ownership.kind === "empty") return undefined;

  const labelColumn = quoteIdent(physicalColumnName(target.table, labelField));
  // ::text cast covers a non-text labelField (e.g. a number/select column
  // used as label) — Postgres has no ILIKE for those types otherwise.
  const rows = await selectScopedTargetRows<{ id: string }>(target, request.db, ownership, {
    select: `"id"`,
    where: `(${labelColumn})::text ILIKE $1`,
    params: [`%${escapeLikePattern(request.searchTerm)}%`],
    suffix: ` LIMIT ${MAX_REFERENCE_SEARCH_IDS + 1}`,
  });
  if (rows.length > MAX_REFERENCE_SEARCH_IDS) return undefined;
  return rows.map((r) => r.id);
}

// The target's index is tenant-wide, not per-viewer, so candidate ids get re-checked
// against the target entity's own read access.
async function matchLabelBySearchIndex(
  targetEntityName: string,
  target: SearchTarget,
  request: WiredSearchRequest,
): Promise<readonly string[] | undefined> {
  const results = await request.searchAdapter.search(
    searchIndexTenantOf(target.entity, request.user),
    request.searchTerm,
    { filterType: targetEntityName, limit: MAX_REFERENCE_SEARCH_IDS + 1 },
  );
  if (results.length === 0 || results.length > MAX_REFERENCE_SEARCH_IDS) return undefined;

  const ownership = searchTargetOwnership(target, request);
  if (ownership.kind === "empty") return undefined;

  const candidateIds = results.map((r) => String(r.entityId));
  // The index is only trusted to name candidates: a stale or foreign-tenant document must
  // never become a filter value, so tenant-scoped and soft-deletable targets are re-read from the DB.
  const tenantScoped = target.table["tenantId"] !== undefined && request.db.mode === "tenant";
  const trustsIndex =
    ownership.kind === "pass" &&
    !tenantScoped &&
    !isSoftDeletedTargetHidden(target.entity, target.table);
  if (trustsIndex) return candidateIds;

  const params: unknown[] = [];
  const rows = await selectScopedTargetRows<{ id: string }>(target, request.db, ownership, {
    select: `"id"`,
    where: `"id" IN (${bindPlaceholders(params, candidateIds)})`,
    params,
  });
  return rows.map((r) => r.id);
}

async function resolveReferenceMatch(
  descriptor: ReferenceSearchDescriptor,
  referenceSearch: NonNullable<ReferenceSearchOption>,
  request: WiredSearchRequest,
): Promise<ReferenceMatch | undefined> {
  const { ownColumn, targetEntityName, labelField } = descriptor;
  // Unknown entity or label field: the boot-validator should have caught it; fail open
  // (no clause) rather than 500 the request.
  const entity = referenceSearch.resolveEntity(targetEntityName);
  if (entity?.fields[labelField] === undefined) return undefined;
  const target = searchTargetOf(targetEntityName, entity, referenceSearch);

  let ids: readonly string[] | undefined;
  if (!isSensitiveLabelField(entity, labelField)) {
    ids = await matchLabelByIlike(labelField, target, request);
  } else if (hasSearchablePlaintext(entity, labelField)) {
    // Without searchable plaintext there is nothing to match; boot rejects that, this is
    // defense-in-depth for a target entity resolved only at runtime.
    ids = await matchLabelBySearchIndex(targetEntityName, target, request);
  }
  return ids === undefined || ids.length === 0 ? undefined : { ownColumn, ids };
}

// A searchable reference field whose target row's labelField matches the search term
// counts as a hit on this entity, not just a raw text-field hit.
export async function resolveReferenceSearchMatches(
  request: WiredSearchRequest,
): Promise<readonly ReferenceMatch[]> {
  const { referenceSearch } = request;
  if (!referenceSearch) return [];
  // A caller who cannot read the reference column itself must not be able
  // to infer its value by matching the target's label — same probe
  // surface as filtering/sorting on it directly.
  const descriptors = collectReferenceSearchDescriptors(request, referenceSearch).filter(
    (d) => request.fieldReadClause(d.ownColumn).kind === "pass",
  );
  const matches = await Promise.all(
    descriptors.map((d) => resolveReferenceMatch(d, referenceSearch, request)),
  );
  return matches.filter((m): m is ReferenceMatch => m !== undefined);
}
