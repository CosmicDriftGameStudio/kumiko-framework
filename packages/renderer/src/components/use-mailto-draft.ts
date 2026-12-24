import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { useCallback, useEffect, useRef, useState } from "react";
import { type DraftStorage, useDraftStorage } from "../context/draft-storage-context.tsx";
import type { CurrentUser } from "../current-user.tsx";
import type { FormController, FormSnapshot, FormValues } from "../headless/index.ts";
import { isRecord } from "../headless/is-record.ts";

export const MAILTO_DRAFT_PREFIX = "mailto|";

/** Undefined without a signed-in user: an unowned draft could reach someone else. */
export function mailtoDraftKey(
  user: CurrentUser | undefined,
  ...parts: readonly unknown[]
): string | undefined {
  if (user === undefined) return undefined;
  return `${MAILTO_DRAFT_PREFIX}${JSON.stringify([user.tenantId ?? "", user.id, ...parts])}`;
}

export function readStored(storage: DraftStorage, key: string | undefined): unknown {
  const raw = key === undefined ? null : storage.getDraftId(key);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export type MailtoDraft = {
  /** The mail program was opened and nobody has answered whether the message went out. */
  readonly opened: boolean;
  readonly setOpened: (opened: boolean) => void;
};

/** Keeps the unsent message across a reload of the page, which phones do while the mail app is open. */
export function useMailtoDraft(
  controller: Pick<FormController<FormValues>, "getSnapshot" | "setValues">,
  snapshot: FormSnapshot<FormValues>,
  key: string | undefined,
  secretFields: readonly string[],
): MailtoDraft {
  const storage = useDraftStorage();
  const [stored] = useState(() => readStored(storage, key));
  const [opened, setOpenedState] = useState(() => propertyOf(stored, "opened") === true);
  const openedRef = useRef(opened);
  const wroteRef = useRef(false);

  const write = useCallback((): void => {
    if (key === undefined) return;
    const values = Object.fromEntries(
      Object.entries(controller.getSnapshot().values).filter(
        ([field]) => !secretFields.includes(field),
      ),
    );
    wroteRef.current = true;
    storage.setDraftId(key, JSON.stringify({ values, opened: openedRef.current }));
  }, [key, controller, storage, secretFields]);

  useEffect(() => {
    const values = propertyOf(stored, "values");
    if (isRecord(values)) controller.setValues(values);
  }, [stored, controller]);

  useEffect(() => {
    if (snapshot.isDirty) write();
    // Clean again after having been dirty: saved or reset.
    else if (wroteRef.current && key !== undefined) {
      wroteRef.current = false;
      openedRef.current = false;
      setOpenedState(false);
      storage.clearDraftId(key);
    }
  }, [snapshot, key, storage, write]);

  const setOpened = useCallback(
    (next: boolean): void => {
      openedRef.current = next;
      setOpenedState(next);
      // Written at once: the phone may drop the page before the next effect runs.
      write();
    },
    [write],
  );

  return { opened, setOpened };
}
