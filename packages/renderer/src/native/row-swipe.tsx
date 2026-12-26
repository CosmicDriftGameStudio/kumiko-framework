import { type ReactNode, useContext, useState } from "react";
import { Platform } from "react-native";
import { useArrange } from "../app/arrange-context.tsx";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { useInsetList } from "./detail-section-context.ts";
import { RelatedCardContext } from "./embedded-rows-context.ts";
import type { NativeTheme } from "./palette.ts";
import {
  confirmsInOwnForm,
  hasAuthorConfirm,
  isDeleteAction,
  runRowAction,
  triggerWithConfirm,
  useReportRowFailure,
} from "./row-actions.ts";
import { RowHidingContext } from "./row-hiding.ts";
import { type SystemSwipeAction, useSystemControls } from "./system-controls.ts";
import { useNativeTheme } from "./theme.tsx";
import { useNativeToast } from "./toast.tsx";

const SWIPE_SYMBOL_SIZE = 14;

const noop = (): void => {};

function useRestFill(): string {
  const theme = useNativeTheme();
  const inset = useInsetList();
  const inCard = useContext(RelatedCardContext);
  const arranged = useArrange() !== undefined;
  return inset || inCard || arranged ? theme.card : theme.background;
}

/**
 * At most two actions fit a swipe: the primary one (else the first) and the destructive one (else the
 * next). The rest stays in the hold menu and on the detail page. The first picked sits next to the edge.
 */
export function pickSwipeActions(
  every: readonly DataTableRowAction[],
): readonly DataTableRowAction[] {
  const all = every.filter((action) => action.rowClick !== true);
  const first = all.find((action) => action.style === "primary") ?? all[0];
  if (first === undefined) return [];
  const rest = all.filter((action) => action !== first);
  const second = rest.find((action) => action.style === "danger") ?? rest[0];
  return second === undefined ? [first] : [first, second];
}

function swipeLookOf(
  action: DataTableRowAction,
  isPrimary: boolean,
  theme: NativeTheme,
): Pick<SystemSwipeAction, "fill" | "text"> {
  if (action.style === "danger") {
    return { fill: theme.destructive, text: theme.destructiveForeground };
  }
  if (isPrimary) return { fill: theme.primary, text: theme.primaryForeground };
  return { fill: theme.mutedForeground, text: theme.background };
}

type RowSwipeProps = {
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  readonly children: ReactNode;
  /** Android keeps the swipe wrapper during a multi-select so the row keeps its layout, but the swipe does nothing. */
  readonly suspended?: boolean;
  /** What the row shows as its title; names the row in the snackbar. */
  readonly rowTitle?: string;
};

/**
 * Android swipes only to delete, without a question. The row leaves at once; the delete runs when the
 * snackbar ends without "undo", so a handler without a restore still has an undo. A delete with its own
 * form only opens that form.
 */
function AndroidRowSwipe({
  row,
  actions,
  children,
  suspended,
  rowTitle,
}: RowSwipeProps): ReactNode {
  const { SwipeRow, Symbol: SymbolControl } = useSystemControls();
  const t = useTranslation();
  const theme = useNativeTheme();
  const toast = useNativeToast();
  const restFill = useRestFill();
  const reportFailure = useReportRowFailure();
  const hiding = useContext(RowHidingContext);
  const [ownHidden, setOwnHidden] = useState(false);
  const hidden = hiding === undefined ? ownHidden : hiding.isHidden(row.id);
  const setHidden = (value: boolean): void =>
    hiding === undefined ? setOwnHidden(value) : hiding.setHidden(row.id, value);
  const deleteAction = actions.find(
    (action) =>
      isDeleteAction(action) && !hasAuthorConfirm(action) && action.isDisabled?.(row) !== true,
  );
  if (hidden) return null;
  if (SwipeRow === undefined || deleteAction === undefined) return children;
  const deleteWithUndo = (): void => {
    setHidden(true);
    toast({
      intent: "info",
      title:
        rowTitle === undefined || rowTitle === ""
          ? t("kumiko.rowAction.deleted")
          : t("kumiko.rowAction.deletedNamed", { label: rowTitle }),
      action: { label: t("kumiko.rowAction.undo"), onPress: () => setHidden(false) },
      onExpire: () =>
        runRowAction(
          deleteAction,
          row,
          (error) => {
            setHidden(false);
            reportFailure(error);
          },
          undefined,
        ),
    });
  };
  const runDelete = confirmsInOwnForm(deleteAction)
    ? () => runRowAction(deleteAction, row, reportFailure, undefined)
    : deleteWithUndo;
  const look = swipeLookOf(deleteAction, false, theme);
  return (
    <SwipeRow
      fill={{ rest: restFill, swiped: theme.borderStrong }}
      actions={[
        {
          id: deleteAction.id,
          label: deleteAction.label,
          ...look,
          ...(SymbolControl !== undefined && {
            icon: <SymbolControl name="trash" size={SWIPE_SYMBOL_SIZE} color={look.text} />,
          }),
          run: suspended === true ? noop : runDelete,
        },
      ]}
    >
      {children}
    </SwipeRow>
  );
}

/** Lets the row be swiped open when the binding brings a swipe row; otherwise the row is left as it is. */
export function RowSwipe(props: RowSwipeProps): ReactNode {
  return Platform.OS === "android" ? <AndroidRowSwipe {...props} /> : <IosRowSwipe {...props} />;
}

function IosRowSwipe({ row, actions, children }: RowSwipeProps): ReactNode {
  const { SwipeRow, Symbol: SymbolControl } = useSystemControls();
  const t = useTranslation();
  const theme = useNativeTheme();
  const restFill = useRestFill();
  const reportFailure = useReportRowFailure();
  // A swipe offers only what can run now: a capsule cannot look disabled.
  const picked = pickSwipeActions(actions.filter((action) => action.isDisabled?.(row) !== true));
  if (SwipeRow === undefined || picked.length === 0) return children;
  // The first picked sits at the edge, so it is the right-most capsule.
  const primary = picked.find((action) => action.style !== "danger");
  return (
    <SwipeRow
      fill={{ rest: restFill, swiped: theme.borderStrong }}
      actions={picked.map((action) => {
        const look = swipeLookOf(action, action === primary, theme);
        return {
          id: action.id,
          label: action.label,
          ...look,
          ...(SymbolControl !== undefined &&
            action.icon !== undefined && {
              icon: <SymbolControl name={action.icon} size={SWIPE_SYMBOL_SIZE} color={look.text} />,
            }),
          run: () => triggerWithConfirm(action, row, t, reportFailure),
        };
      })}
    >
      {children}
    </SwipeRow>
  );
}

export type NativeSwipeTone = "ok" | "warn" | "danger" | "neutral";

export type NativeSwipeAction = {
  readonly id: string;
  readonly label: string;
  /** A neutral symbol key, drawn before the label. */
  readonly symbol?: string;
  readonly tone?: NativeSwipeTone;
  readonly onPress: () => void;
};

function swipeFillOf(tone: NativeSwipeTone, theme: NativeTheme): string {
  if (tone === "ok") return theme.statusOk;
  if (tone === "warn") return theme.statusWarn;
  if (tone === "danger") return theme.destructive;
  return theme.mutedForeground;
}

/** Swipe actions for a hand-built row. Two fit: the first listed sits at the edge, a danger one wins the second place. Android has no swipe here: give the same actions to the hold menu. */
export function NativeSwipe({
  actions,
  rest,
  children,
}: {
  readonly actions: readonly NativeSwipeAction[];
  /** The row's background at rest; the row itself stays see-through under the swipe control. */
  readonly rest?: string;
  readonly children: ReactNode;
}): ReactNode {
  const { SwipeRow, Symbol: SymbolControl } = useSystemControls();
  const theme = useNativeTheme();
  const asRowActions = actions.map(
    (action): DataTableRowAction => ({
      id: action.id,
      label: action.label,
      onTrigger: action.onPress,
      ...(action.tone === "danger" && { style: "danger" as const }),
    }),
  );
  const picked = pickSwipeActions(asRowActions);
  if (Platform.OS === "android" || SwipeRow === undefined || picked.length === 0) return children;
  return (
    <SwipeRow
      fill={{ rest: rest ?? theme.card, swiped: theme.borderStrong }}
      actions={picked.flatMap((row) => {
        const action = actions.find((candidate) => candidate.id === row.id);
        if (action === undefined) return [];
        const text = theme.destructiveForeground;
        return [
          {
            id: action.id,
            label: action.label,
            fill: swipeFillOf(action.tone ?? "neutral", theme),
            text,
            ...(SymbolControl !== undefined &&
              action.symbol !== undefined && {
                icon: <SymbolControl name={action.symbol} size={SWIPE_SYMBOL_SIZE} color={text} />,
              }),
            run: action.onPress,
          },
        ];
      })}
    >
      {children}
    </SwipeRow>
  );
}
