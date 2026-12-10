import type { FieldIconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { AndroidOutlinedField } from "./android-outlined-field.tsx";
import { FIELD_FONT_SIZE, fieldBoxStyles } from "./field-box-styles.ts";
import type { FieldChrome } from "./field-context.ts";
import { FieldRow, useFieldChrome } from "./field-row.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

// Icon width plus the row gap: where a resting label starts beside the icon.
const LEADING_ICON_INSET = FIELD_FONT_SIZE + 8;

const frameStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, gap: 8 },
    rowTop: { alignItems: "flex-start" },
    addon: {
      fontSize: FIELD_FONT_SIZE,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

type FrameProps = {
  readonly hasError?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly multiline?: boolean;
  /** Whether the control holds a value; an outlined field keeps its label up then. */
  readonly filled?: boolean;
  readonly icon?: FieldIconKey | undefined;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  readonly trailing?: ReactNode;
  readonly onLabelPress?: (() => void) | undefined;
  readonly children: ReactNode;
};

function LeadingIcon({ icon }: { readonly icon: FieldIconKey | undefined }): ReactNode {
  return icon === undefined ? null : <ControlSymbol name={icon} size={FIELD_FONT_SIZE} />;
}

/** A field's control inside its row (name left, value right), inside a Material outlined field on Android, or, without a row, inside a bordered box. */
export function Frame(props: FrameProps): ReactNode {
  const chrome = useFieldChrome();
  if (chrome?.outlined === true) return <OutlinedFrame chrome={chrome} {...props} />;
  return <RowOrBoxFrame {...props} />;
}

function OutlinedFrame({
  chrome,
  hasError,
  disabled,
  multiline,
  filled,
  icon,
  prefix,
  suffix,
  trailing,
  onLabelPress,
  children,
}: FrameProps & { readonly chrome: FieldChrome }): ReactNode {
  const styles = useThemedStyles(frameStyles);
  return (
    <AndroidOutlinedField
      chrome={chrome}
      filled={filled === true}
      hasError={hasError}
      disabled={disabled}
      multiline={multiline}
      floatsAlways={prefix !== undefined}
      restInset={icon === undefined ? 0 : LEADING_ICON_INSET}
      onPress={onLabelPress}
    >
      <LeadingIcon icon={icon} />
      {prefix === undefined ? null : <Text style={styles.addon}>{prefix}</Text>}
      {children}
      {suffix === undefined ? null : <Text style={styles.addon}>{suffix}</Text>}
      {trailing}
    </AndroidOutlinedField>
  );
}

function RowOrBoxFrame({
  hasError,
  disabled,
  readOnly,
  multiline,
  icon,
  prefix,
  suffix,
  trailing,
  onLabelPress,
  children,
}: FrameProps): ReactNode {
  const styles = useThemedStyles(frameStyles);
  const box = useThemedStyles(fieldBoxStyles);
  const chrome = useFieldChrome();
  if (chrome?.shape === "line" || chrome?.shape === "area") {
    return (
      <View style={disabled === true ? box.boxDim : undefined}>
        {chrome.shape === "area" ? (
          children
        ) : (
          // No symbol here: only some fields have one, so the names of a card would not line up.
          <FieldRow chrome={chrome} onLabelPress={onLabelPress}>
            {prefix === undefined ? null : <Text style={styles.addon}>{prefix}</Text>}
            {children}
            {suffix === undefined ? null : <Text style={styles.addon}>{suffix}</Text>}
            {trailing}
          </FieldRow>
        )}
      </View>
    );
  }
  return (
    <View
      style={[
        box.box,
        styles.row,
        multiline === true ? styles.rowTop : undefined,
        readOnly === true ? box.boxReadOnly : undefined,
        hasError === true ? box.boxError : undefined,
        disabled === true ? box.boxDim : undefined,
      ]}
    >
      <LeadingIcon icon={icon} />
      {prefix === undefined ? null : <Text style={styles.addon}>{prefix}</Text>}
      {children}
      {suffix === undefined ? null : <Text style={styles.addon}>{suffix}</Text>}
      {trailing}
    </View>
  );
}
