import { Fragment, type ReactNode, useContext } from "react";
import {
  ActivityIndicator,
  Pressable,
  type StyleProp,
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
    rowLabel: { fontSize: 17, fontWeight: "400" },
    reason: {
      fontSize: 12,
      textAlign: "center",
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    label: { fontSize: 14, fontWeight: "500", ...fontFamilyStyle(colors.fontFamily) },
    underline: { textDecorationLine: "underline" },
    primary: { backgroundColor: mainButtonColors(colors).fill },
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
    primary: mainButtonColors(colors).label,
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
export const FORM_DISCARD_TEST_ID = "render-edit-discard";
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
  styles: { readonly groupToggle: object; readonly actionRow: object; readonly rowLabel: object },
): {
  readonly variant: Variant;
  readonly buttonStyle: object | undefined;
  readonly labelStyle: object | undefined;
  readonly keepsOwnSize: boolean;
} {
  const asGroupToggle =
    useContext(GroupToggleLookContext) !== undefined && declared === "secondary";
  if (useContext(ActionRowLookContext)) {
    return {
      variant: DANGER_VARIANTS.includes(declared) ? "danger-ghost" : "ghost",
      buttonStyle: styles.actionRow,
      labelStyle: styles.rowLabel,
      keepsOwnSize: true,
    };
  }
  return {
    variant: asGroupToggle ? "ghost" : declared,
    buttonStyle: asGroupToggle ? styles.groupToggle : undefined,
    labelStyle: asGroupToggle ? styles.rowLabel : undefined,
    keepsOwnSize: asGroupToggle,
  };
}

type ButtonTheme = ReturnType<(typeof buttonStyles)["create"]>;
type SurroundingLook = ReturnType<typeof useSurroundingLook>;

function ButtonContent({
  children,
  labelStyle,
}: {
  readonly children: ReactNode;
  readonly labelStyle: TextStyle;
}): ReactNode {
  // No native icon set yet: icons are not rendered.
  if (typeof children === "string" || typeof children === "number") {
    return <Text style={labelStyle}>{children}</Text>;
  }
  return children;
}

function sizedStyleOf(
  theme: ButtonTheme,
  look: SurroundingLook,
  size: keyof typeof VISIBLE_HEIGHT,
): ViewStyle | undefined {
  if (look.keepsOwnSize || look.variant === "link" || look.variant === "plain") return undefined;
  return theme.styles[size];
}

function pressableStyleOf(
  theme: ButtonTheme,
  look: SurroundingLook,
  sized: ViewStyle | undefined,
  state: {
    readonly pressed: boolean;
    readonly pill: boolean;
    readonly full: boolean;
    readonly blocked: boolean;
  },
): StyleProp<ViewStyle> {
  const { styles, variantStyle } = theme;
  return [
    styles.base,
    sized,
    variantStyle[look.variant],
    state.pressed ? styles.pressedTint : undefined,
    state.full ? styles.full : undefined,
    state.pill && sized !== undefined ? styles.pill : undefined,
    look.buttonStyle,
    state.blocked ? styles.dim : undefined,
  ];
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
  disabledReason,
}: ButtonProps): ReactNode {
  const theme = useThemedStyles(buttonStyles);
  const { styles, labelColor } = theme;
  const colors = useNativeTheme();
  const look = useSurroundingLook(declaredVariant, styles);
  const { variant } = look;
  const submitForm = useContext(FormSubmitContext);
  const pill = useContext(PillButtonLookContext);
  const blocked = disabled === true || loading === true;
  const press = (): void | Promise<void> => {
    const result = onClick?.();
    if (type === "submit") submitForm?.();
    return result;
  };
  const labelStyle: TextStyle = {
    ...styles.label,
    color: pressed === true ? colors.primary : labelColor[variant],
    ...(variant === "link" ? styles.underline : {}),
    ...look.labelStyle,
  };
  const sized = sizedStyleOf(theme, look, size);
  return (
    <Fragment>
      <Pressable
        role="button"
        onPress={press}
        disabled={blocked}
        accessibilityLabel={ariaLabel}
        accessibilityState={{
          disabled: blocked,
          busy: loading === true,
          expanded,
          checked: pressed,
        }}
        testID={testId}
        hitSlop={hitSlopFor(variant, size)}
        style={pressableStyleOf(theme, look, sized, {
          pressed: pressed === true,
          pill,
          full: width === "full",
          blocked,
        })}
      >
        {loading === true ? <ActivityIndicator size="small" color={labelColor[variant]} /> : null}
        <ButtonContent labelStyle={labelStyle}>{children}</ButtonContent>
      </Pressable>
      {blocked && disabledReason !== undefined ? (
        <Text style={styles.reason}>{disabledReason}</Text>
      ) : null}
    </Fragment>
  );
}
