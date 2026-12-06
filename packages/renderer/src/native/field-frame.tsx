import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { FIELD_FONT_SIZE, fieldBoxStyles } from "./field-box-styles.ts";
import { FieldRow, useFieldChrome } from "./field-row.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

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
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  readonly trailing?: ReactNode;
  readonly onLabelPress?: (() => void) | undefined;
  readonly children: ReactNode;
};

/** A field's control inside its row (name left, value right) or, without a row, inside a bordered box. */
export function Frame({
  hasError,
  disabled,
  readOnly,
  multiline,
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
      {prefix === undefined ? null : <Text style={styles.addon}>{prefix}</Text>}
      {children}
      {suffix === undefined ? null : <Text style={styles.addon}>{suffix}</Text>}
      {trailing}
    </View>
  );
}
