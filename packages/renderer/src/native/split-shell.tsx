import { Fragment, type ReactNode, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AppSchema } from "../app/feature-schema.ts";
import type { NavRoute } from "../app/nav.tsx";
import type { NavNode } from "../headless/index.ts";
import { useTranslation } from "../index.ts";
import type { HomeCreateEntry } from "./home-create-menu.ts";
import type { HomeDashboard } from "./home-groups.ts";
import { HomeList } from "./native-home.tsx";
import { NativeNavigation } from "./navigation.tsx";
import type { StackRoute } from "./navigation-stack.ts";
import { HOME_SCREEN_ID } from "./shell-shared.ts";
import { SidebarVisibleContext } from "./sidebar-visible-context.ts";
import { drawnSidebarWidthOf } from "./sidebar-width.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

/** What the detail column shows; a new serial rebuilds its stack even when the same entry is picked again. */
export type SplitSelection = {
  readonly route: NavRoute;
  readonly serial: number;
  /** Pages the detail column starts with instead of just the route, e.g. carried over from the narrow layout. */
  readonly stack?: readonly StackRoute[];
};

const columnStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    row: { flex: 1, flexDirection: "row", backgroundColor: colors.background },
    sidebar: { backgroundColor: colors.secondary },
    hidden: { display: "none" },
    divider: { width: StyleSheet.hairlineWidth, backgroundColor: colors.borderStrong },
    detail: { flex: 1 },
    toolbar: { flexDirection: "row", paddingHorizontal: 16, paddingBottom: 4 },
  }),
);

// Without a system split the core lays out the two columns itself; its toggle sits above the detail's own header.
function DrawnColumns({
  sidebar,
  detail,
}: {
  readonly sidebar: ReactNode;
  readonly detail: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(columnStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const insets = useSafeAreaInsets();
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const windowSize = useWindowDimensions();
  return (
    <View style={styles.row} testID="split-drawn">
      <View
        style={[
          styles.sidebar,
          { width: drawnSidebarWidthOf(windowSize) },
          !sidebarVisible && styles.hidden,
        ]}
      >
        {sidebar}
      </View>
      {sidebarVisible ? <View style={styles.divider} /> : null}
      <View style={styles.detail}>
        <View style={[styles.toolbar, { paddingTop: insets.top }]}>
          <Pressable
            role="button"
            testID="sidebar-toggle"
            accessibilityLabel={t("kumiko.native.sidebar.toggle")}
            aria-expanded={sidebarVisible}
            hitSlop={8}
            onPress={() => setSidebarVisible((visible) => !visible)}
          >
            <ControlSymbol name="sidebar-left" size={22} color={theme.primary} />
          </Pressable>
        </View>
        <SidebarVisibleContext value={sidebarVisible}>{detail}</SidebarVisibleContext>
      </View>
    </View>
  );
}

/** The wide layout: the menu as a sidebar with its own header, the picked screen's stack beside it. */
export function SplitShell({
  features,
  nodes,
  homeDashboard,
  homeCreateEntries,
  title,
  selection,
  markedScreenId,
  onSelect,
  renderDetail,
}: {
  readonly features: AppSchema["features"];
  readonly nodes: readonly NavNode[];
  readonly homeDashboard: HomeDashboard | undefined;
  readonly homeCreateEntries?: readonly HomeCreateEntry[] | undefined;
  readonly title: string;
  readonly selection: SplitSelection;
  /** The sidebar entry shown as selected: the detail stack's top page when it is a menu entry, else the picked one. */
  readonly markedScreenId: string;
  readonly onSelect: (route: NavRoute) => void;
  readonly renderDetail: (route: NavRoute) => ReactNode;
}): ReactNode {
  const { Split } = useSystemControls();
  const [systemSidebarShown, setSystemSidebarShown] = useState(true);
  const sidebar = (
    <NativeNavigation
      initialRoute={{ screenId: HOME_SCREEN_ID }}
      transparent
      features={features}
      titleFor={() => title}
      largeTitleFor={() => true}
      renderScreen={() => (
        <HomeList
          nodes={nodes}
          features={features}
          homeDashboard={homeDashboard}
          createEntries={homeCreateEntries}
          sidebar={{
            selectedScreenId: markedScreenId,
            onSelect,
            searchInList: Split !== undefined,
          }}
        />
      )}
    />
  );
  const detailPages = <Fragment key={selection.serial}>{renderDetail(selection.route)}</Fragment>;
  return Split === undefined ? (
    <DrawnColumns sidebar={sidebar} detail={detailPages} />
  ) : (
    <Split
      sidebar={sidebar}
      detail={
        <SidebarVisibleContext value={systemSidebarShown}>{detailPages}</SidebarVisibleContext>
      }
      onSidebarVisibleChange={setSystemSidebarShown}
    />
  );
}
