import { type ReactNode, useContext } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useOptionalTranslation } from "../i18n.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { type FieldChrome, FieldChromeContext } from "./field-context.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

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
      flexShrink: 0,
      maxWidth: "55%",
      fontSize: FIELD_FONT_SIZE,
      color: colors.foreground,
      ...font,
    },
    labelError: { color: colors.destructive },
    changed: { fontSize: 12, color: colors.statusActive, ...font },
    locked: { flex: 1, fontSize: FIELD_FONT_SIZE, color: colors.mutedForeground, ...font },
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
}: {
  readonly chrome: FieldChrome;
  readonly onPress?: (() => void) | undefined;
}): ReactNode {
  const styles = useThemedStyles(fieldRowStyles);
  const t = useOptionalTranslation();
  return (
    <Text
      nativeID={chrome.labelId}
      onPress={onPress}
      style={[styles.label, chrome.hasError && styles.labelError]}
    >
      {chrome.label}
      {chrome.changed !== undefined && (
        <Text testID={chrome.changed.testId} style={styles.changed}>
          {` ${t?.("kumiko.form.changed") ?? ""}`}
        </Text>
      )}
    </Text>
  );
}

/** Name on the left, the control on the right. */
export function FieldRow({
  chrome,
  onLabelPress,
  children,
}: {
  readonly chrome: FieldChrome;
  /** A tap on the name acts on the control, like a system form row. */
  readonly onLabelPress?: (() => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(fieldRowStyles);
  return (
    <View style={styles.row}>
      <FieldRowLabel chrome={chrome} onPress={onLabelPress} />
      <View style={styles.value}>{children}</View>
    </View>
  );
}

/** A multi-line input has no name row, so its name is the placeholder; a required line shows "Required" (an outlined field marks it with a star on the label instead). */
export function useInputPlaceholder(explicit: string | undefined): string | undefined {
  const chrome = useFieldChrome();
  const t = useOptionalTranslation();
  if (chrome?.outlined === true) return explicit ?? chrome.placeholder;
  if (chrome?.shape === "area") return explicit ?? chrome.placeholder;
  if (chrome?.shape === "line") {
    const required = chrome.required ? t?.("kumiko.field.required-placeholder") : undefined;
    return explicit ?? chrome.placeholder ?? required;
  }
  return explicit;
}

/** A locked line reads as one sentence, "Name: value"; the required star is for fields to fill in. */
export function LockedFieldRow({
  chrome,
  text,
}: {
  readonly chrome: FieldChrome;
  readonly text: string;
}): ReactNode {
  const styles = useThemedStyles(fieldRowStyles);
  return (
    <View style={styles.row}>
      <Text nativeID={chrome.labelId} style={styles.locked}>{`${chrome.label}: ${text}`}</Text>
    </View>
  );
}
