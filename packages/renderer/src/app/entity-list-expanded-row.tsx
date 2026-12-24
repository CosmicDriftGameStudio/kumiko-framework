import type { RowActionDrawer } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { RelatedListSection } from "../components/related-list-section.tsx";
import { RenderEditActionButton } from "../components/render-edit-action-button.tsx";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import type {
  EditRelatedListSectionViewModel,
  ListRowViewModel,
  Translate,
} from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { type ArrangeApi, ArrangeProvider } from "./arrange-context.tsx";
import { useClientActionRuntime } from "./client-actions.tsx";
import { type ErrorNotice, ErrorReference } from "./error-reference.tsx";
import { useNav } from "./nav.tsx";
import { buildRecordActions } from "./record-actions.ts";
import { useReturnHost } from "./return-to.tsx";

// A native detail page keeps the render function from the tap, so the sub-list
// subscribes to the epoch itself instead of getting its value as a prop.
export function createExpansionEpoch() {
  let epoch = 0;
  const listeners = new Set<() => void>();
  return {
    read: (): number => epoch,
    bump: (): void => {
      epoch += 1;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// Content of an entityList row's expansion area: the row's record is the
// parent of a relatedList. The epoch in the key remounts the sub-list after a
// write that ran outside of it (drawer submit, title-row action).
export function EntityListExpandedRow({
  arrangeApi,
  section,
  row,
  featureName,
  translate,
  expansionEpoch,
  openDrawer,
  onAfterWrite,
  onSubListInvalidated,
}: {
  /** Handed on by hand: on the phone the sub-list also stands on a page outside the list's tree. */
  readonly arrangeApi?: ArrangeApi | undefined;
  readonly section: EditRelatedListSectionViewModel;
  readonly row: ListRowViewModel;
  readonly featureName: string;
  readonly translate?: Translate;
  readonly expansionEpoch: ReturnType<typeof createExpansionEpoch>;
  readonly openDrawer: (
    action: RowActionDrawer,
    initialValues: Readonly<Record<string, unknown>> | undefined,
  ) => void;
  /** Reloads the parent list after a write in the sub-list. */
  readonly onAfterWrite: () => void | Promise<void>;
  /** Asks the host to remount every open sub-list. */
  readonly onSubListInvalidated: () => void;
}): ReactNode {
  const { Banner, Button, Dialog } = usePrimitives();
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const nav = useNav();
  const host = useReturnHost();
  const dispatcher = useOptionalDispatcher();
  const clientActions = useClientActionRuntime();
  const epoch = useSyncExternalStore(
    expansionEpoch.subscribe,
    expansionEpoch.read,
    expansionEpoch.read,
  );
  const [actionError, setActionError] = useState<ErrorNotice | null>(null);

  const onTitleActionWritten = useCallback(async () => {
    onSubListInvalidated();
    await onAfterWrite();
  }, [onSubListInvalidated, onAfterWrite]);

  const titleActions = useMemo(
    () =>
      section.actions !== undefined && section.actions.length > 0
        ? buildRecordActions({
            actions: section.actions,
            record: row.values,
            translate: effectiveTranslate,
            nav,
            host,
            dispatcher,
            openDrawer,
            onWriteSuccess: onTitleActionWritten,
            clientActions,
          })
        : undefined,
    [
      section.actions,
      row.values,
      effectiveTranslate,
      nav,
      host,
      dispatcher,
      openDrawer,
      onTitleActionWritten,
      clientActions,
    ],
  );
  const titleActionButtons: ReactNode = titleActions?.map((action) => (
    <RenderEditActionButton
      key={action.id}
      action={action}
      Button={Button}
      Dialog={Dialog}
      onError={setActionError}
    />
  ));

  const parentId = String(row.values["id"] ?? row.id);
  return (
    <ArrangeProvider api={arrangeApi} parentId={parentId}>
      {actionError !== null && (
        <Banner variant="error" testId={`row-${row.id}-expansion-action-error`}>
          {actionError.message}
          <ErrorReference requestId={actionError.requestId} />
        </Banner>
      )}
      <RelatedListSection
        key={epoch}
        embedded
        section={section}
        parentId={parentId}
        record={row.values}
        featureName={featureName}
        translate={effectiveTranslate}
        onOpenDrawer={openDrawer}
        onAfterWrite={onAfterWrite}
        {...(titleActionButtons !== undefined && { actions: titleActionButtons })}
      />
    </ArrangeProvider>
  );
}
