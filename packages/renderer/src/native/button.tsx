import { type ReactNode, useContext } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import type { ButtonProps } from "../primitives.tsx";
import {
  ActionRowLookContext,
  GroupToggleLookContext,
  PillButtonLookContext,
} from "./field-context.ts";
import { FormSubmitContext } from "./form-submit-context.ts";
import { fontFamilyStyle, mainButtonColors, radiusScale } from "./palette.ts";
import { SheetHeaderContext } from "./sheet-header-context.ts";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

type Variant = NonNullable<ButtonProps["variant"]>;

const buttonStyles = createThemedStyles((colors) => {
  const styles = StyleSheet.create({
    base: {
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
      borderRadius: radiusScale(colors.radius).md,
    },
    md: { height: 36, paddingHorizontal: 16 },
    sm: { height: 32, paddingHorizontal: 12 },
    icon: { height: 36, width: 36 },
    full: {
      alignSelf: "stretch",
      width: "100%",
      minHeight: MIN_TAP_HEIGHT,
      borderRadius: radiusScale(colors.radius).lg,
    },
    pill: { borderRadius: 999 },
    dim: { opacity: 0.5 },
    groupToggle: {
      alignSelf: "stretch",
      minHeight: 44,
      justifyContent: "flex-start",
      paddingHorizontal: 16,
      borderRadius: 0,
    },
    actionRow: { alignSelf: "stretch", minHeight: 44, paddingVertical: 12, borderRadius: 0 },
    actionRowAndroid: { justifyContent: "flex-start", paddingHorizontal: 16, gap: 12 },
    rowLabel: { fontSize: 17, fontWeight: "400" },
    label: { fontSize: 14, fontWeight: "500", ...fontFamilyStyle(colors.fontFamily) },
    underline: { textDecorationLine: "underline" },
    primary: { backgroundColor: mainButtonColors(colors).fill },
    secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong },
    danger: { backgroundColor: colors.destructive },
    bare: { backgroundColor: "transparent" },
    plain: { justifyContent: "flex-start" },
    // iPhone system look: filled, tinted and gray buttons are capsules (.borderedProminent, .bordered).
    capsule: { borderRadius: 999 },
    capsuleFull: { borderRadius: 999, minHeight: SYSTEM_FULL_HEIGHT },
    capsuleSecondary: { backgroundColor: colors.secondary, borderWidth: 0 },
    systemLabel: { fontSize: 17, fontWeight: "600" },
    systemTextLabel: { fontSize: 17, fontWeight: "400" },
    pressedTint: {
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor: "rgba(26,28,30,0.1)",
    },
  });

  const variantStyle = {
    primary: styles.primary,
    secondary: styles.secondary,
    danger: styles.danger,
    link: styles.bare,
    "danger-ghost": styles.bare,
    ghost: styles.bare,
    plain: styles.plain,
  } satisfies Record<Variant, object>;

  const system = isSystemLook(colors);
  const labelColor: Record<Variant, string> = {
    primary: mainButtonColors(colors).label,
    secondary: system ? colors.primary : colors.foreground,
    danger: colors.destructiveForeground,
    link: colors.primary,
    "danger-ghost": colors.destructive,
    ghost: colors.primary,
    plain: colors.foreground,
  };
  return { styles, variantStyle, labelColor, system };
});

const MIN_TAP_HEIGHT = 44;
const SYSTEM_FULL_HEIGHT = 50;
const CAPSULE_VARIANTS: readonly Variant[] = ["primary", "secondary", "danger"];
const VISIBLE_HEIGHT = { md: 36, sm: 32, icon: 36 } as const;
// These are as high as their text line.
const TEXT_LINE_VARIANTS: readonly Variant[] = ["link", "plain"];
const TEXT_LINE_HEIGHT = 20;

function hitSlopFor(
  variant: Variant,
  size: keyof typeof VISIBLE_HEIGHT,
): { top: number; bottom: number } {
  const height = TEXT_LINE_VARIANTS.includes(variant) ? TEXT_LINE_HEIGHT : VISIBLE_HEIGHT[size];
  const reach = Math.ceil((MIN_TAP_HEIGHT - height) / 2);
  return { top: reach, bottom: reach };
}

export const FORM_CANCEL_TEST_ID = "render-edit-cancel";
export const FORM_DISCARD_TEST_ID = "render-edit-discard";
// The form's own delete button names no icon.
const FORM_DELETE_TEST_ID = "render-edit-delete";
// A sheet has its own cancel in the header, so the form's cancel would be a second one.
export function NativeButton(props: ButtonProps): ReactNode {
  const inSheet = useContext(SheetHeaderContext) !== undefined;
  const GroupRow = useContext(GroupToggleLookContext);
  if (inSheet && props.testId === FORM_CANCEL_TEST_ID) return null;
  const button = <PlainButton {...props} />;
  // A group's own toggle is the last row of that group's card.
  return GroupRow !== undefined && props.variant === "secondary" ? (
    <GroupRow>{button}</GroupRow>
  ) : (
    button
  );
}

const DANGER_VARIANTS: readonly Variant[] = ["danger", "danger-ghost"];

// A form's own group toggle and its end-of-form action rows read as text lines, not as boxed buttons.
function useSurroundingLook(
  declared: Variant,
  styles: {
    readonly groupToggle: object;
    readonly actionRow: object;
    readonly actionRowAndroid: object;
    readonly rowLabel: object;
  },
): {
  readonly variant: Variant;
  readonly buttonStyle: object | undefined;
  readonly labelStyle: object | undefined;
  readonly keepsOwnSize: boolean;
  readonly isActionRow: boolean;
} {
  const asGroupToggle =
    useContext(GroupToggleLookContext) !== undefined && declared === "secondary";
  const isActionRow = useContext(ActionRowLookContext);
  if (isActionRow) {
    // Material: left-aligned rows in the text colour; only a destructive one is coloured.
    const android = Platform.OS === "android";
    const neutral: Variant = android ? "plain" : "ghost";
    return {
      variant: DANGER_VARIANTS.includes(declared) ? "danger-ghost" : neutral,
      buttonStyle: android ? { ...styles.actionRow, ...styles.actionRowAndroid } : styles.actionRow,
      labelStyle: styles.rowLabel,
      keepsOwnSize: true,
      isActionRow,
    };
  }
  return {
    variant: asGroupToggle ? "ghost" : declared,
    buttonStyle: asGroupToggle ? styles.groupToggle : undefined,
    labelStyle: asGroupToggle ? styles.rowLabel : undefined,
    keepsOwnSize: asGroupToggle,
    isActionRow,
  };
}

function rowSymbolOf(
  isActionRow: boolean,
  icon: ButtonProps["icon"],
  testId: string | undefined,
): ButtonProps["icon"] {
  if (!isActionRow || Platform.OS !== "android") return undefined;
  return icon ?? (testId === FORM_DELETE_TEST_ID ? "trash" : undefined);
}

function capsuleStylesOf(
  styles: Readonly<Record<"capsule" | "capsuleFull" | "capsuleSecondary", ViewStyle>>,
  full: boolean,
  variant: Variant,
): readonly ViewStyle[] {
  const shape = full ? styles.capsuleFull : styles.capsule;
  return variant === "secondary" ? [shape, styles.capsuleSecondary] : [shape];
}

function PlainButton({
  onClick,
  type,
  disabled,
  loading,
  variant: declaredVariant = "primary",
  size = "md",
  ariaLabel,
  pressed,
  expanded,
  width = "auto",
  children,
  testId,
  icon,
}: ButtonProps): ReactNode {
  const { styles, variantStyle, labelColor, system } = useThemedStyles(buttonStyles);
  const colors = useNativeTheme();
  const look = useSurroundingLook(declaredVariant, styles);
  const { variant, keepsOwnSize } = look;
  const submitForm = useContext(FormSubmitContext);
  const pill = useContext(PillButtonLookContext);
  const blocked = disabled === true || loading === true;
  const press = (): void | Promise<void> => {
    const result = onClick?.();
    if (type === "submit") submitForm?.();
    return result;
  };
  const rowSymbol = rowSymbolOf(look.isActionRow, icon, testId);
  const full = width === "full";
  const isCapsuleVariant = CAPSULE_VARIANTS.includes(variant);
  const capsule = system && !keepsOwnSize && isCapsuleVariant;
  const sized = keepsOwnSize || TEXT_LINE_VARIANTS.includes(variant) ? undefined : styles[size];
  const labelStyle: TextStyle = {
    ...styles.label,
    color: pressed === true ? colors.primary : labelColor[variant],
    ...(variant === "link" && !system && styles.underline),
    ...(system && (isCapsuleVariant ? styles.systemLabel : styles.systemTextLabel)),
    ...look.labelStyle,
  };
  return (
    <Pressable
      role="button"
      onPress={press}
      disabled={blocked}
      // Without a label Android can keep saying "busy" after loading ended.
      accessibilityLabel={ariaLabel ?? (typeof children === "string" ? children : undefined)}
      accessibilityState={{ disabled: blocked, busy: loading === true, expanded, checked: pressed }}
      testID={testId}
      hitSlop={hitSlopFor(variant, size)}
      style={[
        styles.base,
        sized,
        variantStyle[variant],
        pressed === true ? styles.pressedTint : undefined,
        full ? styles.full : undefined,
        ...(capsule ? capsuleStylesOf(styles, full, variant) : []),
        pill && sized !== undefined ? styles.pill : undefined,
        look.buttonStyle,
        blocked ? styles.dim : undefined,
      ]}
    >
      {loading === true ? <ActivityIndicator size="small" color={labelColor[variant]} /> : null}
      {rowSymbol === undefined ? null : (
        <ControlSymbol name={rowSymbol} size={20} color={labelColor[variant]} />
      )}
      {/* Elsewhere a button shows its words only. */}
      {typeof children === "string" || typeof children === "number" ? (
        <Text style={labelStyle}>{children}</Text>
      ) : (
        children
      )}
    </Pressable>
  );
}
