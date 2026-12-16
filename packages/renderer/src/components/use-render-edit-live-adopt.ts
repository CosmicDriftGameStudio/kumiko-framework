import { useCallback, useEffect, useRef, useState } from "react";
import type { FormController, FormValues } from "../headless/index.ts";

export type RenderEditLive = {
  /** Fields a colleague changed while this form held input, in the order they were reported. */
  readonly notice: readonly string[];
  /** Fields both sides changed differently, with the colleague's value, until one side is chosen. */
  readonly conflicts: Readonly<Record<string, unknown>>;
  /** Set once a save was refused because of undecided fields. */
  readonly saveRefused: boolean;
  readonly focusRequest: { readonly field: string; readonly nonce: number } | null;
  readonly dismissNotice: () => void;
  readonly takeTheirs: (field: string) => void;
  readonly keepMine: (field: string) => void;
  readonly requestFocus: (field: string) => void;
  /** Returns true (and remembers the refusal) while any field still awaits a decision. */
  readonly refuseSaveWhileUndecided: () => boolean;
  /** The notice follows a refused save: nothing was written yet. */
  readonly notSavedYet: boolean;
  /** After a version_conflict: merge the refetched record, then save once more if it changed no field. */
  readonly beginConflictMerge: (retry: () => void) => void;
  readonly cancelConflictMerge: () => void;
  /** False after the one automatic second save failed too: the caller shows the normal error. */
  readonly canMergeAgain: () => boolean;
  /** A saved form owes nobody a decision any more. */
  readonly clearAfterSave: () => void;
};

const NO_CONFLICTS: Readonly<Record<string, unknown>> = {};

// Merges each newer `initial` (a refetch of the record someone else saved) into the form without
// touching what the user typed; the key of the host stays, so focus, caret and input survive.
export function useRenderEditLiveAdopt<TValues extends FormValues>(
  controller: FormController<TValues>,
  initial: TValues,
  enabled: boolean,
): RenderEditLive {
  const [notice, setNotice] = useState<readonly string[]>([]);
  const [conflicts, setConflicts] = useState<Readonly<Record<string, unknown>>>(NO_CONFLICTS);
  const [saveRefused, setSaveRefused] = useState(false);
  const [focusRequest, setFocusRequest] = useState<RenderEditLive["focusRequest"]>(null);
  const conflictsRef = useRef(conflicts);
  conflictsRef.current = conflicts;
  const lastInitialRef = useRef(initial);
  const aliveRef = useRef(true);
  const [notSavedYet, setNotSavedYet] = useState(false);
  const mergeRef = useRef<{ readonly retry: () => void } | null>(null);
  const autoRetriedRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    // skip: same record object as before, nothing new arrived
    if (lastInitialRef.current === initial) return;
    lastInitialRef.current = initial;
    // skip: the host did not opt in, `initial` stays the mount-time snapshot
    if (!enabled) return;
    void controller.adoptServerValues(initial).then(({ adopted, conflicts: found, wasDirty }) => {
      // skip: unmounted while a pending save settled
      if (!aliveRef.current) return;
      const foundFields = Object.keys(found);
      const merge = mergeRef.current;
      mergeRef.current = null;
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
      if (foundFields.length > 0) setConflicts((prev) => ({ ...prev, ...found }));
      // A clean form takes the new values silently: nobody lost or typed anything.
      const named = wasDirty || merge !== null ? [...adopted, ...foundFields] : foundFields;
      if (named.length > 0) setNotice((prev) => [...new Set([...prev, ...named])]);
    });
  }, [initial, enabled, controller]);

  const dropConflict = useCallback((field: string): void => {
    setConflicts((prev) => {
      const { [field]: _decided, ...rest } = prev;
      return rest;
    });
  }, []);

  const takeTheirs = useCallback(
    (field: string): void => {
      if (!(field in conflictsRef.current)) return;
      (controller.setField as (key: string, value: unknown) => void)(
        field,
        conflictsRef.current[field],
      );
      dropConflict(field);
    },
    [controller, dropConflict],
  );

  const refuseSaveWhileUndecided = useCallback((): boolean => {
    if (Object.keys(conflictsRef.current).length === 0) return false;
    setSaveRefused(true);
    return true;
  }, []);

  const clearAfterSave = useCallback((): void => {
    setNotice([]);
    setConflicts(NO_CONFLICTS);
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
    saveRefused,
    focusRequest,
    dismissNotice: () => {
      setNotice([]);
      setNotSavedYet(false);
    },
    notSavedYet,
    beginConflictMerge: (retry) => {
      mergeRef.current = { retry };
    },
    cancelConflictMerge: () => {
      mergeRef.current = null;
    },
    canMergeAgain: () => !autoRetriedRef.current,
    takeTheirs,
    keepMine: dropConflict,
    requestFocus: (field) => setFocusRequest((prev) => ({ field, nonce: (prev?.nonce ?? 0) + 1 })),
    refuseSaveWhileUndecided,
    clearAfterSave,
  };
}
