import { type ReactNode, useState } from "react";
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
  const [running, setRunning] = useState(false);
  // Blocked while the write runs: a second tap would send it twice.
  const run = async (): Promise<void> => {
    setRunning(true);
    try {
      await action.onTrigger(row);
    } finally {
      setRunning(false);
    }
  };
  return (
    <View style={styles.edge}>
      <NativeButton
        size="sm"
        variant={action.style ?? "secondary"}
        disabled={running || action.isDisabled?.(row) === true}
        onClick={() => triggerWithConfirm({ ...action, onTrigger: run }, row, t, reportFailure)}
        testId={testId}
      >
        {action.label}
      </NativeButton>
    </View>
  );
}
