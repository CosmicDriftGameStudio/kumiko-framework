import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { groupOptions } from "../headless/option-groups.ts";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { androidSectionHeading, sectionHeadingStyle } from "./section-heading.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

export type ChoiceOption = {
  readonly value: string;
  readonly label: string;
  readonly description?: string | undefined;
  readonly group?: string | undefined;
  readonly disabled?: boolean | undefined;
};

type RawOption = string | ChoiceOption;

export function toChoiceOptions(options: readonly RawOption[]): readonly ChoiceOption[] {
  return options.map((option) =>
    typeof option === "string" ? { value: option, label: option } : option,
  );
}

export const choiceListStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    section: { gap: 6 },
    heading: {
      paddingHorizontal: 16,
      fontSize: 13,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: colors.mutedForeground,
      ...font,
    },
    headingAndroid: androidSectionHeading(colors),
    group: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      borderWidth: 1,
      borderColor: colors.borderRow,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: FIELD_MIN_HEIGHT,
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    rowRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    rowDim: { opacity: 0.5 },
    texts: { flex: 1, gap: 2 },
    marker: {
      width: 22,
      height: 22,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: colors.mutedForeground,
    },
    markerRound: { borderRadius: 11 },
    markerSquare: { borderRadius: 4 },
    markerOn: { borderColor: colors.primary },
    markerFilled: { backgroundColor: colors.primary },
    markerDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
    match: { fontWeight: "700" },
    label: { fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
    description: { fontSize: 13, color: colors.mutedForeground, ...font },
  });
});

/** "check" ends the row with a tick; Android's radio and checkbox stand before the text. */
export type ChoiceMarker = "check" | "radio" | "checkbox";

export function SelectionMarker({
  kind,
  selected,
}: {
  readonly kind: "radio" | "checkbox";
  readonly selected: boolean;
}): ReactNode {
  const styles = useThemedStyles(choiceListStyles);
  const theme = useNativeTheme();
  const testID = selected ? "choice-marker-on" : "choice-marker-off";
  if (kind === "radio") {
    return (
      <View
        style={[styles.marker, styles.markerRound, selected ? styles.markerOn : undefined]}
        testID={testID}
      >
        {selected ? <View style={styles.markerDot} /> : null}
      </View>
    );
  }
  return (
    <View
      style={[
        styles.marker,
        styles.markerSquare,
        selected ? styles.markerOn : undefined,
        selected ? styles.markerFilled : undefined,
      ]}
      testID={testID}
    >
      {selected ? <ControlSymbol name="check" size={14} color={theme.primaryForeground} /> : null}
    </View>
  );
}

/** The label with the part that matches the query in bold; no query leaves it plain. */
export function HighlightedLabel({
  label,
  query,
}: {
  readonly label: string;
  readonly query: string;
}): ReactNode {
  const styles = useThemedStyles(choiceListStyles);
  const needle = query.trim().toLowerCase();
  const at = needle === "" ? -1 : label.toLowerCase().indexOf(needle);
  if (at < 0) return <Text style={styles.label}>{label}</Text>;
  const end = at + needle.length;
  return (
    <Text style={styles.label}>
      {label.slice(0, at)}
      <Text style={styles.match} testID="choice-match">
        {label.slice(at, end)}
      </Text>
      {label.slice(end)}
    </Text>
  );
}

function ChoiceRow({
  option,
  selected,
  ruled,
  marker,
  highlight,
  onPick,
}: {
  readonly option: ChoiceOption;
  readonly selected: boolean;
  readonly ruled: boolean;
  readonly marker: ChoiceMarker;
  readonly highlight: string;
  readonly onPick: (option: ChoiceOption) => void;
}): ReactNode {
  const styles = useThemedStyles(choiceListStyles);
  const theme = useNativeTheme();
  const blocked = option.disabled === true;
  return (
    <Pressable
      role="option"
      aria-selected={selected}
      accessibilityState={{ disabled: blocked, selected }}
      disabled={blocked}
      onPress={() => onPick(option)}
      style={[styles.row, ruled ? styles.rowRule : undefined, blocked ? styles.rowDim : undefined]}
    >
      {marker === "check" ? null : <SelectionMarker kind={marker} selected={selected} />}
      <View style={styles.texts}>
        <HighlightedLabel label={option.label} query={highlight} />
        {option.description === undefined ? null : (
          <Text style={styles.description}>{option.description}</Text>
        )}
      </View>
      {selected && marker === "check" ? (
        <ControlSymbol name="check" size={FIELD_FONT_SIZE + 4} color={theme.primary} />
      ) : null}
    </Pressable>
  );
}

export function ChoiceList({
  options,
  isSelected,
  onPick,
  marker = "check",
  highlight = "",
}: {
  readonly options: readonly ChoiceOption[];
  readonly isSelected: (option: ChoiceOption) => boolean;
  readonly onPick: (option: ChoiceOption) => void;
  readonly marker?: ChoiceMarker;
  readonly highlight?: string;
}): ReactNode {
  const styles = useThemedStyles(choiceListStyles);
  return (
    <View style={styles.section}>
      {groupOptions(options).map((section) => (
        <View key={section.heading ?? ""} style={styles.section}>
          {section.heading === undefined ? null : (
            <Text role="heading" style={sectionHeadingStyle(styles.heading, styles.headingAndroid)}>
              {section.heading}
            </Text>
          )}
          <View style={styles.group}>
            {section.options.map((option, index) => (
              <ChoiceRow
                key={option.value}
                option={option}
                selected={isSelected(option)}
                ruled={index > 0}
                marker={marker}
                highlight={highlight}
                onPick={onPick}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
