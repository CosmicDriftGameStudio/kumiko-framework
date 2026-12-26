import {
  Children,
  type ComponentRef,
  createContext,
  Fragment,
  isValidElement,
  type ReactNode,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type TextStyle,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "../index.ts";
import { AndroidOutlinedField, OutlineAwareTextInput } from "./android-outlined-field.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { HairlineRule, isRenderedNode, useIsWideLayout } from "./layout-helpers.tsx";
import { cardEdgeStyle, fontFamilyStyle, type NativeTheme, radiusScale } from "./palette.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { isPortraitWindow } from "./sidebar-width.ts";
import { mixHex } from "./surface-container.ts";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { useNativeTheme } from "./theme.tsx";

export const ROW_INSET = 16;
const SUBMIT_HEIGHT = 50;
// Keeps the auth pages from stretching into a phone layout on tablets.
const AUTH_PAGE_MAX_WIDTH = 560;
// Window width (not the shorter side), so Split View and Slide Over pick the layout they really have.
export const TWO_PANE_MIN_WIDTH = 1000;
// From here a portrait tablet stacks the aside above the card instead of centring the card alone.
export const STACKED_ASIDE_MIN_WIDTH = 700;
const STACKED_TOP_SHARE = 0.08;
const ASIDE_MAX_WIDTH = 440;
const TWO_PANE_GAP = 48;
const CONTENT_SIDE_PADDING = 20;
const TWO_PANE_CONTENT_MAX_WIDTH =
  ASIDE_MAX_WIDTH + TWO_PANE_GAP + AUTH_PAGE_MAX_WIDTH + 2 * CONTENT_SIDE_PADDING;

export const signInStyles = StyleSheet.create({
  pageBackdrop: { flex: 1, alignItems: "center" },
  pageScroll: { flex: 1, width: "100%", maxWidth: AUTH_PAGE_MAX_WIDTH },
  page: { flexGrow: 1, paddingHorizontal: 24, gap: 14 },
  pageAndroid: { paddingHorizontal: 16 },
  title: { fontSize: 28, fontWeight: "700" },
  titleAndroid: { fontWeight: "400" },
  fieldsAndroid: { gap: 16 },
  inputAndroid: {
    flex: 1,
    minHeight: 24,
    padding: 0,
    fontSize: FIELD_FONT_SIZE,
  },
  card: { overflow: "hidden" },
  input: {
    minHeight: FIELD_MIN_HEIGHT,
    paddingHorizontal: ROW_INSET,
    paddingVertical: 12,
    fontSize: FIELD_FONT_SIZE,
  },
  // A capsule like the system's prominent buttons: the radius is half the height.
  submit: {
    height: SUBMIT_HEIGHT,
    borderRadius: SUBMIT_HEIGHT / 2,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "stretch",
  },
  submitDim: { opacity: 0.5 },
  submitLabel: { fontSize: 17, fontWeight: "600" },
  link: { alignSelf: "center", paddingVertical: 8 },
  linkLabel: { fontSize: 15 },
  back: {
    position: "absolute",
    left: 8,
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  error: { flexShrink: 1, fontSize: 14, lineHeight: 20 },
  errorRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  errorBlock: { gap: 8 },
  errorAction: { alignSelf: "flex-start" },
  revealBox: { justifyContent: "center" },
  revealInput: { paddingRight: 48 },
  reveal: { position: "absolute", right: 12 },
  notice: { fontSize: 14, lineHeight: 20 },
});

const BRANDED_CONTROL_HEIGHT = 52;
const BRANDED_CONTROL_RADIUS = 13;
const LINK_HIT_SLOP = 12;

const brandedStyles = StyleSheet.create({
  scroll: { flex: 1 },
  content: {
    alignSelf: "center",
    paddingHorizontal: CONTENT_SIDE_PADDING,
    gap: 20,
    flexGrow: 1,
  },
  body: { width: "100%" },
  bodyCentered: { flexGrow: 1, justifyContent: "center" },
  layoutRow: {
    flexDirection: "row-reverse",
    alignItems: "flex-start",
    justifyContent: "center",
    gap: TWO_PANE_GAP,
  },
  layoutColumn: { flexDirection: "column", gap: 20 },
  asideStacked: { width: "100%" },
  main: { width: "100%", gap: 20 },
  backRow: { alignSelf: "flex-start" },
  backIos: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  // The negative margin puts the arrow's glyph, not its 48dp target, on the edge of logo and fields.
  backAndroid: {
    width: 48,
    height: 48,
    marginLeft: -12,
    alignItems: "center",
    justifyContent: "center",
  },
  brandSlot: { alignItems: "flex-start" },
  card: { borderWidth: 1, borderRadius: 22, paddingVertical: 24, paddingHorizontal: 20, gap: 14 },
  cardTitle: { fontSize: 30, fontWeight: "700" },
  cardText: { fontSize: 16, lineHeight: 22 },
  fields: { gap: 16 },
  field: { gap: 8 },
  labelRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: 12,
  },
  label: { fontSize: 15, fontWeight: "700" },
  labelAction: { fontSize: 15 },
  input: {
    minHeight: BRANDED_CONTROL_HEIGHT,
    borderWidth: 1,
    borderRadius: BRANDED_CONTROL_RADIUS,
    paddingHorizontal: 16,
    fontSize: FIELD_FONT_SIZE,
  },
  hint: { fontSize: 14 },
  submitDim: { opacity: 0.4 },
  submit: {
    minHeight: BRANDED_CONTROL_HEIGHT,
    borderRadius: BRANDED_CONTROL_RADIUS,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "stretch",
  },
  promptRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  promptLink: { fontSize: 15, textDecorationLine: "underline" },
  promptLinkSystem: { fontSize: 15 },
  // The iPhone system look puts the fields straight on the page: no outer card, the logo centred.
  cardPlain: { gap: 14 },
  brandSlotCentered: { alignItems: "center" },
  fieldHint: { fontSize: 13, paddingHorizontal: ROW_INSET, paddingTop: 6 },
  cellButtonLabel: { fontSize: FIELD_FONT_SIZE },
  linkQuietLabel: { fontSize: 15 },
  footer: { alignItems: "center" },
});

type SignInLook = {
  readonly brand: ReactNode;
  /** Fills the page behind the card; shown only together with a brand. */
  readonly backdrop?: ReactNode;
  /** Beside the card on windows wide enough for two columns; shown only together with a brand. */
  readonly aside?: ReactNode;
};

/** A pressable text or icon of the sign-in. */
type SignInAction = {
  readonly testId: string;
  readonly label: string;
  readonly onPress: () => void;
};

type SignInFrameProps = {
  readonly title: string;
  readonly notice?: { readonly testId: string; readonly text: ReactNode } | undefined;
  readonly error: string | undefined;
  /** A way out of the error, directly under it. */
  readonly errorAction?: SignInAction | undefined;
  readonly back?: SignInAction | undefined;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
};

// The given styles, then the text in one colour and the theme's body font.
function inkStyle(
  colors: NativeTheme,
  color: string,
  ...base: StyleProp<TextStyle>[]
): StyleProp<TextStyle>[] {
  return [...base, { color }, fontFamilyStyle(colors.fontFamily)];
}

// Present = the branded card look; `brand` is the logo above the card, null for pages that sit under a header.
const SignInBrandContext = createContext<SignInLook | undefined>(undefined);
const HEADERLESS_LOOK: SignInLook = { brand: null };

/** Without a brand the sign-in keeps its plain look. */
export function SignInBrandProvider({
  brand,
  backdrop,
  aside,
  children,
}: SignInLook & { readonly children: ReactNode }): ReactNode {
  const look = useMemo(
    () => (brand === undefined || brand === null ? undefined : { brand, backdrop, aside }),
    [brand, backdrop, aside],
  );
  return <SignInBrandContext value={look}>{children}</SignInBrandContext>;
}

/** The card look without a logo, for a page below a screen header. */
export function BrandedLookScope({ children }: { readonly children: ReactNode }): ReactNode {
  return <SignInBrandContext value={HEADERLESS_LOOK}>{children}</SignInBrandContext>;
}

export function useIsBrandedSignIn(): boolean {
  return useContext(SignInBrandContext) !== undefined;
}

/** A branded sign-in on an iPhone in the system look: grouped cells on the page instead of the brand card. */
export function useIsSystemSignIn(): boolean {
  const branded = useIsBrandedSignIn();
  const colors = useNativeTheme();
  return branded && isSystemLook(colors);
}

export function FrameMessages({
  notice,
  error,
  errorAction,
  noticeStyle,
}: Pick<SignInFrameProps, "notice" | "error" | "errorAction"> & {
  readonly noticeStyle: StyleProp<TextStyle>;
}): ReactNode {
  const colors = useNativeTheme();
  return (
    <>
      {notice === undefined ? null : (
        <Text style={inkStyle(colors, colors.mutedForeground, noticeStyle)} testID={notice.testId}>
          {notice.text}
        </Text>
      )}
      {error === undefined ? null : (
        <View style={signInStyles.errorBlock}>
          <View style={signInStyles.errorRow}>
            <ControlSymbol name="alert-circle-fill" size={18} color={colors.destructive} />
            <Text
              style={inkStyle(colors, colors.destructive, signInStyles.error)}
              testID="login-error"
              accessibilityRole="alert"
            >
              {error}
            </Text>
          </View>
          {errorAction === undefined ? null : (
            <InlineLink {...errorAction} style={signInStyles.errorAction} />
          )}
        </View>
      )}
    </>
  );
}

/** The card of the branded look: title, text and error above the page's own content. */
export function BrandedCard({
  title,
  notice,
  error,
  errorAction,
  children,
}: Pick<SignInFrameProps, "title" | "notice" | "error" | "errorAction" | "children">): ReactNode {
  const colors = useNativeTheme();
  // A screen header that owns the title already says it.
  const titledByHeader = useContext(ScreenHeaderContext)?.setTitle !== undefined;
  // Android stands logo, title and fields on one edge, without a card around them.
  const plain = isSystemLook(colors) || Platform.OS === "android";
  return (
    <View
      style={
        plain
          ? brandedStyles.cardPlain
          : [brandedStyles.card, { backgroundColor: colors.card, borderColor: colors.borderRow }]
      }
    >
      {titledByHeader ? null : (
        <Text
          style={[
            brandedStyles.cardTitle,
            { color: colors.foreground },
            fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
          ]}
          accessibilityRole="header"
        >
          {title}
        </Text>
      )}
      <FrameMessages
        notice={notice}
        error={error}
        errorAction={errorAction}
        noticeStyle={brandedStyles.cardText}
      />
      {children}
    </View>
  );
}

function BackButton({
  back,
  style,
}: {
  readonly back: SignInAction;
  readonly style: StyleProp<ViewStyle>;
}): ReactNode {
  const colors = useNativeTheme();
  return (
    <Pressable
      role="button"
      testID={back.testId}
      accessibilityLabel={back.label}
      onPress={back.onPress}
      style={style}
    >
      <ControlSymbol
        name={Platform.OS === "android" ? "arrow-left" : "chevron-left"}
        size={24}
        color={colors.foreground}
      />
    </Pressable>
  );
}

function BrandedSignInFrame({
  look,
  title,
  notice,
  error,
  errorAction,
  back,
  footer,
  children,
}: SignInFrameProps & { readonly look: SignInLook }): ReactNode {
  const colors = useNativeTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const wide = useIsWideLayout();
  const hasAside = isRenderedNode(look.aside);
  const portrait = isPortraitWindow({ width, height });
  const twoPane = hasAside && !portrait && width >= TWO_PANE_MIN_WIDTH;
  const stackedAside = hasAside && portrait && width >= STACKED_ASIDE_MIN_WIDTH;
  // Pixel widths, not flex: a flex row inside the scroll content collapses to zero width on its first layout.
  const contentWidth = Math.min(width, twoPane ? TWO_PANE_CONTENT_MAX_WIDTH : AUTH_PAGE_MAX_WIDTH);
  const paneSpace = contentWidth - 2 * CONTENT_SIDE_PADDING - TWO_PANE_GAP;
  const asideWidth = Math.round(
    (paneSpace * ASIDE_MAX_WIDTH) / (ASIDE_MAX_WIDTH + AUTH_PAGE_MAX_WIDTH),
  );
  const asidePane = (
    <View
      key="aside"
      testID="sign-in-aside"
      style={twoPane ? { width: asideWidth } : brandedStyles.asideStacked}
    >
      {look.aside}
    </View>
  );
  const mainPane = (
    <View
      key="main"
      testID="sign-in-main"
      style={[brandedStyles.main, twoPane && { width: paneSpace - asideWidth }]}
    >
      {look.brand === null ? null : (
        <View
          style={[brandedStyles.brandSlot, isSystemLook(colors) && brandedStyles.brandSlotCentered]}
        >
          {look.brand}
        </View>
      )}
      <BrandedCard title={title} notice={notice} error={error} errorAction={errorAction}>
        {children}
      </BrandedCard>
      {footer === undefined ? null : <View style={brandedStyles.footer}>{footer}</View>}
    </View>
  );
  // The main pane stays first in the tree; landscape only reverses the drawing (row-reverse), so rotating moves no native view and a focused input keeps focus and keyboard.
  const panes = [mainPane, stackedAside || twoPane ? asidePane : null];
  return (
    <View style={[brandedStyles.scroll, { backgroundColor: colors.background }]}>
      {Platform.OS === "android" ? null : look.backdrop}
      <ScrollView
        style={brandedStyles.scroll}
        contentContainerStyle={[
          brandedStyles.content,
          { width: contentWidth },
          { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {back === undefined ? null : (
          <BackButton
            back={back}
            style={[
              brandedStyles.backRow,
              Platform.OS === "android"
                ? brandedStyles.backAndroid
                : [
                    brandedStyles.backIos,
                    { backgroundColor: colors.card, borderColor: colors.borderStrong },
                  ],
            ]}
          />
        )}
        <View
          testID="sign-in-body"
          style={[
            brandedStyles.body,
            wide && !stackedAside && brandedStyles.bodyCentered,
            stackedAside && { marginTop: Math.round(height * STACKED_TOP_SHARE) },
          ]}
        >
          <View
            style={[twoPane && brandedStyles.layoutRow, stackedAside && brandedStyles.layoutColumn]}
          >
            {panes}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

/** Title, optional notice and error, then the page's own content. `back` puts an arrow into the top corner, as on a pushed page. With a brand the content sits in a card and `footer` (the legal links) below it. */
export function SignInFrame(props: SignInFrameProps): ReactNode {
  const colors = useNativeTheme();
  const insets = useSafeAreaInsets();
  const look = useContext(SignInBrandContext);
  if (look !== undefined) return <BrandedSignInFrame look={look} {...props} />;
  const { title, notice, error, errorAction, back, footer, children } = props;
  const android = Platform.OS === "android";
  return (
    <View style={[signInStyles.pageBackdrop, { backgroundColor: colors.background }]}>
      <ScrollView
        testID="sign-in-scroll"
        style={signInStyles.pageScroll}
        contentContainerStyle={[
          signInStyles.page,
          android && signInStyles.pageAndroid,
          { paddingTop: insets.top + 48, paddingBottom: insets.bottom },
        ]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {back === undefined ? null : (
          <BackButton back={back} style={[signInStyles.back, { top: insets.top }]} />
        )}
        <Text
          style={[
            signInStyles.title,
            android && signInStyles.titleAndroid,
            { color: colors.foreground },
            fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
          ]}
          accessibilityRole="header"
        >
          {title}
        </Text>
        <FrameMessages
          notice={notice}
          error={error}
          errorAction={errorAction}
          noticeStyle={signInStyles.notice}
        />
        {children}
        {footer}
      </ScrollView>
    </View>
  );
}

/** The same card as the grouped rows of the native forms. */
export function useCardStyle(): ViewStyle[] {
  const colors = useNativeTheme();
  return [
    signInStyles.card,
    {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      ...cardEdgeStyle(colors),
    },
  ];
}

const DISABLED_FILL_SHARE = 0.12;
const DISABLED_LABEL_SHARE = 0.38;

/** The eye of a password field: shows what was typed. */
function RevealButton({
  testId,
  shown,
  onPress,
  style,
}: {
  readonly testId: string;
  readonly shown: boolean;
  readonly onPress: () => void;
  readonly style?: StyleProp<ViewStyle>;
}): ReactNode {
  const colors = useNativeTheme();
  const t = useTranslation();
  return (
    <Pressable
      role="button"
      testID={testId}
      accessibilityLabel={t(
        shown ? "kumiko.native.signIn.hidePassword" : "kumiko.native.signIn.showPassword",
      )}
      hitSlop={LINK_HIT_SLOP}
      onPress={onPress}
      style={style}
    >
      <ControlSymbol name={shown ? "eye-off" : "eye"} size={22} color={colors.mutedForeground} />
    </Pressable>
  );
}

/** One input of the sign-in: a row of the grouped card, or on Android an outlined field with a floating label. */
export function SignInTextField({
  label,
  value,
  style,
  labelAction,
  hint,
  invalid = false,
  secureTextEntry,
  ...input
}: TextInputProps & {
  readonly label: string;
  readonly value: string;
  /** A link for this field, e.g. "Forgot password?": beside the label (branded look) or below the outlined field (Android). */
  readonly labelAction?: SignInAction;
  /** A quiet line under the field. */
  readonly hint?: string;
  /** Marks the field the error above the form is about. */
  readonly invalid?: boolean;
}): ReactNode {
  const colors = useNativeTheme();
  const labelId = useId();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const branded = useIsBrandedSignIn();
  const [shown, setShown] = useState(false);
  const fieldProps = {
    ...input,
    value,
    accessibilityLabel: label,
    selectionColor: colors.primary,
    secureTextEntry: secureTextEntry === true && !shown,
    ...(invalid && { "aria-invalid": true }),
  };
  const textColor = invalid ? colors.destructive : colors.foreground;
  const reveal =
    secureTextEntry === true ? (
      <RevealButton
        testId={`${input.testID}-reveal`}
        shown={shown}
        onPress={() => setShown(!shown)}
        style={Platform.OS === "android" && !branded ? undefined : signInStyles.reveal}
      />
    ) : null;
  const withReveal = (field: ReactNode): ReactNode =>
    reveal === null ? (
      field
    ) : (
      <View style={signInStyles.revealBox}>
        {field}
        {reveal}
      </View>
    );
  if (branded && !isSystemLook(colors)) {
    return (
      <View style={brandedStyles.field}>
        <View style={brandedStyles.labelRow}>
          <Text nativeID={labelId} style={inkStyle(colors, colors.foreground, brandedStyles.label)}>
            {label}
          </Text>
          {labelAction === undefined ? null : (
            <Pressable
              role="button"
              testID={labelAction.testId}
              hitSlop={LINK_HIT_SLOP}
              onPress={labelAction.onPress}
            >
              <Text style={inkStyle(colors, colors.primary, brandedStyles.labelAction)}>
                {labelAction.label}
              </Text>
            </Pressable>
          )}
        </View>
        {withReveal(
          <TextInput
            {...fieldProps}
            style={[
              brandedStyles.input,
              reveal !== null && signInStyles.revealInput,
              {
                color: colors.foreground,
                backgroundColor: colors.card,
                borderColor: invalid ? colors.destructive : colors.borderStrong,
              },
              fontFamilyStyle(colors.fontFamily),
              style,
            ]}
          />,
        )}
        {hint === undefined ? null : (
          <Text style={inkStyle(colors, colors.mutedForeground, brandedStyles.hint)}>{hint}</Text>
        )}
      </View>
    );
  }
  if (Platform.OS !== "android") {
    const field = withReveal(
      <TextInput
        {...fieldProps}
        placeholder={label}
        placeholderTextColor={invalid ? colors.destructive : colors.mutedForeground}
        style={[
          ...inkStyle(colors, textColor, signInStyles.input),
          reveal !== null && signInStyles.revealInput,
          style,
        ]}
      />,
    );
    if (hint === undefined) return field;
    return (
      <View>
        {field}
        <Text style={inkStyle(colors, colors.mutedForeground, brandedStyles.fieldHint)}>
          {hint}
        </Text>
      </View>
    );
  }
  const outlined = (
    <AndroidOutlinedField
      chrome={{ shape: "line", label, labelId, required: false, hasError: invalid, outlined: true }}
      filled={value !== ""}
      onPress={() => inputRef.current?.focus()}
    >
      <OutlineAwareTextInput
        {...fieldProps}
        ref={inputRef}
        style={[...inkStyle(colors, colors.foreground, signInStyles.inputAndroid), style]}
      />
      {reveal}
    </AndroidOutlinedField>
  );
  if (hint === undefined && labelAction === undefined) return outlined;
  return (
    <View>
      {outlined}
      {hint === undefined ? null : (
        <Text style={inkStyle(colors, colors.mutedForeground, brandedStyles.fieldHint)}>
          {hint}
        </Text>
      )}
      {labelAction === undefined ? null : <LinkButton {...labelAction} />}
    </View>
  );
}

/** The inputs of a sign-in page: ruled rows in one card, or on Android separate outlined fields 16 apart. */
export function SignInFields({ children }: { readonly children: ReactNode }): ReactNode {
  const card = useCardStyle();
  const systemLook = isSystemLook(useNativeTheme());
  if (useIsBrandedSignIn() && !systemLook) {
    return <View style={brandedStyles.fields}>{children}</View>;
  }
  if (Platform.OS === "android") return <View style={signInStyles.fieldsAndroid}>{children}</View>;
  return (
    <View style={card}>
      {Children.toArray(children).map((child, index) => (
        <Fragment key={isValidElement(child) ? child.key : String(child)}>
          {index > 0 && <HairlineRule inset={ROW_INSET} />}
          {child}
        </Fragment>
      ))}
    </View>
  );
}

function submitLookOf(
  colors: NativeTheme,
  state: {
    readonly branded: boolean;
    readonly disabled: boolean;
    readonly busy: boolean;
  },
) {
  // The brand button keeps its full colour while fields are open: pressing it says what is missing.
  if (state.branded) {
    return {
      box: [
        isSystemLook(colors) ? signInStyles.submit : brandedStyles.submit,
        { backgroundColor: colors.brand ?? colors.primary },
        state.busy && brandedStyles.submitDim,
      ],
      label: colors.brandForeground ?? colors.primaryForeground,
    };
  }
  // Material 3 disabled button: the text colour at 12% on the surface, its label at 38%.
  if (Platform.OS === "android" && state.disabled && !state.busy) {
    const fill = mixHex(colors.background, colors.foreground, DISABLED_FILL_SHARE);
    const label = mixHex(colors.background, colors.foreground, DISABLED_LABEL_SHARE);
    return {
      box: [signInStyles.submit, { backgroundColor: fill ?? colors.secondary }],
      label: label ?? colors.mutedForeground,
    };
  }
  return {
    box: [
      signInStyles.submit,
      { backgroundColor: colors.primary },
      (state.disabled || state.busy) && signInStyles.submitDim,
    ],
    label: colors.primaryForeground,
  };
}

export function SubmitButton({
  testId,
  label,
  disabled,
  busy,
  onPress,
}: SignInAction & { readonly disabled: boolean; readonly busy: boolean }): ReactNode {
  const colors = useNativeTheme();
  const t = useTranslation();
  const branded = useIsBrandedSignIn();
  const look = submitLookOf(colors, { branded, disabled, busy });
  const [pressedTooEarly, setPressedTooEarly] = useState(false);
  // Valid again clears the hint, so emptying a field later does not show it without a new press.
  if (!disabled && pressedTooEarly) setPressedTooEarly(false);
  const inert = busy || (disabled && !branded);
  const button = (
    <Pressable
      role="button"
      testID={testId}
      disabled={inert}
      // Android rewrites a view's spoken text reliably only with a label; else "busy" can stick.
      accessibilityLabel={label}
      accessibilityState={{ disabled: inert, busy }}
      onPress={branded && disabled ? () => setPressedTooEarly(true) : onPress}
      style={look.box}
    >
      {busy ? (
        <ActivityIndicator size="small" color={look.label} />
      ) : (
        <Text style={inkStyle(colors, look.label, signInStyles.submitLabel)}>{label}</Text>
      )}
    </Pressable>
  );
  if (!pressedTooEarly || !disabled) return button;
  return (
    <>
      <Text
        role="alert"
        testID={`${testId}-incomplete`}
        style={inkStyle(colors, colors.destructive, { fontSize: 15 })}
      >
        {t("kumiko.native.signIn.incomplete")}
      </Text>
      {button}
    </>
  );
}

/** A plain tinted button under the main button, like "Forgot password?" in the system's sign-in forms; no card of its own. */
export function SignInCellButton({ testId, label, onPress }: SignInAction): ReactNode {
  const colors = useNativeTheme();
  return (
    <Pressable role="button" testID={testId} onPress={onPress} style={signInStyles.link}>
      <Text style={inkStyle(colors, colors.primary, brandedStyles.cellButtonLabel)}>{label}</Text>
    </Pressable>
  );
}

export function LinkButton({
  testId,
  label,
  onPress,
  quiet = false,
}: SignInAction & {
  /** A small grey text button, for the way out beside the page's one main button. */
  readonly quiet?: boolean;
}): ReactNode {
  const colors = useNativeTheme();
  return (
    <Pressable role="button" testID={testId} onPress={onPress} style={signInStyles.link}>
      <Text
        style={inkStyle(
          colors,
          quiet ? colors.mutedForeground : colors.primary,
          signInStyles.linkLabel,
          quiet && brandedStyles.linkQuietLabel,
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** A link in the text flow, without the padding of a link button. */
function InlineLink({
  testId,
  label,
  onPress,
  style,
}: SignInAction & { readonly style?: StyleProp<ViewStyle> }): ReactNode {
  const colors = useNativeTheme();
  const linkStyle = isSystemLook(colors)
    ? brandedStyles.promptLinkSystem
    : brandedStyles.promptLink;
  return (
    <Pressable
      role="button"
      testID={testId}
      hitSlop={LINK_HIT_SLOP}
      onPress={onPress}
      style={style}
    >
      <Text style={inkStyle(colors, colors.primary, linkStyle)}>{label}</Text>
    </Pressable>
  );
}

/** A line of text with a link at its end, e.g. "No account yet? Sign up". */
export function PromptLink({
  prompt,
  ...link
}: SignInAction & { readonly prompt: string }): ReactNode {
  const colors = useNativeTheme();
  return (
    <View style={brandedStyles.promptRow}>
      <Text style={inkStyle(colors, colors.mutedForeground, brandedStyles.labelAction)}>
        {`${prompt} `}
      </Text>
      <InlineLink {...link} />
    </View>
  );
}
