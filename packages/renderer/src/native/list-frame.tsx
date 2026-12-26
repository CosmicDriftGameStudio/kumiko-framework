import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "../i18n.tsx";
import { aboveFabBottom, NativeFab } from "./fab.tsx";
import { type CreateAction, createLabelOf, runCreateAction } from "./list-header.tsx";
import { useReportRowFailure } from "./row-actions.ts";
import { type RowSelection, RowSelectionContext, type SelectionBarModel } from "./row-selection.ts";
import { SelectionBar } from "./selection-bar.tsx";
import { SelectionToolbar } from "./selection-toolbar.tsx";
import { useToastClearance } from "./toast.tsx";

const frameStyles = StyleSheet.create({
  fill: { flex: 1 },
  noticeLane: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
    pointerEvents: "box-none",
  },
});

// iOS: clears the search field or tab bar at the foot of the page. Android without a floating button: the foot.
const NOTICE_BOTTOM_IOS = 60;
const NOTICE_BOTTOM_ANDROID = 40;

/** Floats over the list, so it moves no row and stays in sight however far the list is scrolled. */
function FloatingNotice({
  aboveFab,
  children,
}: {
  readonly aboveFab: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const insets = useSafeAreaInsets();
  const toastClearance = useToastClearance() ?? 0;
  const resting =
    Platform.OS === "android" ? NOTICE_BOTTOM_ANDROID : insets.bottom + NOTICE_BOTTOM_IOS;
  return (
    <View
      testID="list-notice"
      style={[
        frameStyles.noticeLane,
        { bottom: aboveFab ? aboveFabBottom(toastClearance) : Math.max(resting, toastClearance) },
      ]}
    >
      {children}
    </View>
  );
}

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
  scrolled,
  toolbar,
  notice,
  children,
}: {
  readonly selection: RowSelection | undefined;
  readonly inListBar: SelectionBarModel | undefined;
  readonly selecting: boolean;
  readonly create: CreateAction | undefined;
  /** The floating button shrinks to its symbol, so it covers less of the rows. */
  readonly scrolled?: boolean;
  /** iOS select mode: the bar whose actions the toolbar at the foot shows. */
  readonly toolbar?: SelectionBarModel | undefined;
  /** Hidden in select mode, whose bar takes the foot of the list. */
  readonly notice?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const reportFailure = useReportRowFailure();
  const t = useTranslation();
  // iOS lists put create in the navigation bar (useScreenListHeader); a floating button would repeat it under the search.
  const showFab = Platform.OS === "android" && create !== undefined && !selecting;
  const floatingNotice =
    notice === undefined || selecting ? null : (
      <FloatingNotice aboveFab={showFab}>{notice}</FloatingNotice>
    );
  // react-native-web has no row selection, and the list stands in the same place with and without a notice.
  if (selection === undefined) {
    return (
      <View style={frameStyles.fill}>
        {children}
        {floatingNotice}
      </View>
    );
  }
  return (
    <RowSelectionContext value={selection}>
      <View style={frameStyles.fill}>
        {inListBar === undefined ? null : <SelectionBar bar={inListBar} />}
        {children}
        {toolbar === undefined ? null : <SelectionToolbar bar={toolbar} />}
        {floatingNotice}
        {showFab ? (
          <NativeFab
            label={
              create.more === undefined ? createLabelOf(create) : t("kumiko.native.home.create")
            }
            compact={scrolled}
            targets={[create, ...(create.more ?? [])].map((action, index) => ({
              key: index === 0 ? "create" : `create-${index}`,
              label: action.label,
              // A single button already speaks its reason with the label.
              subtitle: create.more === undefined ? undefined : action.disabledReason,
              disabled: action.disabled,
              iconKey: action.iconKey,
              plus: action.plus,
              onPress: () => runCreateAction(action, reportFailure),
            }))}
          />
        ) : null}
      </View>
    </RowSelectionContext>
  );
}
