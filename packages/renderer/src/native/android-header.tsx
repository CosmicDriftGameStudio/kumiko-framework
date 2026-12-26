import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { type ReactNode, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { NativeActionOverflowMenu } from "./action-overflow-menu.tsx";
import {
  CREATE_BUTTON_KEY,
  DONE_BUTTON_KEY,
  type HeaderButtonSpec,
  type HeaderCollapseSpec,
  type HeaderMenuEntrySpec,
  type HeaderSelectionSpec,
  type HeaderSpec,
  LARGE_TITLE_HEIGHT,
  SELECTION_DELETE_KEY,
  SELECTION_END_KEY,
} from "./header-spec.ts";
import { fontFamilyStyle, mainButtonColors } from "./palette.ts";
import { SectionedMenuSheet } from "./sectioned-menu-sheet.tsx";
import { type SystemMenuAction, useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { titleLines } from "./title-lines.ts";

const MAIN_KEY = "main";
const EDIT_KEY = "edit";
const ICON_SIZE = 24;
const TARGET_SIZE = 48;
/** The back arrow and the search icon, which the system draws, stand this much below the middle of our own items. */
const SYSTEM_ICON_OFFSET = 4;

const barStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    filled: {
      minHeight: 40,
      paddingHorizontal: 20,
      borderRadius: 20,
      marginRight: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mainButtonColors(colors).fill,
    },
    filledDestructive: { backgroundColor: colors.destructive },
    filledLabel: {
      fontSize: 14,
      fontWeight: "500",
      color: mainButtonColors(colors).label,
      ...fontFamilyStyle(colors.fontFamily),
    },
    icon: {
      width: TARGET_SIZE,
      height: TARGET_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    // Puts a form's arrow and title where the system draws them on the other pages.
    leave: { marginLeft: -12, marginRight: 4 },
    dim: { opacity: 0.4 },
    actions: { flexDirection: "row", alignItems: "center" },
    besideSystemIcons: { transform: [{ translateY: SYSTEM_ICON_OFFSET }] },
    destructiveLabel: { color: colors.destructiveForeground },
    barTitle: {
      fontSize: 20,
      lineHeight: 24,
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    selectionTitle: {
      fontSize: 20,
      color: colors.foreground,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

/** The form's main action as a filled text button at the right of the bar. */
export function BarMainButton({
  button,
  onPress,
}: {
  readonly button: HeaderButtonSpec;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  return (
    <Pressable
      role="button"
      testID="bar-main"
      accessibilityLabel={button.label}
      accessibilityState={{ disabled: button.disabled === true }}
      disabled={button.disabled === true}
      onPress={onPress}
      style={[
        styles.filled,
        button.destructive === true && styles.filledDestructive,
        button.disabled === true && styles.dim,
      ]}
    >
      <Text style={[styles.filledLabel, button.destructive === true && styles.destructiveLabel]}>
        {button.label}
      </Text>
    </Pressable>
  );
}

/** The record's edit action as a pencil at the right of the bar. */
function EditButton({
  button,
  onPress,
}: {
  readonly button: HeaderButtonSpec;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      role="button"
      testID="bar-edit"
      accessibilityLabel={button.label}
      accessibilityState={{ disabled: button.disabled === true }}
      disabled={button.disabled === true}
      onPress={onPress}
      style={[styles.icon, button.disabled === true && styles.dim]}
    >
      <ControlSymbol name="pencil" size={ICON_SIZE} color={theme.foreground} />
    </Pressable>
  );
}

function isDrawnInBar(button: HeaderButtonSpec): boolean {
  return button.opensPopover === true || button.key === CREATE_BUTTON_KEY;
}

function menuActionsOf(menu: readonly HeaderMenuEntrySpec[]): readonly SystemMenuAction[] {
  return menu.map((entry) => ({
    id: entry.key,
    title: entry.label,
    ...(entry.checked !== undefined && { checked: entry.checked }),
    ...(entry.destructive === true && { destructive: true }),
    ...(entry.disabled === true && { disabled: true }),
    ...(entry.subtitle !== undefined && { subtitle: entry.subtitle }),
    ...(entry.section !== undefined && { section: entry.section }),
  }));
}

/** A bar button that opens a page of its own, e.g. the filter sheet or the create form. */
function BarButton({
  button,
  onPress,
}: {
  readonly button: HeaderButtonSpec;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      role="button"
      testID={`bar-${button.key}`}
      accessibilityLabel={button.label}
      accessibilityState={{ disabled: button.disabled === true }}
      disabled={button.disabled === true}
      onPress={onPress}
      style={[styles.icon, button.disabled === true && styles.dim]}
    >
      <ControlSymbol
        name={button.iconKey ?? "more-horizontal"}
        size={ICON_SIZE}
        color={button.active === true ? theme.primary : theme.foreground}
      />
    </Pressable>
  );
}

/** A list's filter or "more" menu in the app bar: the system menu with checks and sections, else a sheet with the same groups. */
function BarMenu({
  button,
  menu,
  pressLatest,
}: {
  readonly button: HeaderButtonSpec;
  readonly menu: readonly HeaderMenuEntrySpec[];
  readonly pressLatest: (key: string) => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  const { Menu } = useSystemControls();
  const [open, setOpen] = useState(false);
  const actions = menuActionsOf(menu);
  const symbol = (
    <ControlSymbol
      name={button.iconKey ?? "more-horizontal"}
      size={ICON_SIZE}
      color={button.active === true ? theme.primary : theme.foreground}
    />
  );
  if (Menu === undefined) {
    return (
      <>
        <Pressable
          role="button"
          testID={`bar-${button.key}`}
          accessibilityLabel={button.label}
          onPress={() => setOpen(true)}
          style={styles.icon}
        >
          {symbol}
        </Pressable>
        {open ? (
          <SectionedMenuSheet
            title={button.label}
            entries={actions}
            onPick={pressLatest}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </>
    );
  }
  return (
    <Menu actions={actions} onPick={pressLatest}>
      <View
        role="button"
        testID={`bar-${button.key}`}
        accessibilityLabel={button.label}
        style={styles.icon}
      >
        {symbol}
      </View>
    </Menu>
  );
}

function BarMenus({
  buttons,
  pressLatest,
}: {
  readonly buttons: readonly HeaderButtonSpec[];
  readonly pressLatest: (key: string) => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  return (
    <View style={styles.actions}>
      {buttons.map((button) => {
        if (button.menu !== undefined) {
          return (
            <BarMenu
              key={button.key}
              button={button}
              menu={button.menu}
              pressLatest={pressLatest}
            />
          );
        }
        return isDrawnInBar(button) ? (
          <BarButton key={button.key} button={button} onPress={() => pressLatest(button.key)} />
        ) : null;
      })}
    </View>
  );
}

/** The arrow at the left of a form's bar; leaving goes through the form's discard question. */
function LeaveButton({ onPress }: { readonly onPress: () => void }): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  return (
    <Pressable
      role="button"
      testID="bar-back"
      accessibilityLabel={t("kumiko.actions.back")}
      onPress={onPress}
      style={[styles.icon, styles.leave]}
    >
      <ControlSymbol name="arrow-left" size={ICON_SIZE} color={theme.foreground} />
    </Pressable>
  );
}

/** Puts an item of ours on the midline of the icons the system draws into the bar. */
function BesideSystemIcons({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(barStyles);
  return <View style={styles.besideSystemIcons}>{children}</View>;
}

const beside = (node: ReactNode): ReactNode => <BesideSystemIcons>{node}</BesideSystemIcons>;

/** A page's title in the bar; it wraps between words only, a single long word shrinks instead. */
function BarTitle({ children }: { readonly children: string }): ReactNode {
  const styles = useThemedStyles(barStyles);
  return (
    <Text
      role="heading"
      testID="bar-title"
      numberOfLines={titleLines(children)}
      adjustsFontSizeToFit
      minimumFontScale={0.8}
      style={styles.barTitle}
    >
      {children}
    </Text>
  );
}

/** The small title of the bar fades in as the page's large title scrolls away. */
function CollapsedBarTitle({ collapse }: { readonly collapse: HeaderCollapseSpec }): ReactNode {
  const styles = useThemedStyles(barStyles);
  const opacity = collapse.scrollY.interpolate({
    inputRange: [LARGE_TITLE_HEIGHT / 2, LARGE_TITLE_HEIGHT],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  return (
    <Animated.Text
      role="heading"
      testID="bar-title"
      numberOfLines={2}
      style={[styles.barTitle, { opacity }]}
    >
      {collapse.title}
    </Animated.Text>
  );
}

function SelectionTitle({ title }: { readonly title: string }): ReactNode {
  const styles = useThemedStyles(barStyles);
  return (
    <Text role="heading" testID="selection-count" style={styles.selectionTitle}>
      {title}
    </Text>
  );
}

function SelectionEnd({
  label,
  onPress,
}: {
  readonly label: string;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      role="button"
      testID="selection-end"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.icon}
    >
      <ControlSymbol name="x" size={ICON_SIZE} color={theme.foreground} />
    </Pressable>
  );
}

function SelectionActions({
  selection,
  pressLatest,
}: {
  readonly selection: HeaderSelectionSpec;
  readonly pressLatest: (key: string) => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  const { deleteAction, overflow } = selection;
  return (
    <View style={styles.actions}>
      {deleteAction === undefined ? null : (
        <Pressable
          role="button"
          testID="selection-delete"
          accessibilityLabel={deleteAction.label}
          onPress={() => pressLatest(SELECTION_DELETE_KEY)}
          style={styles.icon}
        >
          <ControlSymbol name="trash" size={ICON_SIZE} color={theme.foreground} />
        </Pressable>
      )}
      {overflow.length === 0 ? null : (
        <NativeActionOverflowMenu
          items={overflow.map((entry) => ({
            id: entry.key,
            label: entry.label,
            onSelect: () => pressLatest(entry.key),
          }))}
          label={selection.overflowLabel}
          testId="selection-more"
        />
      )}
    </View>
  );
}

/**
 * Android draws two bar items itself: a form's main action (arrow at the left, filled text button at the
 * right) and a record's edit pencil. Every other button keeps the system items.
 */
export function androidBarOptionsOf(
  spec: HeaderSpec,
  latest: {
    readonly pressLatest: (key: string) => void;
    readonly closeLatest: () => void;
    /** The page needs no back arrow, e.g. because a sidebar beside it lists it. */
    readonly hideBack?: boolean;
  },
): NativeStackNavigationOptions {
  const { selection, collapse } = spec;
  const barFill =
    collapse === undefined ? undefined : { headerStyle: { backgroundColor: collapse.barFill } };
  if (selection !== undefined) {
    return {
      ...barFill,
      headerBackVisible: false,
      headerLeft: () =>
        beside(
          <SelectionEnd
            label={selection.endLabel}
            onPress={() => latest.pressLatest(SELECTION_END_KEY)}
          />,
        ),
      headerTitle: () => beside(<SelectionTitle title={selection.title} />),
      headerRight: () =>
        beside(<SelectionActions selection={selection} pressLatest={latest.pressLatest} />),
    };
  }
  const buttons = spec.buttons ?? [];
  const main = buttons.find((button) => button.key === MAIN_KEY);
  const edit = buttons.find((button) => button.key === EDIT_KEY);
  // Ends a mode of the page, so the back arrow stays next to it.
  const done = buttons.find((button) => button.key === DONE_BUTTON_KEY);
  const filled = main ?? done;
  return {
    ...barFill,
    headerBackVisible: latest.hideBack === true ? false : undefined,
    headerTitle:
      collapse === undefined
        ? ({ children }) => beside(<BarTitle>{children}</BarTitle>)
        : () => beside(<CollapsedBarTitle collapse={collapse} />),
    headerLeft:
      main === undefined ? undefined : () => beside(<LeaveButton onPress={latest.closeLatest} />),
    headerRight:
      filled !== undefined
        ? () =>
            beside(<BarMainButton button={filled} onPress={() => latest.pressLatest(filled.key)} />)
        : edit !== undefined
          ? () => beside(<EditButton button={edit} onPress={() => latest.pressLatest(EDIT_KEY)} />)
          : buttons.some((button) => button.menu !== undefined || isDrawnInBar(button))
            ? () => beside(<BarMenus buttons={buttons} pressLatest={latest.pressLatest} />)
            : undefined,
  };
}
