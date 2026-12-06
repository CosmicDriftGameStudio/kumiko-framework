import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { groupOptions } from "../headless/option-groups.ts";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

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

const choiceListStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    heading: {
      paddingTop: 12,
      paddingBottom: 4,
      fontSize: 13,
      fontWeight: "600",
      color: colors.mutedForeground,
      ...font,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: FIELD_MIN_HEIGHT,
      gap: 8,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderRow,
    },
    rowDim: { opacity: 0.5 },
    texts: { flex: 1, gap: 2 },
    label: { fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
    description: { fontSize: 13, color: colors.mutedForeground, ...font },
    circle: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: colors.borderStrong,
    },
    check: { fontSize: FIELD_FONT_SIZE, color: colors.primary, ...font },
  });
});

function ChoiceRow({
  option,
  selected,
  multiple,
  onPick,
}: {
  readonly option: ChoiceOption;
  readonly selected: boolean;
  readonly multiple: boolean;
  readonly onPick: (option: ChoiceOption) => void;
}): ReactNode {
  const styles = useThemedStyles(choiceListStyles);
  const blocked = option.disabled === true;
  return (
    <Pressable
      role="option"
      aria-selected={selected}
      accessibilityState={{ disabled: blocked, selected }}
      disabled={blocked}
      onPress={() => onPick(option)}
      style={[styles.row, blocked ? styles.rowDim : undefined]}
    >
      <View style={styles.texts}>
        <Text style={styles.label}>{option.label}</Text>
        {option.description === undefined ? null : (
          <Text style={styles.description}>{option.description}</Text>
        )}
      </View>
      {selected ? <Text style={styles.check}>✓</Text> : null}
      {multiple && !selected ? <View testID="choice-unchecked" style={styles.circle} /> : null}
    </Pressable>
  );
}

export function ChoiceList({
  options,
  isSelected,
  multiple = false,
  onPick,
}: {
  readonly options: readonly ChoiceOption[];
  readonly isSelected: (option: ChoiceOption) => boolean;
  readonly multiple?: boolean;
  readonly onPick: (option: ChoiceOption) => void;
}): ReactNode {
  const styles = useThemedStyles(choiceListStyles);
  return (
    <View>
      {groupOptions(options).map((section) => (
        <View key={section.heading ?? ""}>
          {section.heading === undefined ? null : (
            <Text role="heading" style={styles.heading}>
              {section.heading}
            </Text>
          )}
          {section.options.map((option) => (
            <ChoiceRow
              key={option.value}
              option={option}
              selected={isSelected(option)}
              multiple={multiple}
              onPick={onPick}
            />
          ))}
        </View>
      ))}
    </View>
  );
}
