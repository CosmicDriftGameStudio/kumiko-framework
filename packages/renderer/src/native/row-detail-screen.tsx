import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { type ReactNode, useEffect } from "react";
import { useHeaderBridge } from "./header-bridge.ts";
import { RowDetailView } from "./row-detail.tsx";
import type { RowDetailStore } from "./row-detail-store.ts";
import {
  headingFontOf,
  largeTitleOptions,
  ScreenHeaderContext,
  withHeadingFont,
} from "./screen-header.ts";
import { useNativeTheme } from "./theme.tsx";

type RowDetailNavigation = {
  readonly setOptions: (options: NativeStackNavigationOptions) => void;
  readonly isFocused: () => boolean;
  readonly goBack: () => void;
};

export function rowDetailTitleOptions(
  title: string | undefined,
  headingFont: string | undefined,
): NativeStackNavigationOptions {
  return title === undefined
    ? { title: "" }
    : { title, ...withHeadingFont(largeTitleOptions(title), headingFont) };
}

/** The stack route of the page behind a tapped row; it owns its navigation bar, so the edit action can sit there. */
export function RowDetailScreen({
  route,
  navigation,
  rowDetails,
}: {
  readonly route: { readonly params: { readonly detailKey: string } };
  readonly navigation: RowDetailNavigation;
  readonly rowDetails: RowDetailStore;
}): ReactNode {
  const detail = rowDetails.get(route.params.detailKey);
  const title = detail?.title;
  const headingFont = headingFontOf(useNativeTheme());
  const header = useHeaderBridge(navigation, largeTitleOptions, title);
  // The title of a record can arrive or change after the page is open.
  useEffect(() => {
    if (title !== undefined) navigation.setOptions(rowDetailTitleOptions(title, headingFont));
  }, [navigation, title, headingFont]);
  if (detail === undefined) return null;
  // An action that navigated has left this page on its own; only one that stayed puts it back.
  return (
    <ScreenHeaderContext value={header}>
      <RowDetailView
        detail={detail}
        onActionDone={() => {
          if (navigation.isFocused()) navigation.goBack();
        }}
      />
    </ScreenHeaderContext>
  );
}
