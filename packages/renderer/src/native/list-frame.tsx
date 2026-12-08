import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { NativeFab } from "./fab.tsx";
import { type CreateAction, runCreateAction } from "./list-header.tsx";
import { useReportRowFailure } from "./row-actions.ts";
import { type RowSelection, RowSelectionContext, type SelectionBarModel } from "./row-selection.ts";
import { SelectionBar } from "./selection-bar.tsx";

const frameStyles = StyleSheet.create({ fill: { flex: 1 } });

/**
 * Android's frame around a list: the selection context, the in-list bar when the navigation header does not
 * hold it, and the floating action button for the list's own create action. iOS has no selection: the list stays bare.
 */
export function ListFrame({
  selection,
  inListBar,
  selecting,
  create,
  children,
}: {
  readonly selection: RowSelection | undefined;
  readonly inListBar: SelectionBarModel | undefined;
  readonly selecting: boolean;
  readonly create: CreateAction | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const reportFailure = useReportRowFailure();
  if (selection === undefined) return children;
  const showFab = create !== undefined && !create.disabled && !selecting;
  return (
    <RowSelectionContext value={selection}>
      <View style={frameStyles.fill}>
        {inListBar === undefined ? null : <SelectionBar bar={inListBar} />}
        {children}
        {showFab ? (
          <NativeFab
            label={create.label}
            targets={[
              {
                key: "create",
                label: create.label,
                onPress: () => runCreateAction(create, reportFailure),
              },
            ]}
          />
        ) : null}
      </View>
    </RowSelectionContext>
  );
}
