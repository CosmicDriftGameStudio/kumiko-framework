import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { FormController, FormValues } from "../headless/index.ts";

type TakenOverField = { readonly before: unknown; readonly after: unknown };

export type RenderEditLive = {
  /** Fields a colleague changed while this form held input, in the order they were reported. */
  readonly notice: readonly string[];
  /** Fields both sides changed differently, with the colleague's value, until one side is chosen. */
  readonly conflicts: Readonly<Record<string, unknown>>;
  /** Value before and after the colleague's change, of each field taken over while this form held input; until the notice is dismissed. */
  readonly takenOver: Readonly<Record<string, TakenOverField>>;
  /** Fields whose conflict the user settled for their own value, until the save. */
  readonly keptMine: ReadonlySet<string>;
  /** Set once a save was refused because of undecided fields. */
  readonly saveRefused: boolean;
  readonly focusRequest: { readonly field: string; readonly nonce: number } | null;
  readonly dismissNotice: () => void;
  readonly takeTheirs: (field: string) => void;
  readonly keepMine: (field: string) => void;
  readonly requestFocus: (field: string) => void;
  /** The "take theirs" button of each undecided field, so a focus request needs no DOM lookup. */
  readonly takeButtons: RefObject<Map<string, HTMLButtonElement>>;
  /** Returns true (and remembers the refusal) while any field still awaits a decision. */
  readonly refuseSaveWhileUndecided: () => boolean;
  /** The notice follows a refused save: nothing was written yet. */
  readonly notSavedYet: boolean;
  /** After a version_conflict: merge the refetched record, then save once more if it changed no field. */
  readonly beginConflictMerge: (retry: () => void) => void;
  readonly cancelConflictMerge: () => void;
  /** Call once the refetch behind `beginConflictMerge` has settled: an unconsumed merge then saves once, right away, and is disarmed. */
  readonly finishConflictMerge: () => void;
  /** False after the one automatic second save failed too: the caller shows the normal error. */
  readonly canMergeAgain: () => boolean;
  /** A save the user asked for may be repeated once again. */
  readonly allowRepeatedSave: () => void;
  /** A saved form owes nobody a decision any more. */
  readonly clearAfterSave: () => void;
};

const NO_CONFLICTS: Readonly<Record<string, unknown>> = {};
const NONE_TAKEN_OVER: RenderEditLive["takenOver"] = {};
const NONE_KEPT: ReadonlySet<string> = new Set();

// Merges each newer `initial` (a refetch of the record someone else saved) into the form without
// touching what the user typed; the key of the host stays, so focus, caret and input survive.
export function useRenderEditLiveAdopt<TValues extends FormValues>(
  controller: FormController<TValues>,
  initial: TValues,
  enabled: boolean,
): RenderEditLive {
  const [notice, setNotice] = useState<readonly string[]>([]);
  const [conflicts, setConflicts] = useState<Readonly<Record<string, unknown>>>(NO_CONFLICTS);
  const [takenOver, setTakenOver] = useState<RenderEditLive["takenOver"]>(NONE_TAKEN_OVER);
  const [keptMine, setKeptMine] = useState(NONE_KEPT);
  const [saveRefused, setSaveRefused] = useState(false);
  const takeButtons = useRef(new Map<string, HTMLButtonElement>());
  const [focusRequest, setFocusRequest] = useState<RenderEditLive["focusRequest"]>(null);
  const conflictsRef = useRef(conflicts);
  conflictsRef.current = conflicts;
  const lastInitialRef = useRef(initial);
  const aliveRef = useRef(true);
  const [notSavedYet, setNotSavedYet] = useState(false);
  const mergeRef = useRef<{ readonly retry: () => void } | null>(null);
  const autoRetriedRef = useRef(false);
  const [mergeSettledTick, setMergeSettledTick] = useState(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    // skip: same record object as before, nothing new arrived
    if (lastInitialRef.current === initial) return;
    const before = lastInitialRef.current;
    lastInitialRef.current = initial;
    // skip: the host did not opt in, `initial` stays the mount-time snapshot
    if (!enabled) return;
    // Taken now, not after the merge: nothing may re-arm or reuse it in between.
    const merge = mergeRef.current;
    mergeRef.current = null;
    void controller
      .adoptServerValues(initial)
      .then(({ adopted, conflicts: found, settled, wasDirty }) => {
        // skip: unmounted while a pending save settled
        if (!aliveRef.current) return;
        const foundFields = Object.keys(found);
        // Only fields outside this form moved: the first save failed for nothing the user can see.
        if (merge !== null && adopted.length === 0 && foundFields.length === 0) {
          autoRetriedRef.current = true;
          merge.retry();
          return;
        }
        if (merge !== null) {
          autoRetriedRef.current = false;
          setNotSavedYet(true);
        }
        if (foundFields.length > 0 || settled.length > 0) {
          setKeptMine(
            (prev) =>
              new Set([...prev].filter((field) => !(field in found) && !settled.includes(field))),
          );
          setConflicts((prev) =>
            Object.fromEntries(
              Object.entries({ ...prev, ...found }).filter(([field]) => !settled.includes(field)),
            ),
          );
        }
        // A clean form takes the new values silently: nobody lost or typed anything.
        const named = wasDirty || merge !== null ? [...adopted, ...foundFields] : foundFields;
        if (named.length > 0) setNotice((prev) => [...new Set([...prev, ...named])]);
        if (wasDirty || merge !== null) {
          setTakenOver((prev) => ({
            ...prev,
            ...Object.fromEntries(
              adopted.map((field) => [
                field,
                {
                  before: (prev[field] ?? { before: before[field] }).before,
                  after: initial[field],
                },
              ]),
            ),
          }));
        }
      });
  }, [initial, enabled, controller]);

  // Must stay below the [initial] effect: React runs effects in this order, so a refetch that brought a new
  // record has consumed the merge by now; an identical answer (same reference) leaves it armed.
  // An armed merge never outlives its own refetch, or a later foreign change would save unasked.
  useEffect(() => {
    // skip: no refetch has settled yet
    if (mergeSettledTick === 0) return;
    const merge = mergeRef.current;
    mergeRef.current = null;
    // skip: the [initial] effect already took it
    if (merge === null) return;
    autoRetriedRef.current = true;
    merge.retry();
  }, [mergeSettledTick]);

  const dropConflict = useCallback((field: string): void => {
    setConflicts((prev) => {
      const { [field]: _decided, ...rest } = prev;
      return rest;
    });
  }, []);

  const takeTheirs = useCallback(
    (field: string): void => {
      if (!(field in conflictsRef.current)) return;
      const { values } = controller.getSnapshot();
      controller.setValues({ ...values, [field]: conflictsRef.current[field] });
      dropConflict(field);
    },
    [controller, dropConflict],
  );

  const keepMine = useCallback(
    (field: string): void => {
      setKeptMine((prev) => new Set([...prev, field]));
      dropConflict(field);
    },
    [dropConflict],
  );

  const refuseSaveWhileUndecided = useCallback((): boolean => {
    if (Object.keys(conflictsRef.current).length === 0) return false;
    setSaveRefused(true);
    return true;
  }, []);

  const clearAfterSave = useCallback((): void => {
    setNotice([]);
    setConflicts(NO_CONFLICTS);
    setTakenOver(NONE_TAKEN_OVER);
    setKeptMine(NONE_KEPT);
    setSaveRefused(false);
    setNotSavedYet(false);
    autoRetriedRef.current = false;
  }, []);

  useEffect(() => {
    if (Object.keys(conflicts).length === 0) setSaveRefused(false);
  }, [conflicts]);

  return {
    notice,
    conflicts,
    takenOver,
    keptMine,
    saveRefused,
    focusRequest,
    takeButtons,
    dismissNotice: () => {
      setNotice([]);
      setTakenOver(NONE_TAKEN_OVER);
      setNotSavedYet(false);
      setSaveRefused(false);
    },
    notSavedYet,
    beginConflictMerge: (retry) => {
      mergeRef.current = { retry };
    },
    finishConflictMerge: () => setMergeSettledTick((tick) => tick + 1),
    cancelConflictMerge: () => {
      mergeRef.current = null;
    },
    canMergeAgain: () => !autoRetriedRef.current,
    allowRepeatedSave: () => {
      autoRetriedRef.current = false;
    },
    takeTheirs,
    keepMine,
    requestFocus: (field) => setFocusRequest((prev) => ({ field, nonce: (prev?.nonce ?? 0) + 1 })),
    refuseSaveWhileUndecided,
    clearAfterSave,
  };
}
