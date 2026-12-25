import { parseRefTarget } from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import {
  detailQnFor,
  errorIsExpectedMiss,
  fieldsFor,
  isRecordWithRows,
  listQnFor,
  personalFieldsOfDetail,
  type ReferenceField,
  type ReferenceLabelsDeps,
  type ReferenceLabelsRegistry,
  referenceLabelFromRecord,
  withoutKeys,
} from "./reference-label-lookup.ts";

export type BatchLabeler = (values: readonly string[]) => Promise<ReadonlyMap<string, string>>;

function groupRowsByRequestedKey(
  rows: readonly unknown[],
  by: string,
  values: readonly string[],
): ReadonlyMap<string, readonly Record<string, unknown>[]> {
  const requested = new Set(values);
  const rowsByKey = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const record = row as Record<string, unknown>;
    const key = record[by];
    if (typeof key !== "string" || !requested.has(key)) continue;
    rowsByKey.set(key, [...(rowsByKey.get(key) ?? []), record]);
  }
  return rowsByKey;
}

function labelsOfUniqueMatches(
  rowsByKey: ReadonlyMap<string, readonly Record<string, unknown>[]>,
  complete: boolean,
  fields: readonly string[] | undefined,
  personalFields: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  if (!complete) return labels;
  for (const [key, matches] of rowsByKey) {
    const [match] = matches;
    if (match === undefined || matches.length !== 1) continue;
    const label = referenceLabelFromRecord(withoutKeys(match, personalFields), fields);
    if (label !== undefined) labels.set(key, label);
  }
  return labels;
}

// One list query for all values of a `multiple` field instead of one per value. Rows only count when
// their key equals a requested value: a field the list cannot filter returns unrelated rows.
async function readLabelsBatch(
  deps: ReferenceLabelsDeps,
  listQn: string,
  by: string,
  values: readonly string[],
  fields: readonly string[] | undefined,
  personalFields: ReadonlySet<string>,
): Promise<ReadonlyMap<string, string>> {
  const labels = new Map<string, string>();
  const limit = values.length * 2;
  try {
    const result = await deps.dispatcher.query(
      listQn,
      { filters: [{ field: by, op: "in", value: values }], limit },
      deps.user,
    );
    const rows = isRecordWithRows(result) ? result.rows : [];
    const rowsByKey = groupRowsByRequestedKey(rows, by, values);
    // A full page may have cut off further rows with the same business key, so such a key stays unlabeled.
    const complete = by === "id" || rows.length < limit;
    for (const [key, label] of labelsOfUniqueMatches(rowsByKey, complete, fields, personalFields)) {
      labels.set(key, label);
    }
  } catch (error) {
    if (!errorIsExpectedMiss(error)) {
      deps.log?.warn("[ai-agent] reference label lookup failed", {
        listQn,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  return labels;
}

function canonicalAccess(access: unknown): string {
  if (typeof access === "object" && access !== null && "roles" in access) {
    const { roles } = access;
    if (Array.isArray(roles))
      return JSON.stringify({ ...access, roles: roles.map(String).sort(compareByCodepoint) });
  }
  return JSON.stringify(access ?? null);
}

function accessOf(registry: ReferenceLabelsRegistry, qn: string): unknown {
  const handler = registry.getAllQueryHandlers().get(qn);
  return typeof handler === "object" && handler !== null && "access" in handler
    ? handler.access
    : undefined;
}

// An id lookup through the list query is only the same read as the detail query when both grant it
// to the same callers; otherwise a record the detail query hides could surface in a label.
function listReadsLikeDetail(
  registry: ReferenceLabelsRegistry,
  target: { readonly featureName: string; readonly entityName: string },
  listQn: string,
): boolean {
  const detailQn = detailQnFor(registry, target.featureName, target.entityName);
  if (detailQn === undefined) return false;
  return (
    canonicalAccess(accessOf(registry, listQn)) === canonicalAccess(accessOf(registry, detailQn))
  );
}

export function batchLabelerFor(
  deps: ReferenceLabelsDeps,
  handlerFeature: string,
  field: ReferenceField,
): BatchLabeler | undefined {
  const target = parseRefTarget(field.reference, handlerFeature);
  const listQn = listQnFor(deps.registry, target.featureName, target.entityName);
  if (listQn === undefined) return undefined;
  if (field.by === undefined && !listReadsLikeDetail(deps.registry, target, listQn)) {
    return undefined;
  }
  const fields = fieldsFor(deps.labelFields, target);
  const personalFields = personalFieldsOfDetail(deps.registry, listQn);
  const by = field.by ?? "id";
  return (values) => readLabelsBatch(deps, listQn, by, values, fields, personalFields);
}
