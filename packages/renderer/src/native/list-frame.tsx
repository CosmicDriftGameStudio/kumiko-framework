import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { NativeFab } from "./fab.tsx";
import { type CreateAction, createLabelOf, runCreateAction } from "./list-header.tsx";
import { useReportRowFailure } from "./row-actions.ts";
import { type RowSelection, RowSelectionContext, type SelectionBarModel } from "./row-selection.ts";
import { SelectionBar } from "./selection-bar.tsx";
import { SelectionToolbar } from "./selection-toolbar.tsx";

const frameStyles = StyleSheet.create({ fill: { flex: 1 } });

/**
 * The frame around a list on both platforms: the selection context, then per platform. Android adds the in-list
 * bar when the navigation header does not hold it and the floating action button for the list's create action.
 * iOS adds the select mode's toolbar at the foot of the list and has no floating button, its create sits in the bar.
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
  // iOS lists put create in the navigation bar (headerButtonsOf); a floating button would repeat it under the search.
  const showFab = Platform.OS === "android" && create !== undefined && !selecting;
  return (
    <RowSelectionContext value={selection}>
      <View style={frameStyles.fill}>
        {inListBar === undefined ? null : <SelectionBar bar={inListBar} />}
        {children}
        {toolbar === undefined ? null : <SelectionToolbar bar={toolbar} />}
        {showFab ? (
          <NativeFab
            label={createLabelOf(create)}
            targets={[
              {
                key: "create",
                label: create.label,
                disabled: create.disabled,
                onPress: () => runCreateAction(create, reportFailure),
              },
            ]}
          />
        ) : null}
      </View>
    </RowSelectionContext>
  );
}
