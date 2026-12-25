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
  return `${mailtoDraftOwnerPrefix(user.id)}${JSON.stringify([user.tenantId ?? "", ...parts])}`;
}

export function mailtoDraftOwnerPrefix(userId: string): string {
  return `${MAILTO_DRAFT_PREFIX}${userId}|`;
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

function withoutFields(
  values: Readonly<Record<string, unknown>>,
  names: readonly string[],
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(values).filter(([field]) => !names.includes(field)));
}

function fingerprint(
  initial: Readonly<Record<string, unknown>>,
  secretFields: readonly string[],
): string {
  return JSON.stringify(withoutFields(initial, secretFields));
}

/**
 * Keeps the unsent message across a reload of the page, which phones do while the mail app is open.
 * Only edited fields are kept, together with the values the form opened with: a draft made on other
 * values belongs to another record and is dropped.
 */
export function useMailtoDraft(
  controller: Pick<FormController<FormValues>, "getSnapshot" | "setValues">,
  snapshot: FormSnapshot<FormValues>,
  key: string | undefined,
  secretFields: readonly string[],
): MailtoDraft {
  const storage = useDraftStorage();
  const [stored] = useState(() => {
    const draft = readStored(storage, key);
    const current = fingerprint(controller.getSnapshot().initial, secretFields);
    return propertyOf(draft, "openedWith") === current ? draft : undefined;
  });
  const [opened, setOpenedState] = useState(() => propertyOf(stored, "opened") === true);
  const openedRef = useRef(opened);
  const wroteRef = useRef(false);

  const write = useCallback((): void => {
    if (key === undefined) return;
    const { changes, initial } = controller.getSnapshot();
    wroteRef.current = true;
    storage.setDraftId(
      key,
      JSON.stringify({
        values: withoutFields(changes, secretFields),
        openedWith: fingerprint(initial, secretFields),
        opened: openedRef.current,
      }),
    );
  }, [key, controller, storage, secretFields]);

  useEffect(() => {
    const values = propertyOf(stored, "values");
    if (isRecord(values)) controller.setValues(withoutFields(values, secretFields));
    else if (key !== undefined) storage.clearDraftId(key);
  }, [stored, controller, secretFields, key, storage]);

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
      if (next || controller.getSnapshot().isDirty) write();
      // Nothing unsent is left, so the message text must not stay in the browser.
      else if (key !== undefined) storage.clearDraftId(key);
    },
    [write, controller, storage, key],
  );

  return { opened, setOpened };
}
