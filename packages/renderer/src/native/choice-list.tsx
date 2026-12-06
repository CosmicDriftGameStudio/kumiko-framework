import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { groupOptions } from "../headless/option-groups.ts";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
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
    label: { fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
    description: { fontSize: 13, color: colors.mutedForeground, ...font },
  });
});

function ChoiceRow({
  option,
  selected,
  ruled,
  onPick,
}: {
  readonly option: ChoiceOption;
  readonly selected: boolean;
  readonly ruled: boolean;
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
      <View style={styles.texts}>
        <Text style={styles.label}>{option.label}</Text>
        {option.description === undefined ? null : (
          <Text style={styles.description}>{option.description}</Text>
        )}
      </View>
      {selected ? (
        <ControlSymbol name="checkmark" size={FIELD_FONT_SIZE + 4} color={theme.primary} />
      ) : null}
    </Pressable>
  );
}

export function ChoiceList({
  options,
  isSelected,
  onPick,
}: {
  readonly options: readonly ChoiceOption[];
  readonly isSelected: (option: ChoiceOption) => boolean;
  readonly onPick: (option: ChoiceOption) => void;
}): ReactNode {
  const styles = useThemedStyles(choiceListStyles);
  return (
    <View style={styles.section}>
      {groupOptions(options).map((section) => (
        <View key={section.heading ?? ""} style={styles.section}>
          {section.heading === undefined ? null : (
            <Text role="heading" style={styles.heading}>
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
                onPick={onPick}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
