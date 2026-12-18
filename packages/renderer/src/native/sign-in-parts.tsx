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
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "../index.ts";
import { AndroidOutlinedField, OutlineAwareTextInput } from "./android-outlined-field.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { HairlineRule, isRenderedNode, useIsWideLayout } from "./layout-helpers.tsx";
import {
  cardEdgeStyle,
  fontFamilyStyle,
  isSystemLook,
  type NativeTheme,
  radiusScale,
} from "./palette.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { isPortraitWindow } from "./sidebar-width.ts";
import { mixHex } from "./surface-container.ts";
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
  page: { flex: 1, width: "100%", maxWidth: AUTH_PAGE_MAX_WIDTH, paddingHorizontal: 24, gap: 14 },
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
  error: { fontSize: 14, lineHeight: 20 },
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
    flexDirection: "row",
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
  backAndroid: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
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
  cellButton: {
    minHeight: FIELD_MIN_HEIGHT,
    justifyContent: "center",
    paddingHorizontal: ROW_INSET,
  },
  cellButtonLabel: { fontSize: FIELD_FONT_SIZE },
  linkQuietLabel: { fontSize: 15 },
  footer: { alignItems: "center" },
});

type SignInLook = {
  readonly brand: ReactNode;
  readonly backdrop?: ReactNode;
  readonly aside?: ReactNode;
};

// Present = the branded card look; `brand` is the logo above the card, null for pages that sit under a header.
const SignInBrandContext = createContext<SignInLook | undefined>(undefined);
const HEADERLESS_LOOK: SignInLook = { brand: null };

/** Without a brand the sign-in keeps its plain look. */
export function SignInBrandProvider({
  brand,
  backdrop,
  aside,
  children,
}: {
  readonly brand: ReactNode;
  /** Fills the page behind the card; shown only together with a brand. */
  readonly backdrop?: ReactNode;
  /** Beside the card on windows wide enough for two columns; shown only together with a brand. */
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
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

/** The card of the branded look: title, text and error above the page's own content. */
export function BrandedCard({
  title,
  notice,
  error,
  children,
}: {
  readonly title: string;
  readonly notice?: { readonly testId: string; readonly text: string } | undefined;
  readonly error: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const colors = useNativeTheme();
  // A screen header that owns the title already says it.
  const titledByHeader = useContext(ScreenHeaderContext)?.setTitle !== undefined;
  const system = isSystemLook(colors);
  return (
    <View
      style={
        system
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
      {notice === undefined ? null : (
        <Text
          style={[
            brandedStyles.cardText,
            { color: colors.mutedForeground },
            fontFamilyStyle(colors.fontFamily),
          ]}
          testID={notice.testId}
        >
          {notice.text}
        </Text>
      )}
      {error === undefined ? null : (
        <Text
          style={[
            signInStyles.error,
            { color: colors.destructive },
            fontFamilyStyle(colors.fontFamily),
          ]}
          testID="login-error"
          accessibilityRole="alert"
        >
          {error}
        </Text>
      )}
      {children}
    </View>
  );
}

function BackArrow({ back }: { readonly back: SignInFrameBack }): ReactNode {
  const colors = useNativeTheme();
  const android = Platform.OS === "android";
  return (
    <Pressable
      role="button"
      testID={back.testId}
      accessibilityLabel={back.label}
      onPress={back.onPress}
      style={[
        brandedStyles.backRow,
        android
          ? brandedStyles.backAndroid
          : [
              brandedStyles.backIos,
              { backgroundColor: colors.card, borderColor: colors.borderStrong },
            ],
      ]}
    >
      <ControlSymbol
        name={android ? "arrow-left" : "chevron-left"}
        size={24}
        color={colors.foreground}
      />
    </Pressable>
  );
}

type SignInLayout = {
  readonly twoPane: boolean;
  readonly stackedAside: boolean;
  readonly contentWidth: number;
  readonly asideWidth: number;
  readonly mainWidth: number;
  readonly bodyStyle: StyleProp<ViewStyle>;
  readonly groupStyle: StyleProp<ViewStyle>;
};

function signInLayoutOf(args: {
  readonly hasAside: boolean;
  readonly wide: boolean;
  readonly width: number;
  readonly height: number;
}): SignInLayout {
  const { hasAside, wide, width, height } = args;
  const portrait = isPortraitWindow({ width, height });
  const twoPane = hasAside && !portrait && width >= TWO_PANE_MIN_WIDTH;
  const stackedAside = hasAside && portrait && width >= STACKED_ASIDE_MIN_WIDTH;
  // Pixel widths, not flex: a flex row inside the scroll content collapses to zero width on its first layout.
  const contentWidth = Math.min(width, twoPane ? TWO_PANE_CONTENT_MAX_WIDTH : AUTH_PAGE_MAX_WIDTH);
  const paneSpace = contentWidth - 2 * CONTENT_SIDE_PADDING - TWO_PANE_GAP;
  const asideWidth = Math.round(
    (paneSpace * ASIDE_MAX_WIDTH) / (ASIDE_MAX_WIDTH + AUTH_PAGE_MAX_WIDTH),
  );
  const bodyStyle: StyleProp<ViewStyle> = [
    brandedStyles.body,
    wide && !stackedAside && brandedStyles.bodyCentered,
    stackedAside && { marginTop: Math.round(height * STACKED_TOP_SHARE) },
  ];
  const groupStyle = twoPane
    ? brandedStyles.layoutRow
    : stackedAside
      ? brandedStyles.layoutColumn
      : undefined;
  return {
    twoPane,
    stackedAside,
    contentWidth,
    asideWidth,
    mainWidth: paneSpace - asideWidth,
    bodyStyle,
    groupStyle,
  };
}

function BrandedSignInFrame({
  look,
  title,
  notice,
  error,
  back,
  footer,
  children,
}: {
  readonly look: SignInLook;
  readonly title: string;
  readonly notice: { readonly testId: string; readonly text: string } | undefined;
  readonly error: string | undefined;
  readonly back: SignInFrameBack | undefined;
  readonly footer: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const colors = useNativeTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const wide = useIsWideLayout();
  const { twoPane, stackedAside, contentWidth, asideWidth, mainWidth, bodyStyle, groupStyle } =
    signInLayoutOf({ hasAside: isRenderedNode(look.aside), wide, width, height });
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
      style={[brandedStyles.main, twoPane && { width: mainWidth }]}
    >
      {look.brand === null ? null : (
        <View
          style={[brandedStyles.brandSlot, isSystemLook(colors) && brandedStyles.brandSlotCentered]}
        >
          {look.brand}
        </View>
      )}
      <BrandedCard title={title} notice={notice} error={error}>
        {children}
      </BrandedCard>
      {footer === undefined ? null : <View style={brandedStyles.footer}>{footer}</View>}
    </View>
  );
  const panes = stackedAside ? [mainPane, asidePane] : twoPane ? [asidePane, mainPane] : [mainPane];
  // Keyed panes in one array (static JSX slots would remount on reorder): the card (and a focused input) survives a resize or rotation; reading order follows the visual order (form first when stacked).
  return (
    <View style={[brandedStyles.scroll, { backgroundColor: colors.background }]}>
      {look.backdrop}
      <ScrollView
        style={brandedStyles.scroll}
        contentContainerStyle={[
          brandedStyles.content,
          { width: contentWidth },
          {
            paddingTop: insets.top + 8,
            paddingBottom: insets.bottom + 24,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {back === undefined ? null : <BackArrow back={back} />}
        <View testID="sign-in-body" style={bodyStyle}>
          <View style={groupStyle}>{panes}</View>
        </View>
      </ScrollView>
    </View>
  );
}

type SignInFrameBack = {
  readonly testId: string;
  readonly label: string;
  readonly onPress: () => void;
};

/** Title, optional notice and error, then the page's own content. `back` puts an arrow into the top corner, as on a pushed page. With a brand the content sits in a card and `footer` (the legal links) below it. */
export function SignInFrame({
  title,
  notice,
  error,
  back,
  footer,
  children,
}: {
  readonly title: string;
  readonly notice?: { readonly testId: string; readonly text: string } | undefined;
  readonly error: string | undefined;
  readonly back?: SignInFrameBack | undefined;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const colors = useNativeTheme();
  const insets = useSafeAreaInsets();
  const look = useContext(SignInBrandContext);
  if (look !== undefined) {
    return (
      <BrandedSignInFrame
        look={look}
        title={title}
        notice={notice}
        error={error}
        back={back}
        footer={footer}
      >
        {children}
      </BrandedSignInFrame>
    );
  }
  return (
    <View style={[signInStyles.pageBackdrop, { backgroundColor: colors.background }]}>
      <View
        style={[
          signInStyles.page,
          Platform.OS === "android" && signInStyles.pageAndroid,
          { paddingTop: insets.top + 48, paddingBottom: insets.bottom },
        ]}
      >
        {back === undefined ? null : (
          <Pressable
            role="button"
            testID={back.testId}
            accessibilityLabel={back.label}
            onPress={back.onPress}
            style={[signInStyles.back, { top: insets.top }]}
          >
            <ControlSymbol
              name={Platform.OS === "android" ? "arrow-left" : "chevron-left"}
              size={24}
              color={colors.foreground}
            />
          </Pressable>
        )}
        <Text
          style={[
            signInStyles.title,
            Platform.OS === "android" && signInStyles.titleAndroid,
            { color: colors.foreground },
            fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
          ]}
          accessibilityRole="header"
        >
          {title}
        </Text>
        {notice === undefined ? null : (
          <Text
            style={[
              signInStyles.notice,
              { color: colors.mutedForeground },
              fontFamilyStyle(colors.fontFamily),
            ]}
            testID={notice.testId}
          >
            {notice.text}
          </Text>
        )}
        {error === undefined ? null : (
          <Text
            style={[
              signInStyles.error,
              { color: colors.destructive },
              fontFamilyStyle(colors.fontFamily),
            ]}
            testID="login-error"
            accessibilityRole="alert"
          >
            {error}
          </Text>
        )}
        {children}
        {footer}
      </View>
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

/** One input of the sign-in: a row of the grouped card, or on Android an outlined field with a floating label. */
export function SignInTextField({
  label,
  value,
  style,
  labelAction,
  hint,
  ...input
}: TextInputProps & {
  readonly label: string;
  readonly value: string;
  /** Branded look only: a link at the right of the label, e.g. "Forgot password?". */
  readonly labelAction?: {
    readonly testId: string;
    readonly label: string;
    readonly onPress: () => void;
  };
  /** Branded look only: a quiet line under the field. */
  readonly hint?: string;
}): ReactNode {
  const colors = useNativeTheme();
  const labelId = useId();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const branded = useIsBrandedSignIn();
  const system = isSystemLook(colors);
  const textColor = { color: colors.foreground };
  if (branded && !system) {
    return (
      <View style={brandedStyles.field}>
        <View style={brandedStyles.labelRow}>
          <Text
            nativeID={labelId}
            style={[
              brandedStyles.label,
              { color: colors.foreground },
              fontFamilyStyle(colors.fontFamily),
            ]}
          >
            {label}
          </Text>
          {labelAction === undefined ? null : (
            <Pressable
              role="button"
              testID={labelAction.testId}
              hitSlop={LINK_HIT_SLOP}
              onPress={labelAction.onPress}
            >
              <Text
                style={[
                  brandedStyles.labelAction,
                  { color: colors.primary },
                  fontFamilyStyle(colors.fontFamily),
                ]}
              >
                {labelAction.label}
              </Text>
            </Pressable>
          )}
        </View>
        <TextInput
          {...input}
          value={value}
          accessibilityLabel={label}
          selectionColor={colors.primary}
          style={[
            brandedStyles.input,
            {
              color: colors.foreground,
              backgroundColor: colors.card,
              borderColor: colors.borderStrong,
            },
            fontFamilyStyle(colors.fontFamily),
            style,
          ]}
        />
        {hint === undefined ? null : (
          <Text
            style={[
              brandedStyles.hint,
              { color: colors.mutedForeground },
              fontFamilyStyle(colors.fontFamily),
            ]}
          >
            {hint}
          </Text>
        )}
      </View>
    );
  }
  if (Platform.OS !== "android") {
    const field = (
      <TextInput
        {...input}
        value={value}
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={colors.mutedForeground}
        selectionColor={colors.primary}
        style={[signInStyles.input, textColor, fontFamilyStyle(colors.fontFamily), style]}
      />
    );
    if (hint === undefined) return field;
    return (
      <View>
        {field}
        <Text
          style={[
            brandedStyles.fieldHint,
            { color: colors.mutedForeground },
            fontFamilyStyle(colors.fontFamily),
          ]}
        >
          {hint}
        </Text>
      </View>
    );
  }
  return (
    <AndroidOutlinedField
      chrome={{ shape: "line", label, labelId, required: false, hasError: false, outlined: true }}
      filled={value !== ""}
      onPress={() => inputRef.current?.focus()}
    >
      <OutlineAwareTextInput
        {...input}
        ref={inputRef}
        value={value}
        accessibilityLabel={label}
        selectionColor={colors.primary}
        style={[signInStyles.inputAndroid, textColor, fontFamilyStyle(colors.fontFamily), style]}
      />
    </AndroidOutlinedField>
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

type SubmitLook = {
  readonly box: StyleProp<ViewStyle>;
  readonly label: string;
  readonly spinner: string;
};

function submitLookOf(
  colors: NativeTheme,
  state: {
    readonly branded: boolean;
    readonly system: boolean;
    readonly disabled: boolean;
    readonly busy: boolean;
  },
): SubmitLook {
  const inert = state.disabled || state.busy;
  // The brand button keeps its full colour while fields are open: pressing it says what is missing.
  if (state.branded) {
    return {
      box: [
        state.system ? signInStyles.submit : brandedStyles.submit,
        { backgroundColor: colors.brand ?? colors.primary },
        state.busy && brandedStyles.submitDim,
      ],
      label: colors.brandForeground ?? colors.primaryForeground,
      spinner: colors.brandForeground ?? colors.primaryForeground,
    };
  }
  // Material 3 disabled button: the text colour at 12% on the surface, its label at 38%.
  if (Platform.OS === "android" && state.disabled && !state.busy) {
    const fill = mixHex(colors.background, colors.foreground, DISABLED_FILL_SHARE);
    const label = mixHex(colors.background, colors.foreground, DISABLED_LABEL_SHARE);
    return {
      box: [signInStyles.submit, { backgroundColor: fill ?? colors.secondary }],
      label: label ?? colors.mutedForeground,
      spinner: colors.primaryForeground,
    };
  }
  return {
    box: [
      signInStyles.submit,
      { backgroundColor: colors.primary },
      inert && signInStyles.submitDim,
    ],
    label: colors.primaryForeground,
    spinner: colors.primaryForeground,
  };
}

export function SubmitButton({
  testId,
  label,
  disabled,
  busy,
  onPress,
}: {
  readonly testId: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const colors = useNativeTheme();
  const t = useTranslation();
  const branded = useIsBrandedSignIn();
  const look = submitLookOf(colors, { branded, system: isSystemLook(colors), disabled, busy });
  const [pressedTooEarly, setPressedTooEarly] = useState(false);
  // Valid again clears the hint, so emptying a field later does not show it without a new press.
  if (!disabled && pressedTooEarly) setPressedTooEarly(false);
  const inert = busy || (disabled && !branded);
  const button = (
    <Pressable
      role="button"
      testID={testId}
      disabled={inert}
      accessibilityState={{ disabled: inert, busy }}
      onPress={branded && disabled ? () => setPressedTooEarly(true) : onPress}
      style={look.box}
    >
      {busy ? (
        <ActivityIndicator size="small" color={look.spinner} />
      ) : (
        <Text
          style={[
            signInStyles.submitLabel,
            { color: look.label },
            fontFamilyStyle(colors.fontFamily),
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
  if (!pressedTooEarly || !disabled) return button;
  return (
    <>
      <Text
        role="alert"
        testID={`${testId}-incomplete`}
        style={[{ fontSize: 15, color: colors.destructive }, fontFamilyStyle(colors.fontFamily)]}
      >
        {t("kumiko.native.signIn.incomplete")}
      </Text>
      {button}
    </>
  );
}

/** One tinted button cell in a group of its own, like "Forgot password?" in the system's sign-in forms. */
export function SignInCellButton({
  testId,
  label,
  onPress,
}: {
  readonly testId: string;
  readonly label: string;
  readonly onPress: () => void;
}): ReactNode {
  const colors = useNativeTheme();
  const card = useCardStyle();
  return (
    <View style={card}>
      <Pressable role="button" testID={testId} onPress={onPress} style={brandedStyles.cellButton}>
        <Text
          style={[
            brandedStyles.cellButtonLabel,
            { color: colors.primary },
            fontFamilyStyle(colors.fontFamily),
          ]}
        >
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

export function LinkButton({
  testId,
  label,
  onPress,
  quiet = false,
}: {
  readonly testId: string;
  readonly label: string;
  readonly onPress: () => void;
  /** A small grey text button, for the way out beside the page's one main button. */
  readonly quiet?: boolean;
}): ReactNode {
  const colors = useNativeTheme();
  return (
    <Pressable role="button" testID={testId} onPress={onPress} style={signInStyles.link}>
      <Text
        style={[
          signInStyles.linkLabel,
          quiet && brandedStyles.linkQuietLabel,
          { color: quiet ? colors.mutedForeground : colors.primary },
          fontFamilyStyle(colors.fontFamily),
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** A line of text with a link at its end, e.g. "No account yet? Sign up". */
export function PromptLink({
  testId,
  prompt,
  label,
  onPress,
}: {
  readonly testId: string;
  readonly prompt: string;
  readonly label: string;
  readonly onPress: () => void;
}): ReactNode {
  const colors = useNativeTheme();
  return (
    <View style={brandedStyles.promptRow}>
      <Text
        style={[
          brandedStyles.labelAction,
          { color: colors.mutedForeground },
          fontFamilyStyle(colors.fontFamily),
        ]}
      >
        {`${prompt} `}
      </Text>
      <Pressable role="button" testID={testId} hitSlop={LINK_HIT_SLOP} onPress={onPress}>
        <Text
          style={[
            isSystemLook(colors) ? brandedStyles.promptLinkSystem : brandedStyles.promptLink,
            { color: colors.primary },
            fontFamilyStyle(colors.fontFamily),
          ]}
        >
          {label}
        </Text>
      </Pressable>
    </View>
  );
}
