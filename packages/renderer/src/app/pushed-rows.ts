import { versionOf } from "../hooks/row-comparison.ts";
import type { LiveEvent } from "../sse/live-events.tsx";
import { toKebab } from "./qn.ts";
import type { Row } from "./row-replacements.ts";

type Payload = Readonly<Record<string, unknown>>;

type PushedRows = { readonly rows: readonly Row[]; readonly remainingIds: readonly string[] };

/**
 * Loaded changed rows the server already sent along. A row counts only when it still belongs to the
 * shown list (same value in every filtered and sorted column) and carries every requested column;
 * all other ids stay with the request.
 */
export function takePushedRows(
  list: { readonly payload: Payload; readonly queryType: string; readonly rows: readonly Row[] },
  entityName: string,
  events: readonly LiveEvent[],
  ids: readonly string[],
): PushedRows {
  const columns = membershipFields(list.payload);
  if (
    columns === null ||
    !payloadAllowsPushedRows(list.payload) ||
    !isOwnEntityList(list.queryType, entityName)
  ) {
    return { rows: [], remainingIds: ids };
  }
  const requested = Array.isArray(list.payload["fields"]) ? list.payload["fields"] : [];
  const shownById = new Map(list.rows.map((row) => [row["id"], row]));
  const usableRow = (id: string): Row | undefined => {
    const pushed = pushedRowOf(events, id);
    const shown = shownById.get(id);
    if (pushed === undefined || shown === undefined) return undefined;
    if (pushed["id"] !== id || versionOf(pushed) === undefined) return undefined;
    if (!requested.every((column) => column in pushed)) return undefined;
    return keepsMembership(shown, pushed, columns) ? pushed : undefined;
  };
  const judged = ids.map((id) => ({ id, row: usableRow(id) }));
  return {
    rows: judged.flatMap(({ row }) => (row === undefined ? [] : [row])),
    remainingIds: judged.filter(({ row }) => row === undefined).map(({ id }) => id),
  };
}

// Payload keys that only narrow by `filters`, order the rows or page through them. Anything else
// (search, a named or screen filter, trash view, ...) selects rows by a rule the pushed row cannot be judged against.
const PUSHABLE_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
  "filters",
  "sort",
  "sortDirection",
  "limit",
  "offset",
  "cursor",
  "totalCount",
  "fields",
  "includeDeleted",
  "onlyDeleted",
]);

function payloadAllowsPushedRows(payload: Payload): boolean {
  if (payload["includeDeleted"] === true || payload["onlyDeleted"] === true) return false;
  // An explicitly undefined key narrows nothing and is not sent.
  const setKeys = Object.keys(payload).filter((key) => payload[key] !== undefined);
  if (!setKeys.every((key) => PUSHABLE_PAYLOAD_KEYS.has(key))) return false;
  const { fields } = payload;
  return fields === undefined || (Array.isArray(fields) && fields.every(isString));
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

// The server pushes rows of the entity's own generated list query only.
const isOwnEntityList = (queryType: string, entityName: string): boolean =>
  queryType.endsWith(`:query:${toKebab(entityName)}:list`);

/** Columns whose value decides whether a row is listed and where; null when a rule cannot be judged from columns. */
function membershipFields(payload: Payload): readonly string[] | null {
  const { filters, sort } = payload;
  if (filters !== undefined && !Array.isArray(filters)) return null;
  const filtered = (filters ?? []).map((filter) =>
    typeof filter === "object" && filter !== null ? filter["field"] : undefined,
  );
  if (!filtered.every(isString)) return null;
  return [...new Set([...filtered, ...(typeof sort === "string" ? [sort] : [])])];
}

function keepsMembership(shown: Row, pushed: Row, columns: readonly string[]): boolean {
  return columns.every(
    (column) =>
      column in shown &&
      column in pushed &&
      JSON.stringify(shown[column]) === JSON.stringify(pushed[column]),
  );
}

function pushedRowOf(events: readonly LiveEvent[], id: string): Row | undefined {
  const newest = events
    .filter((event) => event.data.id === id || event.data.ids?.includes(id) === true)
    .at(-1);
  return newest?.data.row;
}
