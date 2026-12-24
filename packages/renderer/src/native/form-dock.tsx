import { createContext, type ReactNode, useContext, useLayoutEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const dockStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    dock: {
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 8,
      backgroundColor: colors.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderStrong,
    },
  }),
);

type SetDocked = (node: ReactNode) => void;

/** Set by a sheet: what a form docks stands below the sheet's scrolling content. */
export const SheetDockContext = createContext<SetDocked | undefined>(undefined);

export const DockSlotContext = createContext<SetDocked>(() => {});

/** Hands its content up to the form or sheet, which draws it below the scrolling fields. */
export function HandedUpDock({ children }: { readonly children: ReactNode }): ReactNode {
  const setDocked = useContext(DockSlotContext);
  useLayoutEffect(() => setDocked(children), [children, setDocked]);
  useLayoutEffect(() => () => setDocked(null), [setDocked]);
  return null;
}

export function DockArea({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(dockStyles);
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const { height: windowHeight } = useWindowDimensions();
  const [bottomEdge, setBottomEdge] = useState<number | undefined>(undefined);
  if (children === null) return null;
  // The keyboard is measured from the window's top, this view from its page's: a sheet starts further down.
  const pageTop = bottomEdge === undefined ? 0 : Math.max(0, windowHeight - bottomEdge);
  return (
    // Android's window already shrinks above the keyboard (KeyboardRoom); iOS does not.
    <KeyboardAvoidingView
      behavior="padding"
      enabled={Platform.OS === "ios"}
      keyboardVerticalOffset={Platform.OS === "ios" && Platform.isPad ? pageTop / 2 : pageTop}
      onLayout={({ nativeEvent: { layout } }) =>
        // The first layouts of a rising sheet are still too short; the keyboard's padding never moves this edge.
        setBottomEdge((edge) => Math.max(edge ?? 0, layout.y + layout.height))
      }
    >
      <View testID="form-dock" style={[styles.dock, { paddingBottom: 8 + bottomInset }]}>
        {children}
      </View>
    </KeyboardAvoidingView>
  );
}
