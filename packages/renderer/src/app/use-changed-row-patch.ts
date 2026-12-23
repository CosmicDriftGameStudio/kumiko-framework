import { useEffect, useMemo, useRef, useState } from "react";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import type { DispatcherError } from "../headless/index.ts";
import { payloadHasSearchTerm, useLiveEntitiesWithLinks } from "../hooks/live-query-entities.ts";
import { NOTHING_WAITING, type WaitingChanges } from "../hooks/row-comparison.ts";
import { useRefetchEvents } from "../hooks/use-refetch-events.ts";
import {
  NO_REFERENCE_LINKS,
  type ReferenceLink,
  referenceEntityNames,
} from "./list-reference-links.ts";
import {
  type ErrorState,
  hasWork,
  NO_WORK,
  type PendingWork,
  startLivePatching,
  type TotalState,
} from "./live-row-patching.ts";
import { type NewDataState, stillCurrent, waitingOf } from "./row-patch-run.ts";
import {
  applyReplacements,
  NO_REPLACEMENTS,
  pruneReplacements,
  type ReplacementState,
  type Row,
} from "./row-replacements.ts";

export type ChangedRowPatch = {
  readonly rows: readonly Row[];
  /** Changed entries waiting behind the notice; `count` is 0 without one. */
  readonly waiting: WaitingChanges;
  readonly showNewData: () => Promise<void>;
  /** Total of the newest probe answer, until the next complete answer or payload change. */
  readonly total: number | undefined;
  /** The last quiet comparison failed: shown above the rows until one succeeds or a new answer arrives. */
  readonly error: DispatcherError | null;
  /** Rises when records outside the shown rows changed (a part of a shown product). */
  readonly unshownChanges: number;
};

type ChangedRowPatchInput = {
  readonly queryType: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly resetKey: string;
  readonly rows: readonly Row[];
  readonly answerToken: unknown;
  readonly entityName: string | undefined;
  /** Columns that point to records of other entities: renaming such a record changes the shown names. */
  readonly referenceLinks?: readonly ReferenceLink[];
  readonly enabled: boolean;
  readonly infinite: boolean;
  readonly allLoaded: boolean;
  readonly pageLoading: boolean;
  readonly reloadFirstPage: () => Promise<void>;
  readonly reload: () => Promise<void>;
};

/**
 * Live signals of an entity list: swaps the visible rows that changed and leaves everything else
 * standing. A cheap ids probe of the shown range runs when an unloaded entry changed, a sort value
 * of a shown row changed or the notice already stands. The notice counts changed ids, judged again
 * with every batch: a reordering of the same rows adds none, a withdrawn change drops out.
 * `answerToken` changes with every complete answer and clears the notice; `reloadFirstPage` serves
 * the automatic fallbacks, `reload` the click. Events wait while `pageLoading`.
 */
export function useChangedRowPatch(input: ChangedRowPatchInput): ChangedRowPatch {
  const { payload, rows, answerToken, enabled, pageLoading } = input;
  const { referenceLinks = NO_REFERENCE_LINKS } = input;
  const dispatcher = useDispatcher();
  const subscribeLive = useRefetchEvents();
  const linkedNames = referenceEntityNames(referenceLinks);
  const liveEntities = useLiveEntitiesWithLinks(input.queryType, linkedNames);
  // Keyed by the requested columns, see ReplacementState.
  const fieldsKey = JSON.stringify(payload["fields"] ?? null);
  const searchesIndex = payloadHasSearchTerm(payload);
  const [replacementState, setReplacementState] = useState<ReplacementState>({
    fieldsKey,
    answerToken,
    byId: NO_REPLACEMENTS,
  });
  const [newData, setNewData] = useState<NewDataState | null>(null);
  const [totalState, setTotalState] = useState<TotalState | null>(null);
  const [errorState, setErrorState] = useState<ErrorState | null>(null);
  const [unshownChanges, setUnshownChanges] = useState(0);

  const replacements =
    replacementState.fieldsKey === fieldsKey ? replacementState.byId : NO_REPLACEMENTS;
  const replacementsMatchAnswer = replacementState.answerToken === answerToken;
  const patchedRows = useMemo(
    () => applyReplacements(rows, replacements, replacementsMatchAnswer),
    [rows, replacements, replacementsMatchAnswer],
  );

  const latest = { ...input, dispatcher, fieldsKey, shownRows: patchedRows, referenceLinks };
  const latestRef = useRef(latest);
  latestRef.current = latest;
  const pending = useRef<PendingWork>(NO_WORK);

  const standing = stillCurrent(newData, latest);
  const waiting = useMemo(
    () => (standing === null ? NOTHING_WAITING : waitingOf(standing)),
    [standing],
  );
  const newDataRef = useRef<NewDataState | null>(null);
  const triggerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!pageLoading && hasWork(pending.current)) triggerRef.current?.();
  }, [pageLoading]);

  // A complete answer settles every replacement that is not newer than its row, so the map stays small.
  useEffect(() => {
    // skip: an answer is still on its way, the shown one may be the previous one
    if (pageLoading) return;
    setReplacementState((prev) => {
      const byId = pruneReplacements(prev.byId, rows, prev.answerToken === answerToken);
      return byId === prev.byId ? prev : { ...prev, byId };
    });
  }, [rows, pageLoading, answerToken]);

  useEffect(() => {
    // skip: no patching, the list reloads itself
    if (!enabled || liveEntities.length === 0) return;
    return startLivePatching(
      { liveEntities, subscribeLive, searchesIndex },
      {
        latestRef,
        pending,
        newDataRef,
        triggerRef,
        setReplacementState,
        setNewData,
        setTotalState,
        setErrorState,
        setUnshownChanges,
      },
    );
  }, [enabled, liveEntities, subscribeLive, searchesIndex]);

  const total = stillCurrent(totalState, latest)?.total;

  const error = stillCurrent(errorState, latest)?.error ?? null;

  return { rows: patchedRows, waiting, showNewData: input.reload, total, error, unshownChanges };
}
