import { type ReactNode, useContext } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useOptionalTranslation } from "../i18n.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { type FieldChrome, FieldChromeContext } from "./field-context.ts";
import { fontFamilyStyle } from "./palette.ts";
import { isSystemLook } from "./system-look.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

export const fieldRowStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: FIELD_MIN_HEIGHT,
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 12,
    },
    label: {
      flexShrink: 1,
      fontSize: FIELD_FONT_SIZE,
      color: colors.foreground,
      ...font,
    },
    // The only width limit of the name: a second percentage on the text would count from this box and break words.
    labelBox: {
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 0,
      maxWidth: "55%",
      gap: 8,
    },
    // A switch is narrow: its name gets the rest of the row, otherwise long names wrap early or break inside a word.
    labelBoxBesideSwitch: { flex: 1, maxWidth: "100%" },
    valueSwitch: { flex: 0 },
    // Without a flex basis of 0 the value keeps its own width and moves under a name it does not fit beside.
    // alignContent keeps a single line centred, which alignItems no longer does once a row may wrap.
    rowWrapping: { flexWrap: "wrap", alignContent: "center", rowGap: 4 },
    labelBoxWrapping: { maxWidth: "100%" },
    valueWrapping: {
      flexGrow: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
    },
    labelError: { color: colors.destructive },
    locked: { flex: 1, fontSize: FIELD_FONT_SIZE, color: colors.mutedForeground, ...font },
    lockedValue: {
      flex: 1,
      textAlign: "right",
      fontSize: FIELD_FONT_SIZE,
      color: colors.mutedForeground,
      ...font,
    },
    value: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 8,
    },
  });
});

/** The chrome of a field whose control draws its own row; undefined for a stacked field. */
export function useFieldChrome(): FieldChrome | undefined {
  return useContext(FieldChromeContext);
}

export function FieldRowLabel({
  chrome,
  onPress,
  wraps = false,
}: {
  readonly chrome: FieldChrome;
  readonly onPress?: (() => void) | undefined;
  readonly wraps?: boolean;
}): ReactNode {
  const styles = useThemedStyles(fieldRowStyles);
  return (
    <View
      style={[
        styles.labelBox,
        chrome.shape === "switch" && styles.labelBoxBesideSwitch,
        wraps && styles.labelBoxWrapping,
      ]}
    >
      <Text
        nativeID={chrome.labelId}
        onPress={onPress}
        style={[styles.label, chrome.hasError && styles.labelError]}
      >
        {chrome.label}
      </Text>
    </View>
  );
}

/** Name on the left, the control on the right. */
export function FieldRow({
  chrome,
  onLabelPress,
  wrapsWhenNarrow = false,
  children,
}: {
  readonly chrome: FieldChrome;
  /** A tap on the name acts on the control, like a system form row. */
  readonly onLabelPress?: (() => void) | undefined;
  /** For a control of fixed width, which would otherwise spill over the name. */
  readonly wrapsWhenNarrow?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(fieldRowStyles);
  return (
    <View style={[styles.row, wrapsWhenNarrow && styles.rowWrapping]}>
      <FieldRowLabel chrome={chrome} onPress={onLabelPress} wraps={wrapsWhenNarrow} />
      <View
        style={
          wrapsWhenNarrow
            ? styles.valueWrapping
            : [styles.value, chrome.shape === "switch" && styles.valueSwitch]
        }
      >
        {children}
      </View>
    </View>
  );
}

/** A required line or multi-line input shows "Required" as its placeholder (an outlined field marks it with a star on the label instead; the iPhone system look shows none, its empty cell is the invitation). */
export function useInputPlaceholder(explicit: string | undefined): string | undefined {
  const chrome = useFieldChrome();
  const t = useOptionalTranslation();
  const systemLook = isSystemLook(useNativeTheme());
  if (chrome?.outlined === true || systemLook) return explicit;
  if (chrome?.shape === "line" || chrome?.shape === "area") {
    const required = chrome.required ? t?.("kumiko.field.required-placeholder") : undefined;
    return explicit ?? required;
  }
  return explicit;
}

/** A locked line reads as one sentence, "Name: value", except on the iPhone system look: name left, value right, like a system settings row. */
export function LockedFieldRow({
  chrome,
  text,
}: {
  readonly chrome: FieldChrome;
  readonly text: string;
}): ReactNode {
  const styles = useThemedStyles(fieldRowStyles);
  if (isSystemLook(useNativeTheme())) {
    return (
      <View style={styles.row} accessible accessibilityLabel={`${chrome.label}, ${text}`}>
        <FieldRowLabel chrome={chrome} />
        <Text style={styles.lockedValue}>{text}</Text>
      </View>
    );
  }
  return (
    <View style={styles.row}>
      <Text nativeID={chrome.labelId} style={styles.locked}>{`${chrome.label}: ${text}`}</Text>
    </View>
  );
}
