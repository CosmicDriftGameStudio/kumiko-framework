import {
  type ComponentRef,
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useRef,
} from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextLayoutEvent,
  View,
} from "react-native";
import { Group, homeStyles, Row } from "./home-parts.tsx";
import { flattenChildren, isRenderedNode, ROW_CONTENT_INSET, RowRule } from "./layout-helpers.tsx";
import { SwitchRow } from "./notifications/parts.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { NativeSwipe, type NativeSwipeAction } from "./row-swipe.tsx";
import { sectionHeadingStyle } from "./section-heading.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

const AVATAR_SIZE = 40;
const AVATAR_GAP = 12;
const TEXT_LINE_HEIGHT = 22;
const TEXT_CELL_PADDING = 12;
const MAIL_TEXT_INSET = ROW_CONTENT_INSET + AVATAR_SIZE + AVATAR_GAP;

const cellStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    footer: {
      paddingHorizontal: 32,
      paddingTop: 6,
      fontSize: 13,
      color: colors.mutedForeground,
      ...font,
    },
    valueCell: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: ROW_CONTENT_INSET,
      paddingVertical: 8,
    },
    valueLabel: {
      flexShrink: 1,
      maxWidth: "60%",
      fontSize: 17,
      color: colors.foreground,
      ...font,
    },
    valueText: {
      flex: 1,
      textAlign: "right",
      fontSize: 17,
      color: colors.mutedForeground,
      ...font,
    },
    disabled: { opacity: 0.4 },
    textInput: {
      paddingHorizontal: ROW_CONTENT_INSET,
      paddingVertical: TEXT_CELL_PADDING,
      fontSize: 17,
      lineHeight: TEXT_LINE_HEIGHT,
      color: colors.foreground,
      ...font,
    },
    paragraph: {
      paddingHorizontal: ROW_CONTENT_INSET,
      paddingVertical: TEXT_CELL_PADDING,
      fontSize: 17,
      lineHeight: TEXT_LINE_HEIGHT,
      color: colors.foreground,
      ...font,
    },
    paragraphMeasure: { position: "absolute", left: 0, right: 0, opacity: 0 },
    paragraphMuted: { color: colors.mutedForeground },
    paragraphFootnote: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
    statusCell: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: ROW_CONTENT_INSET,
      paddingVertical: 10,
    },
    statusBody: { flex: 1, gap: 2 },
    statusText: { fontSize: 17, color: colors.foreground, ...font },
    statusSubtitle: { fontSize: 13, color: colors.mutedForeground, ...font },
    mailRow: {
      flexDirection: "row",
      gap: AVATAR_GAP,
      paddingHorizontal: ROW_CONTENT_INSET,
      paddingVertical: 10,
      backgroundColor: colors.card,
    },
    avatar: {
      width: AVATAR_SIZE,
      height: AVATAR_SIZE,
      borderRadius: AVATAR_SIZE / 2,
      backgroundColor: colors.statusNeutral,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarText: { fontSize: 17, fontWeight: "500", color: colors.destructiveForeground, ...font },
    mailSymbol: {
      width: AVATAR_SIZE,
      height: AVATAR_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    mailBody: { flex: 1, gap: 2 },
    mailTopLine: { flexDirection: "row", alignItems: "center", gap: 6 },
    mailDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.destructive },
    mailTitle: { flex: 1, fontSize: 17, fontWeight: "600", color: colors.foreground, ...font },
    mailTime: { fontSize: 15, color: colors.mutedForeground, ...font },
    mailSubject: { fontSize: 15, color: colors.foreground, ...font },
    mailPreview: { fontSize: 15, color: colors.mutedForeground, ...font },
    titleSubtitle: {
      paddingHorizontal: ROW_CONTENT_INSET,
      paddingBottom: 8,
      fontSize: 15,
      color: colors.mutedForeground,
      ...font,
    },
    unavailable: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 32,
      paddingVertical: 48,
    },
    unavailableTitle: {
      fontSize: 20,
      fontWeight: "600",
      textAlign: "center",
      color: colors.foreground,
      ...font,
    },
    unavailableText: {
      fontSize: 15,
      textAlign: "center",
      color: colors.mutedForeground,
      ...font,
    },
  });
});

/** Tells a cell whether a rule stands above it; the group sets it, so a cell never draws its own style. */
// Undefined outside a group, so a row can tell "first in a group" from "on its own".
const RuledContext = createContext<boolean | undefined>(undefined);

function useRuledInGroup(): boolean {
  return useContext(RuledContext) ?? false;
}

/** A group of cells on the grouped background: rounded and inset on iPhone, a plain list on Android. The title stands above, the footer below. */
export function NativeGroup({
  title,
  footer,
  children,
}: {
  readonly title?: string;
  readonly footer?: string;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(cellStyles);
  const cells = flattenChildren(children).filter(isRenderedNode);
  return (
    <>
      <Group title={title}>
        {cells.map((cell, index) => (
          <RuledContext key={cellKeyOf(cell, index)} value={index > 0}>
            {cell}
          </RuledContext>
        ))}
      </Group>
      {footer === undefined ? null : <Text style={styles.footer}>{footer}</Text>}
    </>
  );
}

function cellKeyOf(cell: ReactNode, index: number): string {
  if (typeof cell === "object" && cell !== null && "key" in cell && cell.key !== null) {
    return String(cell.key);
  }
  return `cell-${index}`;
}

export type NativeCellTone = "ok" | "warn" | "bad" | "info";

export type NativeCellProps = {
  readonly title: string;
  readonly subtitle?: string;
  /** A quiet figure or word at the end, before the chevron. */
  readonly value?: string;
  readonly count?: number;
  /** A neutral symbol key, drawn before the title in the accent colour, or in the colour of `tone`. */
  readonly symbol?: string;
  readonly tone?: NativeCellTone;
  readonly chevron?: boolean;
  readonly destructive?: boolean;
  /** The title in the accent colour: a cell that starts something. */
  readonly accent?: boolean;
  /** Without it the row only shows: no button role for screen readers. */
  readonly onPress?: () => void;
  readonly testID?: string;
};

function CellLeading({
  symbol,
  tone,
}: {
  readonly symbol: string;
  readonly tone: NativeCellTone | undefined;
}): ReactNode {
  const theme = useNativeTheme();
  const color = tone === undefined ? theme.primary : toneColors(theme, tone).text;
  return <ControlSymbol name={symbol} size={22} color={color} />;
}

/** A row that opens a page or runs something. */
export function NativeCell({
  title,
  subtitle,
  value,
  count,
  symbol,
  tone,
  chevron = true,
  destructive = false,
  accent = false,
  onPress,
  testID,
}: NativeCellProps): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const ruled = useRuledInGroup();
  const figure = value ?? (count === undefined ? undefined : String(count));
  const leading = symbol === undefined ? undefined : <CellLeading symbol={symbol} tone={tone} />;
  return (
    <Row
      testID={testID ?? `cell-${title}`}
      label={title}
      hint={subtitle}
      ruled={ruled}
      chevron={chevron}
      destructive={destructive}
      accent={accent}
      leading={leading}
      trailing={
        figure === undefined ? null : (
          <Text numberOfLines={1} style={styles.count}>
            {figure}
          </Text>
        )
      }
      onPress={onPress}
    />
  );
}

/** A read-only value: the label on the left, the value on the right. */
export function NativeValueCell({
  label,
  value,
  numberOfLines,
  testID,
}: {
  readonly label: string;
  readonly value: string;
  /** Cuts a long value with an ellipsis; without it the value wraps. */
  readonly numberOfLines?: number;
  readonly testID?: string;
}): ReactNode {
  const styles = useThemedStyles(cellStyles);
  const ruled = useRuledInGroup();
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${value}`}
      testID={testID ?? `value-cell-${label}`}
      style={styles.valueCell}
    >
      {ruled ? <RowRule /> : null}
      <Text style={styles.valueLabel}>{label}</Text>
      <Text numberOfLines={numberOfLines} style={styles.valueText}>
        {value}
      </Text>
    </View>
  );
}

/** A line that does something: the accent colour, or red for what ends something. Keep a destructive one in a group of its own. */
export function NativeButtonCell({
  title,
  onPress,
  destructive = false,
  disabled = false,
  symbol,
  testID,
}: {
  readonly title: string;
  readonly onPress: () => void;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly symbol?: string;
  readonly testID?: string;
}): ReactNode {
  const styles = useThemedStyles(cellStyles);
  const ruled = useRuledInGroup();
  const theme = useNativeTheme();
  const leading =
    symbol === undefined ? undefined : (
      <ControlSymbol
        name={symbol}
        size={22}
        color={destructive ? theme.destructive : theme.primary}
      />
    );
  return (
    <View style={disabled ? styles.disabled : undefined}>
      <Row
        testID={testID ?? `button-cell-${title}`}
        label={title}
        ruled={ruled}
        chevron={false}
        destructive={destructive}
        accent={!destructive}
        leading={leading}
        disabled={disabled}
        onPress={onPress}
      />
    </View>
  );
}

/** An input without a frame inside a group. `multiline` gives at least `minLines` lines. */
export function NativeTextCell({
  value,
  onChangeText,
  placeholder,
  accessibilityLabel,
  multiline = false,
  minLines = 4,
  autoFocus = false,
  maxLength,
  onFocus,
  ref,
  testID,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly placeholder: string;
  /** Defaults to the placeholder. */
  readonly accessibilityLabel?: string;
  readonly multiline?: boolean;
  readonly minLines?: number;
  readonly autoFocus?: boolean;
  readonly maxLength?: number;
  readonly onFocus?: () => void;
  /** The input itself, e.g. to focus it or scroll it above the keyboard. */
  readonly ref?: Ref<ComponentRef<typeof TextInput>>;
  readonly testID?: string;
}): ReactNode {
  const styles = useThemedStyles(cellStyles);
  const theme = useNativeTheme();
  const ruled = useRuledInGroup();
  return (
    <View>
      {ruled ? <RowRule /> : null}
      <TextInput
        ref={ref}
        maxLength={maxLength}
        onFocus={onFocus}
        testID={testID ?? `text-cell-${placeholder}`}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.mutedForeground}
        selectionColor={theme.primary}
        keyboardAppearance={theme.dark ? "dark" : "light"}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        multiline={multiline}
        autoFocus={autoFocus}
        textAlignVertical={multiline ? "top" : "center"}
        style={[
          styles.textInput,
          multiline && { minHeight: minLines * TEXT_LINE_HEIGHT + 2 * TEXT_CELL_PADDING },
        ]}
      />
    </View>
  );
}

/** A switch row: title, an optional line under it, the system switch at the end. */
export function NativeSwitchCell({
  title,
  subtitle,
  value,
  onValueChange,
  disabled = false,
  testID,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly value: boolean;
  readonly onValueChange: (next: boolean) => void;
  readonly disabled?: boolean;
  readonly testID?: string;
}): ReactNode {
  const ruled = useRuledInGroup();
  return (
    <SwitchRow
      testID={testID ?? `switch-cell-${title}`}
      label={title}
      description={subtitle}
      value={value}
      disabled={disabled}
      ruled={ruled}
      onChange={onValueChange}
    />
  );
}

/** `fullLines` is the line count of the same text laid out without a limit. */
export function isTruncatedAt(fullLines: number, numberOfLines: number): boolean {
  return fullLines > numberOfLines;
}

/** Running text in a group, e.g. a note or a message body; `numberOfLines` cuts it with an ellipsis. `onTruncatedChange` reports whether that cut hides text. */
export function NativeParagraphCell({
  text,
  numberOfLines,
  variant = "body",
  onTruncatedChange,
  testID,
}: {
  readonly text: string;
  readonly numberOfLines?: number;
  readonly variant?: "body" | "muted" | "footnote";
  readonly onTruncatedChange?: (truncated: boolean) => void;
  readonly testID?: string;
}): ReactNode {
  const styles = useThemedStyles(cellStyles);
  const ruled = useRuledInGroup();
  const reported = useRef<boolean | undefined>(undefined);
  // iOS counts only the lines inside the clamp, so the full count comes from an invisible copy without a limit.
  const reportTruncation = (event: TextLayoutEvent): void => {
    if (onTruncatedChange === undefined || numberOfLines === undefined) return;
    const truncated = isTruncatedAt(event.nativeEvent.lines.length, numberOfLines);
    if (truncated === reported.current) return;
    reported.current = truncated;
    onTruncatedChange(truncated);
  };
  const paragraphStyle = [
    styles.paragraph,
    variant === "muted" && styles.paragraphMuted,
    variant === "footnote" && styles.paragraphFootnote,
  ];
  return (
    <View testID={testID ?? "paragraph-cell"}>
      {ruled ? <RowRule /> : null}
      <Text numberOfLines={numberOfLines} style={paragraphStyle}>
        {text}
      </Text>
      {onTruncatedChange === undefined || numberOfLines === undefined ? null : (
        <Text
          testID="paragraph-cell-measure"
          aria-hidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          onTextLayout={reportTruncation}
          style={[paragraphStyle, styles.paragraphMeasure]}
        >
          {text}
        </Text>
      )}
    </View>
  );
}

/** A section header outside any group, like "Mailboxes" in Mail. */
export function NativeSectionHeader({
  title,
  testID,
}: {
  readonly title: string;
  readonly testID?: string;
}): ReactNode {
  const styles = useThemedStyles(homeStyles);
  return (
    <Text
      role="heading"
      testID={testID ?? `section-header-${title}`}
      style={sectionHeadingStyle(styles.heading, styles.headingAndroid)}
    >
      {title}
    </Text>
  );
}

const STATUS_SYMBOL: Readonly<Record<NativeCellTone, string>> = {
  ok: "check-circle-fill",
  warn: "alert-triangle",
  bad: "alert-triangle",
  info: "info",
};

/** A notice in a group: a symbol in the colour of the tone, the text in the normal text colour. */
export function NativeStatusCell({
  tone,
  text,
  subtitle,
  numberOfLines,
  testID,
}: {
  readonly tone: NativeCellTone;
  readonly text: string;
  readonly subtitle?: string;
  /** Cuts the text and the subtitle each at this many lines. */
  readonly numberOfLines?: number;
  readonly testID?: string;
}): ReactNode {
  const styles = useThemedStyles(cellStyles);
  const theme = useNativeTheme();
  const ruled = useRuledInGroup();
  return (
    <View testID={testID ?? `status-cell-${tone}`} style={styles.statusCell}>
      {ruled ? <RowRule /> : null}
      <ControlSymbol name={STATUS_SYMBOL[tone]} size={22} color={toneColors(theme, tone).text} />
      <View style={styles.statusBody}>
        <Text numberOfLines={numberOfLines} style={styles.statusText}>
          {text}
        </Text>
        {subtitle === undefined ? null : (
          <Text numberOfLines={numberOfLines} style={styles.statusSubtitle}>
            {subtitle}
          </Text>
        )}
      </View>
    </View>
  );
}

export type NativeMenuAction = {
  readonly id: string;
  readonly title: string;
  readonly symbol?: string;
  readonly destructive?: boolean;
  readonly onPress: () => void;
};

export type NativeMailRowProps = {
  /** One or two letters on the grey disc; without it the row has no avatar. */
  readonly avatarText?: string;
  /** A grey symbol key in the avatar's place, e.g. where the entry came from; `avatarText` wins when both are set. */
  readonly symbol?: string;
  readonly title: string;
  readonly time: string;
  readonly subject: string;
  readonly preview: string;
  /** A red dot before the title; the text is what screen readers say for it. */
  readonly urgent?: string;
  /** A warning mark after the title; the text is what screen readers say for it. */
  readonly flag?: string;
  /** No rule above the first row. Default: the place in a `NativeGroup`, else a rule. */
  readonly ruled?: boolean;
  readonly onPress: () => void;
  readonly swipeActions?: readonly NativeSwipeAction[];
  /** The menu of a long press. */
  readonly menuActions?: readonly NativeMenuAction[];
  readonly testID?: string;
};

function MailRowMenu({
  actions,
  children,
}: {
  readonly actions: readonly NativeMenuAction[];
  readonly children: ReactNode;
}): ReactNode {
  const { Menu } = useSystemControls();
  if (Menu === undefined || actions.length === 0) return children;
  return (
    <Menu
      onLongPress
      actions={actions.map((action) => ({
        id: action.id,
        title: action.title,
        ...(action.symbol !== undefined && { symbol: action.symbol }),
        ...(action.destructive === true && { destructive: true }),
      }))}
      onPick={(id) => actions.find((action) => action.id === id)?.onPress()}
    >
      {children}
    </Menu>
  );
}

/** A mail-list row: sender and time on top, subject, two lines of preview. */
export function NativeMailRow({
  avatarText,
  symbol,
  title,
  time,
  subject,
  preview,
  urgent,
  flag,
  ruled,
  onPress,
  swipeActions = [],
  menuActions = [],
  testID,
}: NativeMailRowProps): ReactNode {
  const styles = useThemedStyles(cellStyles);
  const theme = useNativeTheme();
  const ruledInGroup = useContext(RuledContext);
  const showsRule = ruled ?? ruledInGroup ?? true;
  const hasLead = avatarText !== undefined || symbol !== undefined;
  const spoken = [urgent, flag, title, time, subject, preview].filter(
    (part): part is string => part !== undefined && part !== "",
  );
  return (
    <NativeSwipe actions={swipeActions} rest={theme.card}>
      <MailRowMenu actions={menuActions}>
        <Pressable
          role="button"
          testID={testID ?? `mail-row-${title}`}
          accessibilityLabel={spoken.join(", ")}
          onPress={onPress}
          style={styles.mailRow}
        >
          {showsRule ? <RowRule inset={hasLead ? MAIL_TEXT_INSET : ROW_CONTENT_INSET} /> : null}
          {avatarText !== undefined ? (
            <View aria-hidden style={styles.avatar}>
              <Text style={styles.avatarText}>{avatarText}</Text>
            </View>
          ) : symbol === undefined ? null : (
            <View aria-hidden testID="mail-symbol" style={styles.mailSymbol}>
              <ControlSymbol name={symbol} size={26} color={theme.mutedForeground} />
            </View>
          )}
          <View style={styles.mailBody}>
            <View style={styles.mailTopLine}>
              {urgent === undefined ? null : <View testID="mail-urgent" style={styles.mailDot} />}
              <Text numberOfLines={1} style={styles.mailTitle}>
                {title}
              </Text>
              {flag === undefined ? null : (
                <View testID="mail-flag" aria-hidden>
                  <ControlSymbol name="alert-triangle" size={15} color={theme.statusWarn} />
                </View>
              )}
              <Text style={styles.mailTime}>{time}</Text>
              {Platform.OS === "android" ? null : <DisclosureChevron />}
            </View>
            <Text numberOfLines={1} style={styles.mailSubject}>
              {subject}
            </Text>
            <Text numberOfLines={2} style={styles.mailPreview}>
              {preview}
            </Text>
          </View>
        </Pressable>
      </MailRowMenu>
    </NativeSwipe>
  );
}

/** The grey line right under a large title: "Updated 00:57", "Offline · updated 22:47". */
export function NativeTitleSubtitle({
  text,
  testID,
}: {
  readonly text: string;
  readonly testID?: string;
}): ReactNode {
  const styles = useThemedStyles(cellStyles);
  return (
    <Text testID={testID ?? "title-subtitle"} style={styles.titleSubtitle}>
      {text}
    </Text>
  );
}

/** Nothing here: a large grey symbol, a title and one line of text. */
export function NativeContentUnavailable({
  symbol,
  title,
  text,
  testID,
}: {
  readonly symbol: string;
  readonly title: string;
  readonly text?: string;
  readonly testID?: string;
}): ReactNode {
  const styles = useThemedStyles(cellStyles);
  const theme = useNativeTheme();
  return (
    <View testID={testID ?? "content-unavailable"} style={styles.unavailable}>
      <ControlSymbol name={symbol} size={48} color={theme.mutedForeground} />
      <Text role="heading" style={styles.unavailableTitle}>
        {title}
      </Text>
      {text === undefined ? null : <Text style={styles.unavailableText}>{text}</Text>}
    </View>
  );
}
