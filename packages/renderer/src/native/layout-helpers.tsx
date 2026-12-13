import { Children, Fragment, isValidElement, type ReactNode } from "react";
import {
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from "react-native";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

// Matches the web `sm` breakpoint; above it a tablet gets the contract's columns.
export const WIDE_LAYOUT_MIN_WIDTH = 640;

export function useIsWideLayout(): boolean {
  return useWindowDimensions().width >= WIDE_LAYOUT_MIN_WIDTH;
}

/** Strings and numbers become a styled `<Text>`; elements pass through. */
export function asText(
  node: ReactNode,
  style: StyleProp<TextStyle>,
  testId?: string | undefined,
): ReactNode {
  return typeof node === "string" || typeof node === "number" ? (
    <Text style={style} testID={testId}>
      {node}
    </Text>
  ) : (
    node
  );
}

export function isRenderedNode(node: ReactNode): boolean {
  return node !== null && node !== undefined && node !== false && node !== "";
}

/** Children as a flat list: fragments are opened, empty nodes dropped. */
export function flattenChildren(children: ReactNode): readonly ReactNode[] {
  return Children.toArray(children).flatMap((child) =>
    isValidElement<{ readonly children?: ReactNode }>(child) && child.type === Fragment
      ? flattenChildren(child.props.children)
      : [child],
  );
}

const ruleStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    line: { height: StyleSheet.hairlineWidth, backgroundColor: colors.borderStrong },
  }),
);

/** `inset` starts the line at the text instead of the card edge. */
export function HairlineRule({ inset = 0 }: { readonly inset?: number } = {}): ReactNode {
  const styles = useThemedStyles(ruleStyles);
  return <View accessible={false} style={[styles.line, inset > 0 && { marginLeft: inset }]} />;
}

/** Children as full-width rows with a hairline between each; `inset` starts the lines at the text. */
export function RuledRows({
  children,
  inset = 0,
}: {
  readonly children: ReactNode;
  readonly inset?: number;
}): ReactNode {
  const rows = flattenChildren(children);
  return (
    <>
      {rows.map((row, index) => (
        <Fragment key={isValidElement(row) && row.key !== null ? row.key : index}>
          {index > 0 && <HairlineRule inset={inset} />}
          {row}
        </Fragment>
      ))}
    </>
  );
}
