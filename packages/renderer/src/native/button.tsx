import { type ReactNode, useContext } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, type TextStyle } from "react-native";
import type { ButtonProps } from "../primitives.tsx";
import { FormSubmitContext } from "./form-submit-context.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { HeaderButtonContext, SheetHeaderContext } from "./sheet-header-context.ts";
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
    full: { alignSelf: "stretch", width: "100%" },
    dim: { opacity: 0.5 },
    headerText: { height: 44, paddingHorizontal: 8 },
    label: { fontSize: 14, fontWeight: "500", ...fontFamilyStyle(colors.fontFamily) },
    headerLabel: { fontSize: 17, fontWeight: "600" },
    underline: { textDecorationLine: "underline" },
    primary: { backgroundColor: colors.primary },
    secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong },
    danger: { backgroundColor: colors.destructive },
    bare: { backgroundColor: "transparent" },
    plain: { justifyContent: "flex-start" },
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

  const labelColor: Record<Variant, string> = {
    primary: colors.primaryForeground,
    secondary: colors.foreground,
    danger: colors.destructiveForeground,
    link: colors.primary,
    "danger-ghost": colors.destructive,
    ghost: colors.primary,
    plain: colors.foreground,
  };
  return { styles, variantStyle, labelColor };
});

const MIN_TAP_HEIGHT = 44;
const VISIBLE_HEIGHT = { md: 36, sm: 32, icon: 36 } as const;
// Link and plain buttons are as high as their text line.
const TEXT_LINE_HEIGHT = 20;

function hitSlopFor(
  variant: Variant,
  size: keyof typeof VISIBLE_HEIGHT,
): { top: number; bottom: number } {
  const height =
    variant === "link" || variant === "plain" ? TEXT_LINE_HEIGHT : VISIBLE_HEIGHT[size];
  const reach = Math.ceil((MIN_TAP_HEIGHT - height) / 2);
  return { top: reach, bottom: reach };
}

export const FORM_CANCEL_TEST_ID = "render-edit-cancel";

type HeaderColors = {
  readonly primary: string;
  readonly mutedForeground: string;
  readonly destructive: string;
};

// The header draws no surface of its own: a button there is bare text, dimmed while blocked.
function headerLabelColor(variant: Variant, blocked: boolean, colors: HeaderColors): string {
  if (blocked) return colors.mutedForeground;
  return variant === "danger" || variant === "danger-ghost" ? colors.destructive : colors.primary;
}

// A sheet has its own cancel in the header, so the form's cancel would be a second one.
export function NativeButton(props: ButtonProps): ReactNode {
  const inSheet = useContext(SheetHeaderContext) !== undefined;
  const inHeader = useContext(HeaderButtonContext);
  if (inSheet && props.testId === FORM_CANCEL_TEST_ID) return null;
  return <PlainButton {...props} capsule={inHeader} />;
}

function PlainButton({
  capsule,
  onClick,
  type,
  disabled,
  loading,
  variant = "primary",
  size = "md",
  ariaLabel,
  pressed,
  expanded,
  width = "auto",
  children,
  testId,
}: ButtonProps & { readonly capsule: boolean }): ReactNode {
  const { styles, variantStyle, labelColor } = useThemedStyles(buttonStyles);
  const colors = useNativeTheme();
  const submitForm = useContext(FormSubmitContext);
  const blocked = disabled === true || loading === true;
  const press = (): void | Promise<void> => {
    const result = onClick?.();
    if (type === "submit") submitForm?.();
    return result;
  };
  const labelStyle: TextStyle = {
    ...styles.label,
    ...(capsule ? styles.headerLabel : {}),
    color: labelColorOf({ capsule, blocked, pressed, variant, labelColor, colors }),
    ...(variant === "link" ? styles.underline : {}),
  };
  // No native icon set yet: icons are not rendered.
  const content =
    typeof children === "string" || typeof children === "number" ? (
      <Text style={labelStyle}>{children}</Text>
    ) : (
      children
    );
  const sized = variant === "link" || variant === "plain" ? undefined : styles[size];
  return (
    <Pressable
      role="button"
      onPress={press}
      disabled={blocked}
      accessibilityLabel={ariaLabel}
      accessibilityState={{ disabled: blocked, busy: loading === true, expanded, checked: pressed }}
      testID={testId}
      hitSlop={hitSlopFor(variant, size)}
      style={[
        styles.base,
        capsule ? styles.headerText : [sized, variantStyle[variant]],
        pressed === true ? styles.pressedTint : undefined,
        width === "full" ? styles.full : undefined,
        blocked && !capsule ? styles.dim : undefined,
      ]}
    >
      {loading === true ? <ActivityIndicator size="small" color={labelColor[variant]} /> : null}
      {content}
    </Pressable>
  );
}

function labelColorOf({
  capsule,
  blocked,
  pressed,
  variant,
  labelColor,
  colors,
}: {
  readonly capsule: boolean;
  readonly blocked: boolean;
  readonly pressed: boolean | undefined;
  readonly variant: Variant;
  readonly labelColor: Readonly<Record<Variant, string>>;
  readonly colors: HeaderColors;
}): string {
  if (capsule) return headerLabelColor(variant, blocked, colors);
  return pressed === true ? colors.primary : labelColor[variant];
}
