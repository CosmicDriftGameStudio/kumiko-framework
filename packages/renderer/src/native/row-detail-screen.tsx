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
  // Like a list screen: the large title is switched on after the screen is up, which is when the system shows it.
  useEffect(() => {
    if (title !== undefined)
      navigation.setOptions({
        title,
        ...withHeadingFont(largeTitleOptions(title), headingFont),
      });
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
