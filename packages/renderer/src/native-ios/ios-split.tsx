import type { ReactNode } from "react";
import { SafeAreaView, Split } from "react-native-screens/experimental";
import type { NativeSystemControls } from "../native/system-controls.ts";

// The column count is fixed at two; the core only mounts this on a wide window, so the sidebar sits beside the detail in both orientations.
const COLUMN_METRICS = {
  minimumPrimaryColumnWidth: 280,
  maximumPrimaryColumnWidth: 400,
  preferredPrimaryColumnWidthOrFraction: 0.33,
};

/** The system split view (UISplitViewController): its own button hides and shows the sidebar. Needs the pods built with RNS_GAMMA_ENABLED. */
export function IosSplit({
  sidebar,
  detail,
  onSidebarVisibleChange,
}: {
  readonly sidebar: ReactNode;
  readonly detail: ReactNode;
  readonly onSidebarVisibleChange?: ((visible: boolean) => void) | undefined;
}): ReactNode {
  return (
    <Split.Host
      primaryBackgroundStyle="sidebar"
      preferredSplitBehavior="tile"
      preferredDisplayMode="oneBesideSecondary"
      displayModeButtonVisibility="always"
      presentsWithGesture
      topColumnForCollapsing="primary"
      columnMetrics={COLUMN_METRICS}
      onDisplayModeWillChange={(event) =>
        onSidebarVisibleChange?.(event.nativeEvent.nextDisplayMode !== SIDEBAR_FOLDED_MODE)
      }
    >
      <Split.Column>{sidebar}</Split.Column>
      <Split.Column>{detail}</Split.Column>
    </Split.Host>
  );
}

const SIDEBAR_FOLDED_MODE = "secondaryOnly";
const SIDE_INSETS = { left: true, right: true };

/** On iOS 26 the sidebar floats over a detail column that spans the whole window; its content stays clear of it by the column's side safe-area inset. */
export function IosSplitInset({ children }: { readonly children: ReactNode }): ReactNode {
  return <SafeAreaView edges={SIDE_INSETS}>{children}</SafeAreaView>;
}

export const iosSplitControls: NativeSystemControls = {
  Split: IosSplit,
  SplitInset: IosSplitInset,
};
