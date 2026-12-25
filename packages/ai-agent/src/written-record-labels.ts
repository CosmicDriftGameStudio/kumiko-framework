import { toKebab } from "@cosmicdrift/kumiko-framework/engine";
import {
  detailQnForEntityName,
  fieldsFor,
  personalFieldsOf,
  personalFieldsOfDetail,
  type ReferenceLabelsDeps,
  type ReferenceLabelsRegistry,
  readLabel,
} from "./reference-label-lookup.ts";
import {
  LABEL_FIELDS,
  type WrittenRecordRef,
  type WrittenRecordsRegistry,
} from "./written-records.ts";

export type WrittenRecordLabelsRegistry = ReferenceLabelsRegistry &
  WrittenRecordsRegistry & {
    getAllScreens(): ReadonlyMap<string, object>;
  };

export type WrittenRecordLabelsDeps = Omit<ReferenceLabelsDeps, "registry"> & {
  readonly registry: WrittenRecordLabelsRegistry;
};

/** A written record the model may name; `linked` ones open on a client screen, `named` ones have none. */
export type NamedWrittenRecord = {
  readonly kind: "linked" | "named";
  readonly entity: string;
  readonly id: string;
  readonly label: string;
};

export type WrittenRecordsSummary = {
  readonly named: readonly NamedWrittenRecord[];
  /** Records without a readable name, counted per entity; the model never gets their ids. */
  readonly unnamedCounts: readonly { readonly entity: string; readonly count: number }[];
};

export const NO_WRITTEN_RECORDS: WrittenRecordsSummary = { named: [], unnamedCounts: [] };

// The client opens a record link only through the screen that declares `detailFor` for the entity.
// Kebab-normalized like the detail-query lookup: a written ref may carry the camelCase spelling.
function hasDetailScreen(registry: WrittenRecordLabelsRegistry, entity: string): boolean {
  const wanted = toKebab(entity);
  for (const screen of registry.getAllScreens().values()) {
    if (
      "detailFor" in screen &&
      typeof screen.detailFor === "string" &&
      toKebab(screen.detailFor) === wanted
    ) {
      return true;
    }
  }
  return false;
}

// The write result's name is taken from `name`/`title`/`label` unfiltered, so it only stands in for an
// unreadable record when none of those fields is personal data of the entity.
function writeResultLabel(
  registry: WrittenRecordLabelsRegistry,
  record: WrittenRecordRef,
): string | undefined {
  const personalFields = personalFieldsOf(registry.getEntity(toKebab(record.entity)));
  return LABEL_FIELDS.some((field) => personalFields.has(field)) ? undefined : record.dataLabel;
}

/** The record's name read as the caller, else the name its own write result carried (never a personal field). */
export async function writtenRecordLabel(
  deps: WrittenRecordLabelsDeps,
  record: WrittenRecordRef,
): Promise<string | undefined> {
  if (record.declaredLabel !== undefined) return record.declaredLabel;
  const fallback = writeResultLabel(deps.registry, record);
  const found = detailQnForEntityName(deps.registry, record.entity);
  if (found === undefined) return fallback;
  const fields = fieldsFor(deps.labelFields, {
    featureName: found.featureName,
    entityName: record.entity,
  });
  const personalFields = personalFieldsOfDetail(deps.registry, found.detailQn);
  return (await readLabel(deps, found.detailQn, record.id, fields, personalFields)) ?? fallback;
}

/** Reads each record's name as the caller, so a record they cannot read stays nameless instead of leaking an id. */
export async function resolveWrittenRecords(
  deps: WrittenRecordLabelsDeps,
  records: readonly WrittenRecordRef[],
): Promise<WrittenRecordsSummary> {
  const labels = await Promise.all(records.map((record) => writtenRecordLabel(deps, record)));
  const named: NamedWrittenRecord[] = [];
  const unnamed = new Map<string, number>();
  for (const [index, record] of records.entries()) {
    const label = labels[index];
    if (label === undefined) {
      unnamed.set(record.entity, (unnamed.get(record.entity) ?? 0) + 1);
    } else {
      named.push({
        kind: hasDetailScreen(deps.registry, record.entity) ? "linked" : "named",
        entity: record.entity,
        id: record.id,
        label,
      });
    }
  }
  return {
    named,
    unnamedCounts: [...unnamed].map(([entity, count]) => ({ entity, count })),
  };
}

export function linkedRecordKeys(summary: WrittenRecordsSummary): ReadonlySet<string> {
  return new Set(
    summary.named
      .filter((record) => record.kind === "linked")
      .map((record) => `${record.entity}/${record.id}`),
  );
}
