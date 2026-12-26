import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";
import { type HostInstance, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useListTotalQuery } from "../app/use-list-total.ts";
import { useQuery } from "../hooks/use-query.ts";
import { lastSegment, useTranslation } from "../index.ts";
import { WebOnlyScreensContext } from "./custom-screen-web.ts";
import { useReportOffline } from "./dashboard-offline-notice.tsx";
import type { HomeEntry, HomeGroup } from "./home-groups.ts";
import type { HomeListTarget } from "./home-lists.ts";
import { ROW_CONTENT_INSET, RowRule } from "./layout-helpers.tsx";
import { cardEdgeStyle, fontFamilyStyle, mainButtonColors, radiusScale } from "./palette.ts";
import { useRegisterRefetch } from "./screen-refresh.tsx";
import {
  androidSectionHeading,
  brandSectionHeading,
  iosSectionHeading,
  sectionHeadingStyle,
} from "./section-heading.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors, toneNameOf } from "./tone-colors.ts";

const TILE_SIZE = 32;
const ROW_GAP = 12;

export const homeStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    heading: {
      ...iosSectionHeading(colors),
      paddingHorizontal: 32,
      paddingTop: 24,
      paddingBottom: 6,
      ...font,
    },
    headingAndroid: androidSectionHeading(colors),
    headingBrand: brandSectionHeading(colors, { paddingHorizontal: 16, paddingBottom: 10 }),
    group: {
      marginHorizontal: 16,
      marginTop: 20,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      ...cardEdgeStyle(colors),
      overflow: "hidden",
    },
    groupAfterHeading: { marginTop: 0 },
    groupEmpty: { marginTop: 0, borderWidth: 0 },
    row: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: ROW_GAP,
      paddingHorizontal: ROW_CONTENT_INSET,
      paddingVertical: 8,
    },
    rowSelected: { backgroundColor: colors.secondary },
    leading: { width: TILE_SIZE, alignItems: "center", justifyContent: "center" },
    tile: {
      width: TILE_SIZE,
      height: TILE_SIZE,
      borderRadius: 8,
      backgroundColor: mainButtonColors(colors).fill,
      alignItems: "center",
      justifyContent: "center",
    },
    label: { flex: 1, fontSize: 17, color: colors.foreground, ...font },
    labelSelected: { fontWeight: "600" },
    labelDestructive: { color: colors.destructive },
    labelStacked: { flex: 0 },
    labelAccent: { color: colors.primary },
    labelBlock: { flex: 1, gap: 2 },
    hint: { fontSize: 13, color: colors.mutedForeground, ...font },
    hintAttention: { color: colors.destructive },
    count: { fontSize: 17, color: colors.mutedForeground, ...font },
    pill: {
      minWidth: 22,
      paddingHorizontal: 7,
      paddingVertical: 1,
      borderRadius: 11,
      alignItems: "center",
    },
    pillText: { fontSize: 13, fontWeight: "600", ...font },
    bottom: { height: 32 },
    sidebarGroup: {
      marginHorizontal: 12,
      marginTop: 12,
      backgroundColor: "transparent",
      borderWidth: 0,
    },
    sidebarHeading: { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 4 },
    sidebarRow: { minHeight: 44, borderRadius: 12, paddingHorizontal: 12 },
    sidebarRowSelected: { backgroundColor: colors.primary },
    sidebarTileSelected: { backgroundColor: "transparent" },
    onAccent: { color: colors.primaryForeground },
    pillOnAccent: { backgroundColor: "rgba(255,255,255,0.25)" },
  });
});

/** The sidebar draws its groups straight on the column (no cards, no rules) and marks the pick as an accent pill. */
export const SidebarLookContext = createContext(false);

/** Lets a row's trailing figure turn white on the accent pill. */
const SelectedRowContext = createContext(false);

/** Set by a scrolling list: a selected row hands itself over so the list can bring it into view. */
export const RevealRowContext = createContext<((row: HostInstance) => void) | undefined>(undefined);

type RowProps = {
  readonly label: string;
  readonly icon?: string | undefined;
  /** A drawn mark in place of the icon tile: a bare symbol or dot that keeps the tile's width, so the rule and the text line up. */
  readonly leading?: ReactNode;
  readonly testID: string;
  readonly selected?: boolean;
  readonly ruled: boolean;
  /** Without it the row only shows: it is not a button and does not react to a tap. */
  readonly onPress?: (() => void) | undefined;
  /** Spoken in place of the texts on the row, e.g. to name an urgent state the symbol only shows. */
  readonly accessibilityLabel?: string;
  /** A row that is shown but not available: the tap does nothing and screen readers say so. */
  readonly disabled?: boolean;
  readonly chevron?: boolean | "always";
  readonly trailing?: ReactNode;
  /** One line cut off in the middle, for labels that are keys: both ends stay readable. */
  readonly singleLine?: boolean;
  /** A red label, for the action that ends something (signing out). */
  readonly destructive?: boolean;
  /** A quiet second line under the label; `hintAttention` turns it red for something the person has to act on. */
  readonly hint?: string | undefined;
  readonly hintAttention?: boolean;
  /** A quiet line below the hint, e.g. the way out of what a red hint reports. */
  readonly hintNote?: string;
  /** The label in the accent colour, for a row that starts something instead of opening a page. */
  readonly accent?: boolean;
  /** The trailing control (a switch) is the one element screen readers find; a tap on the row still acts on it. */
  readonly holdsControl?: boolean;
};

function RowText({
  label,
  hint,
  hintAttention,
  hintNote,
  singleLine,
  destructive,
  accent,
  highlighted,
  onAccent,
}: Pick<
  RowProps,
  "label" | "hint" | "hintAttention" | "hintNote" | "singleLine" | "destructive" | "accent"
> & { readonly highlighted: boolean; readonly onAccent: boolean }): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const sidebar = useContext(SidebarLookContext);
  const stacked = hint !== undefined && hint !== "";
  // A sidebar row is one line like Apple's: wrapping breaks a long compound word mid-word.
  const lines = (singleLine === true || sidebar) && {
    numberOfLines: 1,
    ellipsizeMode: singleLine === true ? ("middle" as const) : ("tail" as const),
  };
  const labelText = (
    <Text
      {...lines}
      style={[
        styles.label,
        highlighted && styles.labelSelected,
        destructive && styles.labelDestructive,
        onAccent && styles.onAccent,
        accent && styles.labelAccent,
        stacked && styles.labelStacked,
      ]}
    >
      {label}
    </Text>
  );
  if (!stacked) return labelText;
  return (
    <View style={styles.labelBlock}>
      {labelText}
      <Text style={[styles.hint, hintAttention && styles.hintAttention]}>{hint}</Text>
      {hintNote === undefined ? null : <Text style={styles.hint}>{hintNote}</Text>}
    </View>
  );
}

function rowAccessProps({
  holdsControl,
  onPress,
  disabled,
  accessibilityLabel,
}: Pick<RowProps, "holdsControl" | "onPress" | "disabled" | "accessibilityLabel">) {
  if (holdsControl === true) return { accessible: false };
  return {
    ...(onPress !== undefined && { role: "button" as const }),
    ...(disabled === true && { accessibilityState: { disabled: true } }),
    ...(accessibilityLabel !== undefined && { accessibilityLabel }),
  };
}

export function Row({
  icon,
  leading,
  testID,
  selected = false,
  ruled,
  onPress,
  accessibilityLabel,
  disabled = false,
  chevron = true,
  trailing,
  holdsControl,
  ...text
}: RowProps): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const theme = useNativeTheme();
  const sidebar = useContext(SidebarLookContext);
  const onAccent = sidebar && selected;
  // In a list of choices iOS marks the current one with a check mark and leaves the row as it is.
  const checked = selected && !sidebar && Platform.OS === "ios";
  const highlighted = selected && !checked;
  const tileIcon = useSystemControls().Symbol === undefined ? undefined : icon;
  const tileDrawn = leading !== undefined || tileIcon !== undefined;
  const textInset = tileDrawn ? ROW_CONTENT_INSET + TILE_SIZE + ROW_GAP : ROW_CONTENT_INSET;
  const reveal = useContext(RevealRowContext);
  const rowRef = useRef<HostInstance>(null);
  useEffect(() => {
    if (selected && rowRef.current !== null) reveal?.(rowRef.current);
  }, [selected, reveal]);
  return (
    <Pressable
      ref={rowRef}
      {...rowAccessProps({ holdsControl, onPress, disabled, accessibilityLabel })}
      testID={testID}
      aria-selected={selected}
      style={[
        styles.row,
        sidebar && styles.sidebarRow,
        highlighted && (sidebar ? styles.sidebarRowSelected : styles.rowSelected),
      ]}
      disabled={disabled}
      {...(onPress !== undefined && { onPress })}
    >
      {ruled && !sidebar ? <RowRule inset={textInset} /> : null}
      {leading === undefined ? null : <View style={styles.leading}>{leading}</View>}
      {leading !== undefined || tileIcon === undefined ? null : (
        <View style={[styles.tile, onAccent && styles.sidebarTileSelected]}>
          <ControlSymbol
            name={tileIcon}
            size={18}
            color={onAccent ? theme.primaryForeground : mainButtonColors(theme).label}
          />
        </View>
      )}
      <RowText {...text} highlighted={highlighted} onAccent={onAccent} />
      <SelectedRowContext value={onAccent}>{trailing}</SelectedRowContext>
      {checked ? <ControlSymbol name="check" size={18} color={theme.primary} /> : null}
      {chevron === "always" || (chevron && Platform.OS !== "android") ? (
        <DisclosureChevron />
      ) : null}
    </Pressable>
  );
}

export function Group({
  title,
  empty = false,
  children,
}: {
  readonly title: string | undefined;
  /** Nothing is drawn inside: the card takes no room. */
  readonly empty?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const sidebar = useContext(SidebarLookContext);
  return (
    <>
      {title === undefined ? null : (
        <Text
          style={[
            sectionHeadingStyle(styles.heading, styles.headingAndroid),
            !sidebar && styles.headingBrand,
            sidebar && styles.sidebarHeading,
          ]}
        >
          {title}
        </Text>
      )}
      <View
        style={[
          styles.group,
          sidebar && styles.sidebarGroup,
          title !== undefined && styles.groupAfterHeading,
          empty && styles.groupEmpty,
        ]}
      >
        {children}
      </View>
    </>
  );
}

// The query runs with the viewer's own rights: an error or a missing right shows no pill.
function BadgePill({ badge }: { readonly badge: NonNullable<HomeEntry["badge"]> }): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const theme = useNativeTheme();
  const onAccent = useContext(SelectedRowContext);
  const { data, error, refetch, answeredAt } = useQuery<Readonly<Record<string, unknown>>>(
    badge.query,
    {},
    { live: true, batch: true },
  );
  useRegisterRefetch(refetch);
  // Without the network the last counter stays; the screen's offline line speaks for it.
  const speaksOffline = useReportOffline({
    error,
    hasData: data !== null,
    answeredAt,
    refetch,
  });
  const count = data?.[badge.field];
  if ((error !== null && !speaksOffline) || typeof count !== "number" || !(count > 0)) return null;
  const colors = toneColors(theme, toneNameOf(badge.tone ?? "negative") ?? "negative");
  return (
    <View
      testID="home-badge"
      style={[styles.pill, onAccent ? styles.pillOnAccent : { backgroundColor: colors.surface }]}
    >
      <Text style={[styles.pillText, onAccent ? styles.onAccent : { color: colors.text }]}>
        {count}
      </Text>
    </View>
  );
}

function ListCount({ target }: { readonly target: HomeListTarget }): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const onAccent = useContext(SelectedRowContext);
  const { total, error, answeredAt, refetch } = useListTotalQuery(target.query, target.basePayload);
  useRegisterRefetch(refetch);
  // Without the network the last count stays; the screen's offline line speaks for it.
  const speaksOffline = useReportOffline({
    error,
    hasData: total !== undefined,
    answeredAt,
    refetch,
  });
  return total === undefined || (error !== null && !speaksOffline) ? null : (
    <Text
      testID={`list-count-${target.entry.qualifiedName}`}
      style={[styles.count, onAccent && styles.onAccent]}
    >
      {total}
    </Text>
  );
}

function InWebHint(): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const onAccent = useContext(SelectedRowContext);
  const t = useTranslation();
  return (
    <Text testID="home-in-web" style={[styles.count, onAccent && styles.onAccent]}>
      {t("kumiko.native.home.inWeb")}
    </Text>
  );
}

// A hand-built screen without a native page says so; otherwise a declared badge outranks the plain list count.
function EntryTrailing({
  entry,
  target,
}: {
  readonly entry: HomeEntry;
  readonly target: HomeListTarget | undefined;
}): ReactNode {
  const webOnlyScreens = useContext(WebOnlyScreensContext);
  if (webOnlyScreens.has(lastSegment(entry.screen))) return <InWebHint />;
  if (entry.badge !== undefined) return <BadgePill badge={entry.badge} />;
  return target === undefined ? null : <ListCount target={target} />;
}

export function EntryGroup({
  group,
  targets,
  onOpen,
  selectedScreenId,
}: {
  readonly group: HomeGroup;
  readonly targets: ReadonlyMap<string, HomeListTarget>;
  readonly onOpen: (screenQn: string) => void;
  /** Set in the sidebar: the entry of this screen stays marked and the rows drop their chevron. */
  readonly selectedScreenId?: string | undefined;
}): ReactNode {
  return (
    <Group title={group.title}>
      {group.entries.map((entry: HomeEntry, index) => (
        <Row
          key={entry.qualifiedName}
          testID={`nav-${entry.qualifiedName}`}
          label={entry.label}
          icon={entry.icon}
          ruled={index > 0}
          selected={
            selectedScreenId !== undefined && lastSegment(entry.screen) === selectedScreenId
          }
          chevron={selectedScreenId === undefined}
          trailing={<EntryTrailing entry={entry} target={targets.get(entry.qualifiedName)} />}
          onPress={() => onOpen(entry.screen)}
        />
      ))}
    </Group>
  );
}
