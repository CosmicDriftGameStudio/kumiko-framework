import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  StyleSheet,
  Text,
} from "react-native";
import { type CollapsingControl, LARGE_TITLE_HEIGHT } from "./header-spec.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

export const CollapsingTitleContext = createContext<CollapsingControl | undefined>(undefined);

const titleStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    large: {
      minHeight: LARGE_TITLE_HEIGHT,
      paddingHorizontal: 16,
      paddingBottom: 12,
      textAlignVertical: "bottom",
      fontSize: 28,
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
  }),
);

function LargeTitle({ title }: { readonly title: string }): ReactNode {
  const styles = useThemedStyles(titleStyles);
  return (
    <Text role="heading" testID="large-title" numberOfLines={2} style={styles.large}>
      {title}
    </Text>
  );
}

/**
 * Android's medium top app bar: the page's first row is a large title, and the scroll offset it reports
 * collapses it into the bar's small title. Elsewhere, and without a stack entry that owns the bar, it does nothing.
 */
export function useCollapsingTitle(enabled: boolean): {
  readonly onScroll: ((event: NativeSyntheticEvent<NativeScrollEvent>) => void) | undefined;
  readonly largeTitle: ReactNode;
} {
  const control = useContext(CollapsingTitleContext);
  const collapsible = enabled && Platform.OS === "android" ? control : undefined;
  const setActive = collapsible?.setActive;
  const scrollY = collapsible?.scrollY;
  useEffect(() => {
    if (setActive === undefined) return;
    setActive(true);
    return () => setActive(false);
  }, [setActive]);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollY?.setValue(event.nativeEvent.contentOffset.y);
    },
    [scrollY],
  );
  return useMemo(
    () => ({
      onScroll: collapsible === undefined ? undefined : onScroll,
      largeTitle: collapsible === undefined ? null : <LargeTitle title={collapsible.title} />,
    }),
    [collapsible, onScroll],
  );
}
