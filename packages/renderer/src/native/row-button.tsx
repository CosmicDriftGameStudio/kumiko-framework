import { type ReactNode, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { NativeButton } from "./button.tsx";
import { triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";

const styles = StyleSheet.create({ edge: { paddingLeft: 8, paddingRight: 16 } });

/** A phone row has room for one button, so it is the first `display: "button"` action; every action stays in the menu. */
export function rowButtonOf(
  actions: readonly DataTableRowAction[],
  selecting: boolean,
): DataTableRowAction | undefined {
  // While selecting, a tap anywhere on the row chooses it.
  if (selecting) return undefined;
  return actions.find((action) => action.display === "button" && action.rowClick !== true);
}

/** Gives a row's button actions one shared lock, so the button, the menu and the swipe cannot send the same write twice. */
export function useSingleFlightRowActions(
  actions: readonly DataTableRowAction[],
): readonly DataTableRowAction[] {
  const [runningIds, setRunningIds] = useState<ReadonlySet<string>>(new Set());
  const running = useRef(new Set<string>());
  const mark = (id: string, on: boolean): void => {
    if (on) running.current.add(id);
    else running.current.delete(id);
    setRunningIds(new Set(running.current));
  };
  return actions.map((action) => {
    if (action.display !== "button") return action;
    return {
      ...action,
      isDisabled: (row) => runningIds.has(action.id) || action.isDisabled?.(row) === true,
      onTrigger: async (row) => {
        if (running.current.has(action.id)) return;
        mark(action.id, true);
        try {
          await action.onTrigger(row);
        } finally {
          mark(action.id, false);
        }
      },
    };
  });
}

export function RowButton({
  action,
  row,
  testId,
}: {
  readonly action: DataTableRowAction;
  readonly row: ListRowViewModel;
  readonly testId: string;
}): ReactNode {
  const t = useTranslation();
  const reportFailure = useReportRowFailure();
  return (
    <View style={styles.edge}>
      <NativeButton
        size="sm"
        variant={action.style ?? "secondary"}
        disabled={action.isDisabled?.(row) === true}
        onClick={() => triggerWithConfirm(action, row, t, reportFailure)}
        testId={testId}
      >
        {action.label}
      </NativeButton>
    </View>
  );
}
