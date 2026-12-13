import { type ReactNode, type RefObject, useContext, useRef } from "react";
import { type HostInstance, Pressable, StyleSheet, Text } from "react-native";
import { AndroidOutlinedField } from "./android-outlined-field.tsx";
import { FIELD_FONT_SIZE, fieldBoxStyles } from "./field-box-styles.ts";
import { type FieldChrome, FieldLabelContext } from "./field-context.ts";
import { FieldRowLabel, fieldRowStyles, useFieldChrome } from "./field-row.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const choiceFieldStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
    },
    text: { flex: 1, fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
    placeholder: { color: colors.mutedForeground },
    value: {
      flex: 1,
      textAlign: "right",
      fontSize: FIELD_FONT_SIZE,
      color: colors.mutedForeground,
      ...font,
    },
  });
});

export type ChoiceFieldProps = {
  readonly id: string;
  readonly testId?: string | undefined;
  readonly text: string;
  readonly showsPlaceholder: boolean;
  readonly disabled?: boolean | undefined;
  readonly hasError?: boolean | undefined;
  readonly open: boolean;
  /** The row opens a system menu in place, not a sheet: it shows the up/down symbol. */
  readonly opensMenu?: boolean | undefined;
  /** Gets the tapped row, for a sheet that unfolds from it. */
  readonly onPress: (row: HostInstance | null) => void;
};

type RowRef = { readonly rowRef: RefObject<HostInstance | null> };

/** The tappable row that opens the option sheet: name left, chosen value right, then a chevron. */
export function ChoiceField(props: ChoiceFieldProps): ReactNode {
  const chrome = useFieldChrome();
  const rowRef = useRef<HostInstance>(null);
  if (chrome?.outlined === true) {
    return <ChoiceFieldOutlined chrome={chrome} rowRef={rowRef} {...props} />;
  }
  if (chrome?.shape === "choice") {
    return <ChoiceFieldRow chrome={chrome} rowRef={rowRef} {...props} />;
  }
  return <ChoiceFieldBox rowRef={rowRef} {...props} />;
}

function ChoiceFieldOutlined({
  chrome,
  id,
  testId,
  text,
  showsPlaceholder,
  disabled,
  hasError,
  open,
  opensMenu,
  onPress,
  rowRef,
}: ChoiceFieldProps & RowRef & { readonly chrome: FieldChrome }): ReactNode {
  const styles = useThemedStyles(choiceFieldStyles);
  const blocked = disabled === true;
  return (
    <AndroidOutlinedField
      chrome={chrome}
      filled={!showsPlaceholder}
      hasError={hasError}
      disabled={blocked}
      active={open}
      onPress={() => onPress(rowRef.current)}
      pressRef={rowRef}
      pressProps={{
        role: "combobox",
        nativeID: id,
        testID: testId,
        accessibilityLabel: chrome.label,
        accessibilityValue: { text },
        accessibilityState: { disabled: blocked, expanded: open },
      }}
    >
      <Text numberOfLines={1} style={styles.text}>
        {showsPlaceholder ? "" : text}
      </Text>
      {!blocked && (
        <ControlSymbol
          name={opensMenu === true ? "chevron-up-down" : "chevron-down"}
          size={FIELD_FONT_SIZE + 4}
        />
      )}
    </AndroidOutlinedField>
  );
}

function ChoiceMark({ opensMenu }: { readonly opensMenu: boolean }): ReactNode {
  return opensMenu ? (
    <ControlSymbol name="chevron-up-down" size={FIELD_FONT_SIZE - 3} />
  ) : (
    <DisclosureChevron />
  );
}

function ChoiceFieldRow({
  chrome,
  id,
  testId,
  text,
  showsPlaceholder,
  disabled,
  open,
  opensMenu,
  onPress,
  rowRef,
}: ChoiceFieldProps & RowRef & { readonly chrome: FieldChrome }): ReactNode {
  const styles = useThemedStyles(choiceFieldStyles);
  const rowStyles = useThemedStyles(fieldRowStyles);
  const blocked = disabled === true;
  const lockedValue = blocked && !showsPlaceholder;
  return (
    <Pressable
      role="combobox"
      nativeID={id}
      testID={testId}
      accessibilityLabel={chrome.label}
      accessibilityValue={{ text }}
      accessibilityState={{ disabled: blocked, expanded: open }}
      disabled={blocked}
      ref={rowRef}
      onPress={() => onPress(rowRef.current)}
      style={rowStyles.row}
    >
      {lockedValue ? (
        <Text nativeID={chrome.labelId} style={[styles.text, styles.placeholder]}>
          {`${chrome.label}: ${text}`}
        </Text>
      ) : (
        <>
          <FieldRowLabel chrome={chrome} />
          <Text numberOfLines={1} style={styles.value}>
            {text}
          </Text>
        </>
      )}
      {blocked ? null : <ChoiceMark opensMenu={opensMenu === true} />}
    </Pressable>
  );
}

function ChoiceFieldBox({
  id,
  testId,
  text,
  showsPlaceholder,
  disabled,
  hasError,
  open,
  onPress,
  rowRef,
}: ChoiceFieldProps & RowRef): ReactNode {
  const styles = useThemedStyles(choiceFieldStyles);
  const box = useThemedStyles(fieldBoxStyles);
  const fieldLabel = useContext(FieldLabelContext);
  const blocked = disabled === true;
  return (
    <Pressable
      role="combobox"
      nativeID={id}
      testID={testId}
      accessibilityLabel={fieldLabel}
      accessibilityValue={{ text }}
      accessibilityState={{ disabled: blocked, expanded: open }}
      disabled={blocked}
      ref={rowRef}
      onPress={() => onPress(rowRef.current)}
      style={[
        box.box,
        styles.row,
        hasError === true ? box.boxError : undefined,
        blocked ? box.boxDim : undefined,
      ]}
    >
      <Text style={[styles.text, showsPlaceholder ? styles.placeholder : undefined]}>{text}</Text>
      {blocked ? null : <DisclosureChevron />}
    </Pressable>
  );
}
