import type {
  DashboardStatGroupLink,
  DashboardStatPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useEffect } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { countedLabelOf } from "../app/counted-label.ts";
import {
  type DashboardNavigationTarget,
  dashboardNavigationParts,
} from "../app/dashboard-navigation-target.ts";
import type { ScreenParams } from "../app/dashboard-panel-payload.ts";
import { panelPayload } from "../app/dashboard-panel-payload.ts";
import { statToneOf } from "../app/dashboard-stat-tone.ts";
import { resolveDashboardText } from "../app/dashboard-text.ts";
import { type NavApi, useNav } from "../app/nav.tsx";
import { namedFilterNavigateAllows, navigateTargetAllows } from "../app/screen-access.ts";
import type { VisibleWhenVerdict } from "../app/visible-when.ts";
import type { Translate } from "../headless/index.ts";
import { useAppFeatures, useTranslation, useUserRoles } from "../index.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { useDashboardQuery, VisibleWhenGate } from "./dashboard-queries.tsx";
import { useStatBoard } from "./dashboard-stat-board.tsx";
import { Group, homeStyles, Row } from "./home-parts.tsx";
import { useIsWideLayout } from "./layout-helpers.tsx";
import { cardEdgeStyle, fontFamilyStyle, PRESS_RIPPLE, radiusScale } from "./palette.ts";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { type NativeToneName, toneColors } from "./tone-colors.ts";
import { toneFill } from "./tone-fill.ts";

export const SYMBOL_ON_FILL = "#ffffff";
const TILE_GAP = 12;
const MAX_WIDE_COLUMNS = 4;
const PHONE_COLUMNS = 2;

const tileStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    grid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: 16 - TILE_GAP / 2 },
    // The cell stretches to the tallest tile of its row; the tile fills it.
    cell: { padding: TILE_GAP / 2, flexDirection: "column" },
    // Clipped to the card's rounding so the pressed fill does not poke out of the corners.
    pressFill: { flexGrow: 1, borderRadius: radiusScale(colors.radius).xl + 6, overflow: "hidden" },
    card: {
      flexGrow: 1,
      minHeight: 96,
      justifyContent: "space-between",
      gap: 10,
      padding: 14,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      ...cardEdgeStyle(colors),
    },
    top: { flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: 10 },
    symbol: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    number: {
      flexShrink: 1,
      fontSize: 32,
      fontWeight: "700",
      textAlign: "left",
      color: colors.foreground,
      ...(colors.brandLook === true
        ? fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily)
        : font),
    },
    labelRow: { flexDirection: "row", alignItems: "center", gap: 2 },
    label: { flexShrink: 1, fontSize: 13, color: colors.mutedForeground, ...font },
    sub: { fontSize: 12, color: colors.mutedForeground, ...font },
  });
});

function useStatNavigateAllowed(): (stat: DashboardStatPanel) => boolean {
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  return ({ navigate }) =>
    navigate === undefined ||
    (navigateTargetAllows({ screen: navigate.screen }, appFeatures, userRoles) &&
      namedFilterNavigateAllows(navigate, appFeatures, userRoles));
}

function statLabelOf(
  stat: DashboardStatPanel,
  record: Readonly<Record<string, unknown>>,
  numeric: number | undefined,
  wide: boolean,
  translate: Translate,
): string {
  const dynamicLabel = stat.labelField === undefined ? undefined : record[stat.labelField];
  if (typeof dynamicLabel === "string" && dynamicLabel !== "") return dynamicLabel;
  if (!wide && stat.labelNarrow !== undefined) {
    return translate(stat.labelNarrow, numeric === undefined ? {} : { count: numeric });
  }
  return translate(stat.label);
}

// The tile is on the board while mounted; its figure is reported once the query answered.
function useStatReport(
  stat: DashboardStatPanel,
  answeredAt: number | null,
  numeric: number | undefined,
  tone: ReturnType<typeof statToneOf>,
  translate: Translate,
): void {
  const { report, unreport, register, forget } = useStatBoard();
  const { text: label, hasCount: labelHasCount } = countedLabelOf(
    translate,
    stat.narrowLabel ?? stat.label,
    numeric,
  );
  useEffect(() => {
    register(stat.id);
    return () => forget(stat.id);
  }, [stat.id, register, forget]);
  useEffect(() => {
    if (answeredAt === null) {
      // The figure is gone (empty field, refused access): an earlier report must not keep the card saying all clear.
      unreport(stat.id);
      return;
    }
    report(stat.id, { value: numeric, tone, label, labelHasCount, answeredAtMs: answeredAt });
  }, [answeredAt, stat.id, numeric, tone, label, labelHasCount, report, unreport]);
}

// A tone lights the symbol only while there is something to count.
function activeToneOf(
  tone: ReturnType<typeof statToneOf>,
  numeric: number | undefined,
): NativeToneName | undefined {
  return tone !== undefined && tone !== "default" && numeric !== undefined && numeric > 0
    ? tone
    : undefined;
}

/** The tile's own target, else the group's link when the viewer may open it. */
export function useStatTargetOf(
  groupLink: DashboardStatGroupLink | undefined,
): (stat: DashboardStatPanel | undefined) => DashboardNavigationTarget | undefined {
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  return (stat) => {
    if (stat?.navigate !== undefined) return stat.navigate;
    return stat !== undefined &&
      groupLink !== undefined &&
      navigateTargetAllows({ screen: groupLink.screen }, appFeatures, userRoles)
      ? groupLink
      : undefined;
  };
}

export function openStatTarget(nav: NavApi, target: DashboardNavigationTarget): void {
  const { target: screenTarget, options } = dashboardNavigationParts(target);
  nav.navigate(screenTarget, options);
}

/** "Title, figure": the order the iOS system lists read a counted row in. */
export function statAccessibilityLabelOf(label: string, valueText: string): string {
  return valueText === "" ? label : `${label}, ${valueText}`;
}

function StatCard({
  stat,
  fill,
  valueText,
  label,
  subText,
  linked,
}: {
  readonly stat: DashboardStatPanel;
  readonly fill: string;
  readonly valueText: string;
  readonly label: string;
  readonly subText: string | undefined;
  readonly linked: boolean;
}): ReactNode {
  const styles = useThemedStyles(tileStyles);
  return (
    <View
      testID={`dashboard-stat-${stat.id}`}
      accessible
      accessibilityLabel={statAccessibilityLabelOf(label, valueText)}
      style={styles.card}
    >
      <View style={styles.top}>
        {stat.iconKey === undefined ? null : (
          <View style={[styles.symbol, { backgroundColor: fill }]}>
            <ControlSymbol name={stat.iconKey} size={18} color={SYMBOL_ON_FILL} />
          </View>
        )}
        <Text style={styles.number} numberOfLines={1} adjustsFontSizeToFit>
          {valueText}
        </Text>
      </View>
      <View>
        <View style={styles.labelRow}>
          <Text style={styles.label} numberOfLines={2}>
            {label}
          </Text>
          {linked && Platform.OS !== "android" ? <DisclosureChevron /> : null}
        </View>
        {subText === undefined ? null : <Text style={styles.sub}>{subText}</Text>}
      </View>
    </View>
  );
}

const URGENT_TONES: readonly NativeToneName[] = ["bad", "critical", "negative", "error", "danger"];

/** A stat as a system list row: symbol, label, the count on the right (with a red mark before it while urgent), chevron. */
function StatRow({
  stat,
  tone,
  valueText,
  label,
  subText,
  ruled,
  onPress,
  linked,
}: {
  readonly stat: DashboardStatPanel;
  readonly tone: NativeToneName | undefined;
  readonly valueText: string;
  readonly label: string;
  readonly subText: string | undefined;
  readonly ruled: boolean;
  readonly onPress: (() => void) | undefined;
  readonly linked: boolean;
}): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const urgent = tone !== undefined && URGENT_TONES.includes(tone);
  return (
    <Row
      testID={`dashboard-stat-${stat.id}`}
      label={label}
      hint={subText}
      ruled={ruled}
      chevron={linked}
      onPress={onPress}
      accessibilityLabel={statAccessibilityLabelOf(
        urgent ? `${label}, ${t("kumiko.native.dashboard.statUrgent")}` : label,
        valueText,
      )}
      leading={
        stat.iconKey === undefined ? undefined : (
          <ControlSymbol name={stat.iconKey} size={22} color={theme.primary} />
        )
      }
      trailing={
        <View style={statRowTrailing}>
          {urgent ? (
            <View testID={`dashboard-stat-${stat.id}-urgent`} aria-hidden>
              <ControlSymbol
                name="alert-triangle"
                size={17}
                color={toneColors(theme, "bad").text}
              />
            </View>
          ) : null}
          <Text numberOfLines={1} style={styles.count}>
            {valueText}
          </Text>
        </View>
      }
    />
  );
}

const statRowTrailing = { flexDirection: "row", alignItems: "center", gap: 6 } as const;

function statValueTextOf(
  input: {
    readonly stat: DashboardStatPanel;
    readonly numeric: number | undefined;
    readonly rawValue: unknown;
    readonly failed: boolean;
  },
  formats: ReturnType<typeof useNativeDashboardFormats>,
  translate: Translate,
): string {
  const { stat, numeric, rawValue, failed } = input;
  if (numeric !== undefined) return formats.formatStatValue(numeric, stat.valueFormat);
  return resolveDashboardText(rawValue, translate, formats) ?? (failed ? "–" : "");
}

function StatTile({
  stat,
  groupLink,
  screenParams,
  translate,
  wide,
  ruledRow,
}: {
  readonly stat: DashboardStatPanel;
  readonly groupLink: DashboardStatGroupLink | undefined;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
  readonly wide: boolean;
  /** Set where the iPhone system look draws the stat as a list row; the value says whether a rule stands above it. */
  readonly ruledRow?: boolean;
}): ReactNode {
  const styles = useThemedStyles(tileStyles);
  const target = useStatTargetOf(groupLink)(stat);
  const theme = useNativeTheme();
  const nav = useNav();
  const formats = useNativeDashboardFormats();
  const { data, error, refetch, answeredAt } = useDashboardQuery<Readonly<Record<string, unknown>>>(
    stat.query,
    // A navigate tile counts exactly what its target list can reproduce from the URL.
    stat.navigate === undefined ? panelPayload(stat, screenParams) : (stat.params ?? {}),
    {
      trackAnswers: true,
      ...(stat.resultField !== undefined && { resultField: stat.resultField }),
    },
  );
  const record = data ?? {};
  const rawValue = record[stat.valueField];
  const numeric = typeof rawValue === "number" ? rawValue : undefined;
  const tone = statToneOf(stat, record);
  const label = statLabelOf(stat, record, numeric, wide, translate);
  // No selected data, no report: a tile without its figure must not let the status card say all clear.
  useStatReport(stat, data === null ? null : answeredAt, numeric, tone, translate);

  const valueText = statValueTextOf(
    { stat, numeric, rawValue, failed: error !== null },
    formats,
    translate,
  );
  const press = (): void => {
    if (error !== null) void refetch();
    else if (target !== undefined) openStatTarget(nav, target);
  };
  const sub = stat.subField === undefined ? undefined : record[stat.subField];
  const subText = resolveDashboardText(sub, translate, formats);
  const activeTone = activeToneOf(tone, numeric);
  const fill = toneFill(theme, activeTone ?? "muted");
  if (ruledRow !== undefined) {
    return (
      <StatRow
        stat={stat}
        tone={activeTone}
        valueText={valueText}
        label={label}
        subText={subText}
        ruled={ruledRow}
        linked={target !== undefined}
        onPress={target === undefined && error === null ? undefined : press}
      />
    );
  }
  const body = (
    <StatCard
      stat={stat}
      fill={fill}
      valueText={valueText}
      label={label}
      subText={subText}
      linked={target !== undefined}
    />
  );
  if (target === undefined && error === null) return body;
  return (
    <Pressable
      role="button"
      accessibilityLabel={statAccessibilityLabelOf(label, valueText)}
      onPress={press}
      android_ripple={PRESS_RIPPLE}
      style={styles.pressFill}
    >
      {body}
    </Pressable>
  );
}

// On a phone a tile alone in its row takes the whole row instead of half of it.
function tileWidthOf(index: number, count: number, perRow: number, wide: boolean): `${number}%` {
  const columns = Math.max(perRow, 1);
  const aloneInRow = !wide && index === count - 1 && index % columns === 0;
  return `${aloneInRow ? 100 : 100 / columns}%`;
}

// Registers the stat while its gate is still loading, so the status card cannot call "all clear" before a gated alarm tile answered; a gate that says "hidden" lets go.
function GatedStatTile({
  stat,
  groupLink,
  screenParams,
  translate,
  wide,
  ruledRow,
}: {
  readonly stat: DashboardStatPanel;
  readonly groupLink: DashboardStatGroupLink | undefined;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
  readonly wide: boolean;
  readonly ruledRow?: boolean;
}): ReactNode {
  const { register, forget } = useStatBoard();
  useEffect(() => {
    register(stat.id);
    return () => forget(stat.id);
  }, [stat.id, register, forget]);
  const onVerdict = useCallback(
    (verdict: VisibleWhenVerdict) => {
      if (verdict === "hidden") forget(stat.id);
    },
    [stat.id, forget],
  );
  return (
    <VisibleWhenGate panel={stat} screenParams={screenParams} onVerdict={onVerdict}>
      <StatTile
        stat={stat}
        groupLink={groupLink}
        screenParams={screenParams}
        translate={translate}
        wide={wide}
        {...(ruledRow !== undefined && { ruledRow })}
      />
    </VisibleWhenGate>
  );
}

export function StatTileGrid({
  stats,
  groupLink,
  columns,
  screenParams,
  translate,
  title,
}: {
  readonly stats: readonly DashboardStatPanel[];
  readonly groupLink?: DashboardStatGroupLink | undefined;
  /** The group's heading, drawn above the rows in the iPhone system look. */
  readonly title?: string | undefined;
  readonly columns: number | undefined;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const styles = useThemedStyles(tileStyles);
  const theme = useNativeTheme();
  const wide = useIsWideLayout();
  const navigateAllowed = useStatNavigateAllowed();
  const shown = stats.filter(
    (stat) =>
      stat.hideInNativeApp !== true &&
      navigateAllowed(stat) &&
      (wide || (stat.hideOnNarrow !== true && stat.hideOnNarrow !== "native")),
  );
  if (isSystemLook(theme) && !wide) {
    return (
      <View testID="dashboard-stat-grid">
        <Group title={title}>
          {shown.map((stat, index) => (
            <GatedStatTile
              key={stat.id}
              stat={stat}
              groupLink={groupLink}
              screenParams={screenParams}
              translate={translate}
              wide={wide}
              ruledRow={index > 0}
            />
          ))}
        </Group>
      </View>
    );
  }
  const perRow = wide ? (columns ?? Math.min(shown.length, MAX_WIDE_COLUMNS)) : PHONE_COLUMNS;
  return (
    <View style={styles.grid} testID="dashboard-stat-grid">
      {shown.map((stat, index) => (
        <View
          key={stat.id}
          style={[styles.cell, { width: tileWidthOf(index, shown.length, perRow, wide) }]}
        >
          <GatedStatTile
            stat={stat}
            groupLink={groupLink}
            screenParams={screenParams}
            translate={translate}
            wide={wide}
          />
        </View>
      ))}
    </View>
  );
}
