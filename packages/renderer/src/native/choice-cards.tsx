import type { SelectOptionTone } from "@cosmicdrift/kumiko-types/fields";
import { type ReactNode, useContext } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ChoiceOption } from "./choice-list.tsx";
import { FIELD_FONT_SIZE } from "./field-box-styles.ts";
import { FieldLabelContext } from "./field-context.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors, toneFill, toneNameOf } from "./tone-colors.ts";

const TONE_DOT_SIZE = 14;

const choiceCardStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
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
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    rowRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    rowSelected: { backgroundColor: colors.secondary },
    rowDim: { opacity: 0.5 },
    dot: { width: TONE_DOT_SIZE, height: TONE_DOT_SIZE, borderRadius: TONE_DOT_SIZE / 2 },
    texts: { flex: 1, gap: 2 },
    label: { fontSize: FIELD_FONT_SIZE, fontWeight: "700", color: colors.foreground, ...font },
    description: { fontSize: 14, color: colors.mutedForeground, ...font },
  });
});

function ToneDot({ tone }: { readonly tone: SelectOptionTone }): ReactNode {
  const styles = useThemedStyles(choiceCardStyles);
  const theme = useNativeTheme();
  const name = toneNameOf(tone);
  if (name === undefined) return null;
  return (
    <View
      style={[styles.dot, { backgroundColor: toneFill(theme, name) }]}
      testID="choice-card-tone"
    />
  );
}

export function ChoiceCards({
  id,
  options,
  value,
  tones,
  disabled,
  onPick,
}: {
  readonly id: string;
  readonly options: readonly ChoiceOption[];
  readonly value: string;
  readonly tones: Readonly<Partial<Record<string, SelectOptionTone>>> | undefined;
  readonly disabled: boolean | undefined;
  readonly onPick: (option: ChoiceOption) => void;
}): ReactNode {
  const styles = useThemedStyles(choiceCardStyles);
  const theme = useNativeTheme();
  const groupLabel = useContext(FieldLabelContext);
  return (
    <View
      role="radiogroup"
      aria-label={groupLabel}
      style={styles.group}
      testID={`choice-cards-${id}`}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        const blocked = disabled === true || option.disabled === true;
        const tone =
          tones !== undefined && Object.hasOwn(tones, option.value)
            ? tones[option.value]
            : undefined;
        const toneName = tone === undefined ? undefined : toneNameOf(tone);
        return (
          <Pressable
            key={option.value}
            role="radio"
            aria-checked={selected}
            accessibilityState={{ disabled: blocked, checked: selected }}
            disabled={blocked}
            testID={`choice-card-${id}-${option.value}`}
            onPress={() => onPick(option)}
            style={[
              styles.row,
              index > 0 ? styles.rowRule : undefined,
              selected ? styles.rowSelected : undefined,
              selected && toneName !== undefined
                ? { backgroundColor: toneColors(theme, toneName).surface }
                : undefined,
              blocked ? styles.rowDim : undefined,
            ]}
          >
            {tone === undefined ? null : <ToneDot tone={tone} />}
            <View style={styles.texts}>
              <Text style={styles.label}>{option.label}</Text>
              {option.description === undefined ? null : (
                <Text style={styles.description}>{option.description}</Text>
              )}
            </View>
            {selected ? (
              <ControlSymbol name="check" size={FIELD_FONT_SIZE + 4} color={theme.primary} />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}
