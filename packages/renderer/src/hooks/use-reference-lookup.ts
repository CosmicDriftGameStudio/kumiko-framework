// Renderer-side eager load for reference fields.
//
// Each reference column of a list calls `<feature>:query:
// <refEntity>:list` for the ids on screen (in chunks of 200), builds a
// Map<uuid, displayValue>, and the renderer uses it as the cell display renderer.
//
// Strategy trade-offs:
//   - Server-side Drizzle joins would be more efficient (one query instead
//     of N+1) but would have to extend the executor API with lookupTables.
//     The renderer-side path wins for the MVP.
//   - A source that ignores both by-id inputs still answers its first 200 rows,
//     so later ids fall back to the raw id (or "Unknown" for opt-in entities
//     once the lookup is complete).

import {
  REFERENCE_LOOKUP_SOURCES,
  SYSTEM_REFERENCE_LABELS,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { isUuid } from "@cosmicdrift/kumiko-types/identifiers";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { useMemo } from "react";
import { toKebab } from "../app/qn.ts";
import { referenceLabelText } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { REFERENCE_LIST_LOOKUP_LIMIT } from "./reference-limits.ts";
import { useQuery } from "./use-query.ts";

export type ReferenceLookupMap = ReadonlyMap<string, string>;

/** Where a reference target's label rows come from: the central override for
 *  that `feature:entity` if one exists, else the entity-convention list
 *  handler plus the caller's own label field. */
export function referenceLookupSource(
  refFeature: string,
  refEntity: string,
  labelField: string,
): { readonly queryQn: string; readonly labelKey: string } {
  const override = REFERENCE_LOOKUP_SOURCES[`${refFeature}:${refEntity}`];
  if (override !== undefined) return override;
  return {
    queryQn: `${toKebab(refFeature)}:query:${toKebab(refEntity)}:list`,
    labelKey: labelField,
  };
}

// Where a reference field's option rows come from, and which of their keys
// holds the display text — the entity's own list handler plus `refLabelField`
// by default, or an author-supplied handler whose rows carry `label`,
// for targets with no readable column of their own.
export function referenceOptionSource(
  field: { readonly refLabelField?: string; readonly refOptionsQuery?: string },
  refFeature: string,
  refEntity: string,
): { readonly queryQn: string; readonly labelKey: string } {
  if (field.refOptionsQuery !== undefined) {
    return { queryQn: field.refOptionsQuery, labelKey: "label" };
  }
  return referenceLookupSource(refFeature, refEntity, field.refLabelField ?? "id");
}

// The server rejects a list `limit` above its hard maximum, which would blank every
// label of a field holding more ids than that; the first page still resolves.
function byIdsLimit(ids: readonly string[], capLimit: number): number {
  return Math.min(Math.max(ids.length, capLimit), REFERENCE_LIST_LOOKUP_LIMIT);
}

// Asks a label source for exactly these rows, so a stored id cannot fall beyond a
// lookup cap: `ids` is the by-id input of directory sources, `filters` that of entity
// list handlers. Both only narrow the caller's own read scope. A hand-written handler
// that knows neither still answers its first `capLimit` rows, as before.
export function referenceRowsByIdsPayload(
  ids: readonly string[],
  capLimit: number,
): Record<string, unknown> {
  return {
    limit: byIdsLimit(ids, capLimit),
    ids,
    filters: [{ field: "id", op: "in", value: ids }],
  };
}

type ReferenceRow = Readonly<Record<string, unknown>>;

// Option rows of a picker plus the stored ones its first page did not carry, so a
// stored value keeps its label without dropping the picker's own order.
export function withUnlistedSelectedRows(
  listedRows: readonly ReferenceRow[],
  selectedRows: readonly ReferenceRow[],
): readonly ReferenceRow[] {
  const listedIds = new Set(listedRows.map((row) => String(row["id"] ?? "")));
  const unlisted = selectedRows.filter((row) => !listedIds.has(String(row["id"] ?? "")));
  return unlisted.length === 0 ? listedRows : [...listedRows, ...unlisted];
}

// An author `refOptionsQuery` takes `{ limit, search? }` for its picker page and `ids`
// for stored values; it knows no list filters.
export function storedReferenceRowsPayload(
  field: { readonly refOptionsQuery?: string },
  ids: readonly string[],
  capLimit: number,
): Record<string, unknown> {
  return field.refOptionsQuery === undefined
    ? referenceRowsByIdsPayload(ids, capLimit)
    : { limit: byIdsLimit(ids, capLimit), ids };
}

// A page with a continuation cursor is only a prefix of the referenced rows,
// so a missing id in it proves nothing about the row's existence.
export function isCompleteRowPage(data: { readonly nextCursor?: string | null } | null): boolean {
  return data !== null && (data.nextCursor ?? null) === null;
}

// The list query already drops a file field the caller may not read, so only a FileRef id
// that came back is linkable.
export function referenceFileIdsOf(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  fileField: string,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const row of rows) {
    const id = row["id"];
    const fileId = row[fileField];
    if (typeof id === "string" && typeof fileId === "string" && isUuid(fileId)) {
      out.set(id, fileId);
    }
  }
  return out;
}

/** Without `ids` the lookup reads the first capped page, as an option source does;
 *  with `ids` it asks for exactly those rows.
 *  `map` holds the resolved labels; while the query loads or has failed an id is
 *  simply not in it. Callers decide the fallback: the raw id, or the "Unknown"
 *  label for entities listed in `UNRESOLVED_REFERENCE_LABEL_KEYS` once the
 *  lookup is complete.
 *  `fileIds` maps a row id to the FileRef in its `fileField`, from the same rows.
 *  `featureName` is the reference's target feature, not the screen's. */
export function useReferenceLookup(
  featureName: string,
  refEntity: string,
  labelField: string,
  ids?: readonly string[],
  fileField?: string,
): {
  readonly map: ReferenceLookupMap;
  readonly fileIds: ReadonlyMap<string, string> | undefined;
  readonly loading: boolean;
  readonly failed: boolean;
  /** False when the lookup page was capped: absent ids may still exist. */
  readonly complete: boolean;
} {
  const { queryQn, labelKey } = referenceLookupSource(featureName, refEntity, labelField);
  const result = useQuery<{
    rows: ReadonlyArray<Record<string, unknown>>;
    nextCursor?: string | null;
  }>(
    queryQn,
    ids === undefined
      ? { limit: REFERENCE_LIST_LOOKUP_LIMIT }
      : referenceRowsByIdsPayload(ids, REFERENCE_LIST_LOOKUP_LIMIT),
    { enabled: ids === undefined || ids.length > 0, live: true, batch: true },
  );
  const translate = useTranslation();
  const systemLabel = SYSTEM_REFERENCE_LABELS[`${featureName}:${refEntity}`];
  const map = useMemo(() => {
    const out = new Map<string, string>();
    for (const row of result.data?.rows ?? []) {
      const id = row["id"];
      if (id === undefined || id === null) continue;
      const idStr = String(id);
      const label = row[labelKey] ?? id;
      out.set(
        idStr,
        label === PII_ERASED_SENTINEL ? translate("kumiko.pii.erased") : referenceLabelText(label),
      );
    }
    // System-scope ids (e.g. SYSTEM_TENANT_ID) never have a backing row, so
    // the bulk lookup above never covers them — inject the label directly.
    if (systemLabel !== undefined) {
      for (const id of [systemLabel.id, ...(systemLabel.aliases ?? [])]) {
        out.set(id, translate(systemLabel.labelKey));
      }
    }
    return out;
  }, [result.data, labelKey, systemLabel, translate]);
  const fileIds = useMemo(
    () =>
      fileField === undefined ? undefined : referenceFileIdsOf(result.data?.rows ?? [], fileField),
    [result.data, fileField],
  );
  return {
    map,
    fileIds,
    loading: result.loading,
    failed: result.error !== null,
    complete: isCompleteRowPage(result.data),
  };
}
