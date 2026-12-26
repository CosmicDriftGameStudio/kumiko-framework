import { isValidElement, type ReactNode, useContext, useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { FormProps } from "../primitives.tsx";
import { FORM_CANCEL_TEST_ID, FORM_DISCARD_TEST_ID } from "./button.tsx";
import { type FormActionRow, formActionRowsOf } from "./form-action-rows.tsx";
import { sheetStoreOf } from "./header-bridge.ts";
import { flattenChildren } from "./layout-helpers.tsx";
import { ScreenHeaderContext } from "./screen-header.ts";
import {
  SheetHeaderContext,
  type SheetHeaderStore,
  type SheetMainAction,
} from "./sheet-header-context.ts";
import { splitSheetMainAction } from "./sheet-main-action.ts";

// Both phones draw a page's bar items; elsewhere the form keeps its footer.
function drawsPageBar(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

// Android's Save is never greyed out for "nothing changed"; only a running save locks it.
function mainActionFor(main: SheetMainAction | undefined): SheetMainAction | undefined {
  return main !== undefined && Platform.OS === "android" ? { ...main, disabled: false } : main;
}

function withoutTestId(nodes: readonly ReactNode[], testId: string): readonly ReactNode[] {
  return nodes.filter(
    (child) =>
      !(isValidElement<{ readonly testId?: string }>(child) && child.props.testId === testId),
  );
}

// A sheet draws no form cancel (its header has one); a footer holding only that would stay empty.
function withoutFormCancel(node: ReactNode): ReactNode {
  const kept = withoutTestId(flattenChildren(node), FORM_CANCEL_TEST_ID);
  return kept.length === 0 ? undefined : kept;
}

function footerActionsOf(
  actions: ReactNode,
  mainInBar: boolean,
  rows: readonly FormActionRow[] | undefined,
  rest: readonly ReactNode[],
): ReactNode {
  if (!mainInBar) return actions;
  return rows === undefined && rest.length > 0 ? rest : undefined;
}

function isDirtyForm(
  { unsavedCount, hasUnsavedChanges }: Pick<FormProps, "unsavedCount" | "hasUnsavedChanges">,
  mainAction: SheetMainAction | undefined,
): boolean {
  const hasInput = (unsavedCount ?? 0) > 0 || hasUnsavedChanges === true;
  return hasInput && mainAction?.loading !== true;
}

function useReportedDirty(sheetHeader: SheetHeaderStore | undefined, dirty: boolean): void {
  useEffect(() => {
    sheetHeader?.setDirty?.(dirty);
    return () => sheetHeader?.setDirty?.(false);
  }, [sheetHeader, dirty]);
}

// A phone's bar has no room for "Save changes" beside the title; a label the screen chose stays.
function shortSaveLabel(
  action: SheetMainAction | undefined,
  t: ReturnType<typeof useTranslation>,
): SheetMainAction | undefined {
  if (action === undefined || action.ownLabel === true) return action;
  return action.label === t("kumiko.form.saveChanges")
    ? { ...action, label: t("kumiko.actions.save") }
    : action;
}

export type FormBarPlacement = {
  /** The main action when it sits in the bar of the sheet or page. */
  readonly mainAction: SheetMainAction | undefined;
  /** Unsaved edits that are not being saved right now. */
  readonly dirty: boolean;
  /** True on a pushed page, where Back is the cancel and asks before it drops edits. */
  readonly onPage: boolean;
  /** The navigator route has to ask before it drops edits: a page, or a stack route shown as a sheet that has no question of its own. */
  readonly guardsLeave: boolean;
  /** Side actions drawn as rows at the end of the form instead of in the footer; undefined: footer. */
  readonly sideActionRows: readonly FormActionRow[] | undefined;
  readonly footerActions: ReactNode;
  readonly footerSecondaryActions: ReactNode;
  readonly footerUnsavedCount: number | undefined;
};

/** Where a form puts its actions: the bar of its sheet or page, rows at its end, or its footer. */
export function useFormBarPlacement({
  actions,
  secondaryActions,
  unsavedCount,
  hasUnsavedChanges,
  onSubmit,
}: Pick<
  FormProps,
  "actions" | "secondaryActions" | "unsavedCount" | "hasUnsavedChanges" | "onSubmit"
>): FormBarPlacement {
  const t = useTranslation();
  const sheetHeader = useContext(SheetHeaderContext);
  const screenHeader = useContext(ScreenHeaderContext);
  // A sheet and a pushed page both carry the main action in their bar; the page's back is its cancel.
  const bar: SheetHeaderStore | undefined = useMemo(
    () =>
      sheetHeader ??
      (screenHeader === undefined || !drawsPageBar() ? undefined : sheetStoreOf(screenHeader)),
    [sheetHeader, screenHeader],
  );
  const split = bar === undefined ? undefined : splitSheetMainAction(actions, onSubmit);
  const mainAction = shortSaveLabel(mainActionFor(split?.main), t);
  const mainInBar = mainAction !== undefined;
  const onPage = sheetHeader === undefined && screenHeader !== undefined;
  const guardsLeave = onPage || (sheetHeader !== undefined && sheetHeader.setDirty === undefined);
  // On a page, Back asks before it drops edits, which is what "Discard" does; a sheet has no such guard.
  const backAsks = drawsPageBar() && sheetHeader === undefined;
  const rest = backAsks
    ? withoutTestId(split?.rest ?? [], FORM_DISCARD_TEST_ID)
    : (split?.rest ?? []);
  const remainingSecondary =
    bar === undefined ? secondaryActions : withoutFormCancel(secondaryActions);
  const sideActionRows =
    drawsPageBar() && mainInBar
      ? formActionRowsOf([...rest, ...flattenChildren(remainingSecondary)])
      : undefined;
  useEffect(() => {
    if (mainAction !== undefined) bar?.set(mainAction);
  });
  useEffect(() => {
    if (bar === undefined || !mainInBar) return;
    return () => bar.set(null);
  }, [mainInBar, bar]);
  const dirty = isDirtyForm({ unsavedCount, hasUnsavedChanges }, mainAction);
  useReportedDirty(sheetHeader, dirty);
  const rowsInstead = sideActionRows !== undefined;
  return {
    mainAction,
    dirty,
    onPage,
    guardsLeave,
    sideActionRows,
    footerActions: footerActionsOf(actions, mainInBar, sideActionRows, rest),
    footerSecondaryActions: rowsInstead ? undefined : remainingSecondary,
    footerUnsavedCount: rowsInstead ? undefined : unsavedCount,
  };
}
