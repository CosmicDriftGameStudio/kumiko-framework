import { isValidElement, type ReactNode, useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { ButtonProps } from "../primitives.tsx";
import { flattenChildren } from "./layout-helpers.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { SearchCapsuleContext } from "./search-capsule.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

// The neutral list names its create button by this test id; there is no other marker on it.
const LIST_CREATE_TEST_ID = "render-list-create";

type CreateAction = {
  readonly label: string | undefined;
  readonly onPress: (() => void | Promise<void>) | undefined;
  readonly disabled: boolean;
};

/** Takes the create button out of the toolbar's end slot; what is left stays in the list. */
export function splitCreateAction(toolbarEnd: ReactNode): {
  readonly create: CreateAction | undefined;
  readonly rest: readonly ReactNode[];
} {
  let create: CreateAction | undefined;
  const rest: ReactNode[] = [];
  for (const node of flattenChildren(toolbarEnd)) {
    if (
      create === undefined &&
      isValidElement<ButtonProps>(node) &&
      node.props.testId === LIST_CREATE_TEST_ID
    ) {
      const { ariaLabel, children, onClick, disabled, loading } = node.props;
      create = {
        label: ariaLabel ?? (typeof children === "string" ? children : undefined),
        onPress: onClick,
        disabled: disabled === true || loading === true,
      };
    } else {
      rest.push(node);
    }
  }
  return { create, rest };
}

const headerStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    plus: { minWidth: 44, height: 44, alignItems: "center", justifyContent: "center" },
    plusGlyph: {
      fontSize: 30,
      lineHeight: 34,
      color: colors.primary,
      ...fontFamilyStyle(colors.fontFamily),
    },
    dim: { opacity: 0.4 },
    searchBar: {
      paddingHorizontal: 16,
      paddingTop: 8,
      backgroundColor: colors.background,
    },
  }),
);

/** The "+" of a list in the navigation header. */
export function ListCreateButton({ action }: { readonly action: CreateAction }): ReactNode {
  const styles = useThemedStyles(headerStyles);
  return (
    <Pressable
      role="button"
      testID={LIST_CREATE_TEST_ID}
      accessibilityLabel={action.label}
      accessibilityState={{ disabled: action.disabled }}
      disabled={action.disabled}
      style={[styles.plus, action.disabled && styles.dim]}
      onPress={() => void action.onPress?.()}
    >
      <Text style={styles.plusGlyph}>+</Text>
    </Pressable>
  );
}

function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (event) =>
      setHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
      setHeight(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

// The screen ends at the bottom edge, so the keyboard height lifts the bar exactly, with no header offset to know.
// ponytail: the system search field, once the search arrives as a value instead of a finished element
export function PinnedSearch({
  bottomInset,
  children,
}: {
  readonly bottomInset: number;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(headerStyles);
  const keyboardHeight = useKeyboardHeight();
  return (
    <View
      testID="list-search"
      style={[
        styles.searchBar,
        {
          paddingBottom: keyboardHeight > 0 ? 8 : Math.max(bottomInset, 8),
          marginBottom: keyboardHeight,
        },
      ]}
    >
      <SearchCapsuleContext value>{children}</SearchCapsuleContext>
    </View>
  );
}
