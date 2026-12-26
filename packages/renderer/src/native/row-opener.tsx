import type { ReactNode } from "react";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";
import {
  type SystemMenuAction,
  type SystemMenuPreview,
  useSystemControls,
} from "./system-controls.ts";

export function systemMenuActionsOf(
  actions: readonly DataTableRowAction[],
  row: ListRowViewModel,
): readonly SystemMenuAction[] {
  return actions.map((action) => ({
    id: action.id,
    title: action.label,
    destructive: action.style === "danger",
    disabled: action.isDisabled?.(row) === true,
    ...(action.icon !== undefined && { symbol: action.icon }),
  }));
}

// Inside the menu's fill wrapper the row cannot flex itself, so it stretches across it.
const fillWrapper = { flex: 0, alignSelf: "stretch" } as const;

const keepHoldFromTapping = (): void => {};

/** The tappable body of a row; with a system menu a long hold opens all actions instead of a tap. */
export function RowOpener({
  testID,
  style,
  lineStyle,
  onPress,
  row,
  actions,
  onHold,
  preview,
  children,
}: {
  readonly testID: string;
  readonly style: StyleProp<ViewStyle>;
  /** How the row shares its line with a button; it belongs on the outermost view, which with a system menu is the menu's wrapper. */
  readonly lineStyle?: StyleProp<ViewStyle>;
  readonly onPress: () => void;
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  /** A long hold calls this instead of opening the menu (Android starts the multi-select). */
  readonly onHold?: () => void;
  readonly preview?: SystemMenuPreview;
  readonly children: ReactNode;
}): ReactNode {
  const { Menu } = useSystemControls();
  const t = useTranslation();
  const reportFailure = useReportRowFailure();
  const holdsMenu = Menu !== undefined && actions.length > 0 && onHold === undefined;
  const button = (
    <Pressable
      role="button"
      testID={testID}
      style={holdsMenu ? [style, fillWrapper] : [style, lineStyle]}
      onPress={onPress}
      // A pressable with a long-press handler does not report the tap that ends a long hold.
      onLongPress={onHold ?? (holdsMenu ? keepHoldFromTapping : undefined)}
    >
      {children}
    </Pressable>
  );
  if (Menu === undefined || !holdsMenu) return button;
  return (
    <Menu
      onLongPress
      fill
      fillStyle={lineStyle}
      {...(preview !== undefined && { preview })}
      actions={systemMenuActionsOf(actions, row)}
      onPick={(id) => {
        const action = actions.find((candidate) => candidate.id === id);
        if (action !== undefined) triggerWithConfirm(action, row, t, reportFailure);
      }}
    >
      {button}
    </Menu>
  );
}
