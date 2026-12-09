import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { NativeFab } from "./fab.tsx";
import { type CreateAction, runCreateAction } from "./list-header.tsx";
import { useReportRowFailure } from "./row-actions.ts";
import { type RowSelection, RowSelectionContext, type SelectionBarModel } from "./row-selection.ts";
import { SelectionBar } from "./selection-bar.tsx";
import { SelectionToolbar } from "./selection-toolbar.tsx";

const frameStyles = StyleSheet.create({ fill: { flex: 1 } });

/**
 * Android's frame around a list: the selection context, the in-list bar when the navigation header does not
 * hold it, and the floating action button for the list's own create action. On iOS the select mode's toolbar
 * stands at the foot of the list.
 */
export function ListFrame({
  selection,
  inListBar,
  selecting,
  create,
  toolbar,
  children,
}: {
  readonly selection: RowSelection | undefined;
  readonly inListBar: SelectionBarModel | undefined;
  readonly selecting: boolean;
  readonly create: CreateAction | undefined;
  /** iOS select mode: the bar whose actions the toolbar at the foot shows. */
  readonly toolbar?: SelectionBarModel | undefined;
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
        {toolbar === undefined ? null : <SelectionToolbar bar={toolbar} />}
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
