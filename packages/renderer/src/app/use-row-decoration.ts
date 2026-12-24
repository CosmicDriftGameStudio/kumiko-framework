import type { ListRowDecoration } from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { useEffect, useMemo, useRef, useState } from "react";
import { isAccessRefusal } from "../context/query-entry.ts";
import { useQuery } from "../hooks/use-query.ts";

type Row = Readonly<Record<string, unknown>>;
type FieldsById = ReadonlyMap<string, Row>;

const NO_ROWS: readonly Row[] = [];

function rowId(row: Row): string | undefined {
  const id = row["id"];
  return typeof id === "string" ? id : undefined;
}

function decorationFieldsById(answer: unknown): FieldsById {
  const byId = new Map<string, Row>();
  const entries = isPlainObject(answer) ? answer["rows"] : undefined;
  if (!Array.isArray(entries)) return byId;
  for (const entry of entries) {
    if (!isPlainObject(entry)) continue;
    const id = rowId(entry);
    if (id !== undefined) byId.set(id, entry);
  }
  return byId;
}

function applyDecorationFields(rows: readonly Row[], byId: FieldsById): readonly Row[] {
  if (byId.size === 0) return rows;
  return rows.map((row) => {
    const id = rowId(row);
    const fields = id === undefined ? undefined : byId.get(id);
    return fields === undefined ? row : { ...row, ...fields, id: row["id"] };
  });
}

/** Decoration fields win over same-named row fields; the row id is kept. Entries for ids not in `rows` and malformed entries are ignored. */
export function mergeRowDecoration(rows: readonly Row[], answer: unknown): readonly Row[] {
  return applyDecorationFields(rows, decorationFieldsById(answer));
}

type Accumulated = {
  readonly resetKey: string;
  readonly answeredIds: ReadonlySet<string>;
  readonly fieldsById: FieldsById;
  // Ids of the first send in this cycle. The first page passes the query's `ids.max` by
  // definition, so every later send, including a refresh of all loaded rows, stays within it.
  readonly batchSize: number | undefined;
};

function emptyAccumulated(resetKey: string): Accumulated {
  return { resetKey, answeredIds: new Set(), fieldsById: new Map(), batchSize: undefined };
}

function absorbAnswer(
  previous: Accumulated,
  answer: unknown,
  sentIds: readonly string[],
): Accumulated {
  // A sent id the answer no longer contains loses its decoration; ids not asked for keep theirs,
  // so rows do not flicker while a refresh runs batch by batch.
  const fieldsById = new Map(previous.fieldsById);
  for (const id of sentIds) fieldsById.delete(id);
  for (const [id, fields] of decorationFieldsById(answer)) fieldsById.set(id, fields);
  return {
    resetKey: previous.resetKey,
    answeredIds: new Set([...previous.answeredIds, ...sentIds]),
    fieldsById,
    batchSize: previous.batchSize ?? sentIds.length,
  };
}

/** Shows a kept answer for rows without a decoration while the fresh one is on its way. */
function prefillFrom(previous: Accumulated, answer: unknown): Accumulated {
  const missing = [...decorationFieldsById(answer)].filter(([id]) => !previous.fieldsById.has(id));
  if (missing.length === 0) return previous;
  return { ...previous, fieldsById: new Map([...previous.fieldsById, ...missing]) };
}

function isAppendOf(previousIds: readonly string[], ids: readonly string[]): boolean {
  return ids.length > previousIds.length && previousIds.every((id, index) => ids[index] === id);
}

type RowDecorationSignals = {
  readonly trackSwaps?: boolean;
  readonly unshownChanges?: number;
};

/**
 * Sends only ids that have no answer yet, so an infinite list asks once per new page and the
 * answers are kept across calls. `resetKey` drops them (filter or sort changed). A new complete
 * list answer that is not an append (reload after a write) asks for every id again, in batches of
 * the first send's size, because a decoration may count other records. Within one answer a live
 * swap of single rows asks only for the swapped ids (`trackSwaps` off for lists that rebuild
 * their rows every render). A rise of `unshownChanges` asks for every id again: a record that is
 * no row of this list changed, and a decoration may count it. The shown decoration stays until the new answer is in.
 * Loading and a refused query show the plain rows.
 */
export function useRowDecoration(
  decoration: ListRowDecoration | undefined,
  answeredRows: readonly Row[],
  answerToken: unknown,
  resetKey: string,
  { trackSwaps = true, unshownChanges = 0 }: RowDecorationSignals = {},
): readonly Row[] {
  // A query answering the wrong shape is reported by the list body; here it only has to stay readable.
  const rows = Array.isArray(answeredRows) ? answeredRows : NO_ROWS;
  const ids = rows.flatMap((row) => {
    const id = rowId(row);
    return id === undefined ? [] : [id];
  });

  const [stored, setStored] = useState(() => emptyAccumulated(resetKey));
  const accumulated = stored.resetKey === resetKey ? stored : emptyAccumulated(resetKey);
  const idsToSend = ids
    .filter((id) => !accumulated.answeredIds.has(id))
    .slice(0, accumulated.batchSize);
  const enabled = decoration !== undefined && idsToSend.length > 0;
  const { data, error, refetch, answerSeq, answeredAt } = useQuery<unknown>(
    decoration?.query ?? "",
    { ...decoration?.params, ids: idsToSend },
    { enabled, trackAnswers: true },
  );

  const sentIdsRef = useRef(idsToSend);
  const lastRequestFailedRef = useRef(false);
  const refetchRef = useRef(refetch);
  useEffect(() => {
    sentIdsRef.current = idsToSend;
    lastRequestFailedRef.current = error !== null;
    refetchRef.current = refetch;
  });

  const askedKey = idsToSend.join("\n");
  const askRef = useRef({ key: "", seq: 0 });
  useEffect(() => {
    if (askRef.current.key !== askedKey) askRef.current = { key: askedKey, seq: answerSeq };
    if (data === null) return;
    if (answerSeq <= askRef.current.seq) {
      // Without `answeredAt` the data still belongs to the previous ids.
      if (answeredAt === null) return;
      // Taking a kept answer for the fresh one would end the request that brings the fresh one.
      setStored((current) =>
        prefillFrom(current.resetKey === resetKey ? current : emptyAccumulated(resetKey), data),
      );
      return;
    }
    askRef.current = { key: askedKey, seq: answerSeq };
    const sentIds = sentIdsRef.current;
    setStored((current) =>
      absorbAnswer(
        current.resetKey === resetKey ? current : emptyAccumulated(resetKey),
        data,
        sentIds,
      ),
    );
  }, [data, answerSeq, answeredAt, askedKey, resetKey]);

  const decorates = decoration !== undefined;
  const seenUnshownChangesRef = useRef(unshownChanges);
  useEffect(() => {
    if (seenUnshownChangesRef.current === unshownChanges) return;
    seenUnshownChangesRef.current = unshownChanges;
    // skip: nothing is decorated, so nothing counts other records
    if (!decorates) return;
    setStored((current) => ({
      ...(current.resetKey === resetKey ? current : emptyAccumulated(resetKey)),
      answeredIds: new Set(),
    }));
    // A request already on its way may have read the old records.
    if (sentIdsRef.current.length > 0) void refetchRef.current();
  }, [unshownChanges, resetKey, decorates]);

  const previousListRef = useRef<{
    readonly token: unknown;
    readonly ids: readonly string[];
    readonly rowById: ReadonlyMap<string, Row>;
  } | null>(null);
  useEffect(() => {
    const previous = previousListRef.current;
    const rowById = new Map<string, Row>();
    for (const row of rows) {
      const id = rowId(row);
      if (id !== undefined) rowById.set(id, row);
    }
    previousListRef.current = { token: answerToken, ids, rowById };
    // skip: first render has nothing to compare with
    if (previous === null) return;
    if (previous.token !== answerToken) {
      // skip: an appended page asks for its new ids only
      if (isAppendOf(previous.ids, ids)) return;
      // A complete answer may change what a decoration counts about other records, so every id is asked again.
      setStored((current) => ({
        ...(current.resetKey === resetKey ? current : emptyAccumulated(resetKey)),
        answeredIds: new Set(),
      }));
      // Resetting after a failed request leaves the ids to send, and with them the query key, unchanged: nothing would ask again.
      if (lastRequestFailedRef.current) void refetchRef.current();
      return;
    }
    // skip: grouped rows are rebuilt on every render, object identity says nothing there
    if (!trackSwaps) return;
    // Same answer, but a live swap replaced some row objects: only those ids are asked again.
    const swappedIds = ids.filter((id) => {
      const before = previous.rowById.get(id);
      return before !== undefined && before !== rowById.get(id);
    });
    if (swappedIds.length === 0) return;
    setStored((current) => {
      const base = current.resetKey === resetKey ? current : emptyAccumulated(resetKey);
      const answeredIds = new Set(base.answeredIds);
      for (const id of swappedIds) answeredIds.delete(id);
      return { ...base, answeredIds };
    });
  }, [answerToken, ids, rows, resetKey, trackSwaps]);

  const fieldsById = accumulated.fieldsById;
  // Without a connection the list keeps its last rows, so their decoration stays with them.
  const refused = error !== null && error.code !== "network_error";
  // Other failures keep the fields: a retained answer that comes back unchanged does not absorb again.
  const accessRefused = error !== null && isAccessRefusal(error);
  useEffect(() => {
    // A refusal says the old data must not be shown any more, also not after a later network error.
    if (!accessRefused) return;
    setStored((current) =>
      current.fieldsById.size === 0 ? current : { ...current, fieldsById: new Map() },
    );
  }, [accessRefused]);
  const decorated = decoration !== undefined && !refused;
  return useMemo(
    () => (decorated ? applyDecorationFields(rows, fieldsById) : rows),
    [decorated, rows, fieldsById],
  );
}
