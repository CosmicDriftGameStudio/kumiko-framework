import { Children, Fragment, isValidElement, type ReactNode } from "react";
import {
  Platform,
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from "react-native";
import { NativeText } from "./text.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

// Matches the web `sm` breakpoint; above it a tablet gets the contract's columns.
export const WIDE_LAYOUT_MIN_WIDTH = 640;

export function useIsWideLayout(): boolean {
  return useWindowDimensions().width >= WIDE_LAYOUT_MIN_WIDTH;
}

function isPlainText(node: ReactNode): node is string | number {
  return typeof node === "string" || typeof node === "number";
}

// A text primitive is a native `<Text>`, so it can stand inside the sentence around it.
function isInlinePart(node: ReactNode): boolean {
  return isPlainText(node) || (isValidElement(node) && node.type === NativeText);
}

/**
 * Strings and numbers become a styled `<Text>`; elements pass through. Mixed children keep their order:
 * a run of text and text primitives reads as one sentence, any other element stands between the runs.
 */
export function asText(
  node: ReactNode,
  style: StyleProp<TextStyle>,
  testId?: string | undefined,
): ReactNode {
  if (isPlainText(node)) {
    return (
      <Text style={style} testID={testId}>
        {node}
      </Text>
    );
  }
  const parts = flattenChildren(node);
  if (!parts.some(isPlainText)) return node;
  const runs: { readonly key: string; readonly inline: boolean; readonly parts: ReactNode[] }[] =
    [];
  for (const part of parts) {
    const inline = isInlinePart(part);
    const last = runs[runs.length - 1];
    if (inline && last?.inline === true) last.parts.push(part);
    else runs.push({ key: `run-${runs.length}`, inline, parts: [part] });
  }
  return (
    <>
      {runs.map((run) =>
        run.inline ? (
          <Text key={run.key} style={style} testID={run.key === "run-0" ? testId : undefined}>
            {run.parts}
          </Text>
        ) : (
          run.parts
        ),
      )}
    </>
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
    rowLine: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderRow,
    },
  }),
);

/** Where the content of a row starts and ends. On iOS the line between two rows keeps to it on both sides. */
export const ROW_CONTENT_INSET = 16;

/** The line above a row, drawn inside it; `inset` is where the row's text starts when a symbol stands before it. */
export function RowRule({ inset = ROW_CONTENT_INSET }: { readonly inset?: number }): ReactNode {
  const styles = useThemedStyles(ruleStyles);
  return (
    <View
      accessible={false}
      pointerEvents="none"
      style={[styles.rowLine, Platform.OS === "ios" && { left: inset, right: ROW_CONTENT_INSET }]}
    />
  );
}

/** `inset` starts the line at the text instead of the card edge. */
export function HairlineRule({ inset = 0 }: { readonly inset?: number } = {}): ReactNode {
  const styles = useThemedStyles(ruleStyles);
  const ios = Platform.OS === "ios";
  const start = ios ? Math.max(inset, ROW_CONTENT_INSET) : inset;
  return (
    <View
      accessible={false}
      style={[
        styles.line,
        start > 0 && { marginLeft: start },
        ios && { marginRight: ROW_CONTENT_INSET },
      ]}
    />
  );
}

/** Children as full-width rows with a hairline between each. */
export function RuledRows({ children }: { readonly children: ReactNode }): ReactNode {
  const rows = flattenChildren(children);
  return (
    <>
      {rows.map((row, index) => (
        <Fragment key={isValidElement(row) && row.key !== null ? row.key : index}>
          {index > 0 && <HairlineRule />}
          {row}
        </Fragment>
      ))}
    </>
  );
}
