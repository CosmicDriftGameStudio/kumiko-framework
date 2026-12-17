import { parseRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { LiveEvent } from "../sse/live-events.tsx";
import { toKebab } from "./qn.ts";

type Row = Readonly<Record<string, unknown>>;

/** A column of a list that holds the id (or ids) of a record of another entity. */
export type ReferenceLink = { readonly field: string; readonly entity: string };

export const NO_REFERENCE_LINKS: readonly ReferenceLink[] = [];

function linkOf(field: string, target: unknown, featureName: string): ReferenceLink | undefined {
  if (typeof target !== "string") return undefined;
  return { field, entity: parseRefTarget(target, featureName).entityName };
}

/** Reference fields of an entity definition: the records whose names the list rows carry in `_refs`. */
export function referenceLinksOfFields(
  fields: Readonly<Record<string, unknown>>,
  featureName: string,
): readonly ReferenceLink[] {
  const links: ReferenceLink[] = [];
  for (const [field, definition] of Object.entries(fields)) {
    if (!isPlainObject(definition) || definition["type"] !== "reference") continue;
    const link = linkOf(field, definition["entity"], featureName);
    if (link !== undefined) links.push(link);
  }
  return links;
}

/** Columns that declare a `refEntity` (projection and related lists have no entity fields to read). */
export function referenceLinksOfColumns(
  columns: readonly unknown[],
  featureName: string,
): readonly ReferenceLink[] {
  const links: ReferenceLink[] = [];
  for (const column of columns) {
    if (!isPlainObject(column) || typeof column["field"] !== "string") continue;
    const link = linkOf(column["field"], column["refEntity"], featureName);
    if (link !== undefined) links.push(link);
  }
  return links;
}

/** Entity names as live events carry them (as declared and kebab-cased). */
export function referenceEntityNames(links: readonly ReferenceLink[]): readonly string[] {
  const names = new Set<string>();
  for (const { entity } of links) {
    names.add(entity);
    names.add(toKebab(entity));
  }
  return [...names].sort(compareByCodepoint);
}

function idsOfEvent(event: LiveEvent): readonly string[] | undefined {
  const { id, ids } = event.data;
  return id === undefined ? ids : [id];
}

function refersTo(row: Row, field: string, ids: ReadonlySet<string>): boolean {
  const value = row[field];
  const values = Array.isArray(value) ? value : [value];
  return values.some((entry) => typeof entry === "string" && ids.has(entry));
}

export type JudgedEvents = {
  /** Events the list judges as before: its own entity, foreign ones, and signals without ids. */
  readonly rest: readonly LiveEvent[];
  /** Shown rows that refer to a record a signal named: their row data (names) may be out of date. */
  readonly referencingRowIds: readonly string[];
};

/**
 * A signal of a linked entity matters only when a shown row refers to a record it names; all other
 * ones are dropped without a request. A signal without ids cannot be judged and stays for the comparison.
 */
export function judgeReferenceEvents(args: {
  readonly events: readonly LiveEvent[];
  readonly links: readonly ReferenceLink[];
  readonly ownEntityNames: ReadonlySet<string>;
  readonly rows: readonly Row[];
}): JudgedEvents {
  const { events, links, ownEntityNames, rows } = args;
  const referencing = new Set<string>();
  const rest: LiveEvent[] = [];
  for (const event of events) {
    const { aggregateType } = event.data;
    const linkedFields = links.filter(
      (link) => link.entity === aggregateType || toKebab(link.entity) === aggregateType,
    );
    const ids = idsOfEvent(event);
    if (ownEntityNames.has(aggregateType) || linkedFields.length === 0 || ids === undefined) {
      rest.push(event);
    }
    if (linkedFields.length === 0 || ids === undefined) continue;
    const named = new Set(ids);
    for (const row of rows) {
      const hit = linkedFields.some((link) => refersTo(row, link.field, named));
      if (hit && typeof row["id"] === "string") referencing.add(row["id"]);
    }
  }
  return { rest, referencingRowIds: [...referencing] };
}
