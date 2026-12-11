import type {
  DashboardFeedPanel,
  DashboardListPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { dashboardNavigationParts } from "../app/dashboard-navigation-target.ts";
import {
  labelParamsFrom,
  panelPayload,
  type ScreenParams,
} from "../app/dashboard-panel-payload.ts";
import { rowLinkResolverOf } from "../app/dashboard-row-link.ts";
import { resolveDashboardText } from "../app/dashboard-text.ts";
import { useNav } from "../app/nav.tsx";
import { withOccurrenceKeys } from "../app/occurrence-keys.ts";
import { useScreenLinkResolver } from "../app/reference-link.ts";
import { navigateWithReturnTo, useReturnHost } from "../app/return-to.tsx";
import { namedFilterNavigateAllows, navigateTargetAllows } from "../app/screen-access.ts";
import type { Translate } from "../headless/index.ts";
import { isRecord } from "../headless/is-record.ts";
import { useLocale } from "../i18n.tsx";
import { dispatcherErrorText, useAppFeatures, useTranslation, useUserRoles } from "../index.ts";
import { serverNowMs } from "../server-clock.ts";
import { panelCellText, panelColumnsOf, panelTimeText } from "./dashboard-cells.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { useDashboardQuery } from "./dashboard-queries.tsx";
import { rowDetailTargetOf } from "./dashboard-row-detail.ts";
import { SYMBOL_ON_FILL } from "./dashboard-stat-tiles.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import {
  androidSectionHeading,
  sectionHeadingStyle,
  sectionHeadingText,
} from "./section-heading.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneFill, toneNameOf } from "./tone-colors.ts";

const rowStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    heading: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.mutedForeground,
      paddingHorizontal: 32,
      paddingTop: 24,
      paddingBottom: 6,
      ...font,
    },
    headingAndroid: androidSectionHeading(colors),
    headingRow: { flexDirection: "row", alignItems: "flex-end" },
    headingAfterIcon: { paddingLeft: 6 },
    headingIcon: { paddingLeft: 32, paddingBottom: 6 },
    group: {
      marginHorizontal: 16,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      overflow: "hidden",
    },
    row: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    tile: {
      width: 28,
      height: 28,
      borderRadius: 7,
      alignItems: "center",
      justifyContent: "center",
    },
    tileDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: SYMBOL_ON_FILL },
    texts: { flex: 1, gap: 2 },
    title: { fontSize: 17, color: colors.foreground, ...font },
    line: { fontSize: 13, color: colors.mutedForeground, ...font },
    time: { fontSize: 13, color: colors.mutedForeground, ...font },
    action: { fontSize: 17, color: colors.primary, ...font },
    error: { fontSize: 13, color: colors.statusBad, ...font },
  });
});

export function GroupHeading({
  title,
  iconKey,
}: {
  readonly title: string;
  readonly iconKey?: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const headingStyle = sectionHeadingStyle(styles.heading, styles.headingAndroid);
  const headingText = sectionHeadingText(title);
  if (iconKey === undefined) return <Text style={headingStyle}>{headingText}</Text>;
  return (
    <View testID="group-heading-icon-row" style={styles.headingRow}>
      <View style={styles.headingIcon}>
        <ControlSymbol name={iconKey} size={14} color={theme.mutedForeground} />
      </View>
      <Text style={[headingStyle, styles.headingAfterIcon]}>{headingText}</Text>
    </View>
  );
}

export function DashboardGroup({
  title,
  iconKey,
  testId,
  children,
}: {
  readonly title: string | undefined;
  readonly iconKey?: string | undefined;
  readonly testId: string;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  return (
    <View testID={testId}>
      {title === undefined || title === "" ? null : (
        <GroupHeading title={title} iconKey={iconKey} />
      )}
      <View style={[styles.group, title === undefined && { marginTop: 20 }]}>{children}</View>
    </View>
  );
}

function GroupRow({
  ruled,
  onPress,
  testId,
  children,
}: {
  readonly ruled: boolean;
  readonly onPress: (() => void) | undefined;
  readonly testId: string;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  if (onPress === undefined) {
    return (
      <View testID={testId} style={[styles.row, ruled && styles.rule]}>
        {children}
      </View>
    );
  }
  return (
    <Pressable
      role="button"
      testID={testId}
      style={[styles.row, ruled && styles.rule]}
      onPress={onPress}
    >
      {children}
      {Platform.OS === "android" ? null : <ControlSymbol name="chevron-right" size={18} />}
    </Pressable>
  );
}

export function PanelError({
  panelId,
  label,
  error,
  onRetry,
}: {
  readonly panelId: string;
  readonly label: string;
  readonly error: Parameters<typeof dispatcherErrorText>[0];
  readonly onRetry: () => void;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const t = useTranslation();
  return (
    <DashboardGroup title={label} testId={`dashboard-panel-${panelId}`}>
      <GroupRow ruled={false} onPress={onRetry} testId={`dashboard-panel-${panelId}-error`}>
        <View style={styles.texts}>
          <Text style={styles.error}>{dispatcherErrorText(error, t)}</Text>
          <Text style={styles.line}>{t("kumiko.dashboard.panel.error.retry")}</Text>
        </View>
      </GroupRow>
    </DashboardGroup>
  );
}

type ListEnvelope = { readonly rows?: readonly Readonly<Record<string, unknown>>[] };

function useFooterTarget(link: DashboardListPanel["footerLink"]): (() => void) | undefined {
  const nav = useNav();
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  if (
    link === undefined ||
    !navigateTargetAllows({ screen: link.screen }, appFeatures, userRoles) ||
    !namedFilterNavigateAllows(link, appFeatures, userRoles)
  ) {
    return undefined;
  }
  const { target, options } = dashboardNavigationParts(link);
  return () => nav.navigate(target, options);
}

export function ListPanel({
  panel,
  screenParams,
  translate,
}: {
  readonly panel: DashboardListPanel;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const locale = useLocale().locale();
  const resolveScreenLink = useScreenLinkResolver();
  const nav = useNav();
  const features = useAppFeatures();
  const returnHost = useReturnHost();
  const openFooter = useFooterTarget(panel.footerLink);
  const { data, error, refetch } = useDashboardQuery<ListEnvelope>(
    panel.query,
    panelPayload(panel, screenParams),
    { ...(panel.resultField !== undefined && { resultField: panel.resultField }) },
  );
  const title =
    panel.labelParams !== undefined && isRecord(data)
      ? translate(panel.label, labelParamsFrom(panel.labelParams, data))
      : translate(panel.label);
  if (error !== null) {
    return (
      <PanelError panelId={panel.id} label={title} error={error} onRetry={() => void refetch()} />
    );
  }
  if (data === null) return null;
  const rows = data.rows ?? [];
  const [first, ...others] = panelColumnsOf(panel);
  if (rows.length === 0) {
    if (panel.emptyLabel === undefined) return null;
    return (
      <DashboardGroup title={title} iconKey={panel.iconKey} testId={`dashboard-panel-${panel.id}`}>
        <GroupRow ruled={false} onPress={undefined} testId={`dashboard-panel-${panel.id}-empty`}>
          <Text style={styles.line}>{translate(panel.emptyLabel)}</Text>
        </GroupRow>
      </DashboardGroup>
    );
  }
  const linkFor =
    panel.rowLink === undefined ? undefined : rowLinkResolverOf(panel.rowLink, resolveScreenLink);
  const nowMs = serverNowMs();
  return (
    <DashboardGroup title={title} iconKey={panel.iconKey} testId={`dashboard-panel-${panel.id}`}>
      {withOccurrenceKeys(rows, (row) => JSON.stringify(row)).map(({ entry: row, key }, index) => {
        const timeColumn = others.find(
          (column) => panelTimeText(column, row, locale, translate, nowMs) !== undefined,
        );
        const lines = others
          .filter((column) => column !== timeColumn)
          .map((column) => panelCellText(column, row, locale, translate))
          .filter((text) => text !== "");
        const toneWord = panel.rowToneField === undefined ? undefined : row[panel.rowToneField];
        const tone = typeof toneWord === "string" ? toneNameOf(toneWord) : undefined;
        const link = linkFor?.(row);
        const detail =
          link === undefined || panel.rowLink === undefined
            ? undefined
            : rowDetailTargetOf(panel.rowLink, row, features);
        const press =
          detail === undefined
            ? link?.onPress
            : () => navigateWithReturnTo(nav, detail, returnHost);
        return (
          <GroupRow
            key={key}
            ruled={index > 0}
            onPress={press}
            testId={`dashboard-panel-${panel.id}-row-${index}`}
          >
            {tone === undefined ? null : (
              <View style={[styles.tile, { backgroundColor: toneFill(theme, tone) }]}>
                <View style={styles.tileDot} />
              </View>
            )}
            <View style={styles.texts}>
              <Text style={styles.title} numberOfLines={1}>
                {first === undefined ? "" : panelCellText(first, row, locale, translate)}
              </Text>
              {withOccurrenceKeys(lines, (line) => line).map(({ entry: line, key: lineKey }) => (
                <Text key={lineKey} style={styles.line} numberOfLines={2}>
                  {line}
                </Text>
              ))}
            </View>
            {timeColumn === undefined ? null : (
              <Text style={styles.time}>
                {panelTimeText(timeColumn, row, locale, translate, nowMs)}
              </Text>
            )}
          </GroupRow>
        );
      })}
      {openFooter === undefined ? null : (
        <GroupRow ruled onPress={openFooter} testId={`dashboard-panel-${panel.id}-footer`}>
          <Text style={[styles.action, { flex: 1 }]}>
            {translate(panel.footerLink?.label ?? "kumiko.native.home.showAll")}
          </Text>
        </GroupRow>
      )}
    </DashboardGroup>
  );
}

type FeedEnvelope = {
  readonly rows?: readonly { readonly primary: unknown; readonly trailing?: unknown }[];
};

export function FeedPanel({
  panel,
  screenParams,
  translate,
}: {
  readonly panel: DashboardFeedPanel;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const formats = useNativeDashboardFormats();
  const { data, error, refetch } = useDashboardQuery<FeedEnvelope>(
    panel.query,
    panelPayload(panel, screenParams),
    { ...(panel.resultField !== undefined && { resultField: panel.resultField }) },
  );
  const title = translate(panel.label);
  if (error !== null) {
    return (
      <PanelError panelId={panel.id} label={title} error={error} onRetry={() => void refetch()} />
    );
  }
  const rows = data?.rows ?? [];
  if (rows.length === 0) return null;
  return (
    <DashboardGroup title={title} testId={`dashboard-panel-${panel.id}`}>
      {withOccurrenceKeys(rows, (row) => JSON.stringify(row)).map(({ entry: row, key }, index) => (
        <GroupRow
          key={key}
          ruled={index > 0}
          onPress={undefined}
          testId={`dashboard-panel-${panel.id}-row-${index}`}
        >
          <Text style={[styles.title, { flex: 1 }]}>
            {resolveDashboardText(row.primary, translate, formats) ?? "–"}
          </Text>
          <Text style={styles.time}>
            {resolveDashboardText(row.trailing, translate, formats) ?? ""}
          </Text>
        </GroupRow>
      ))}
    </DashboardGroup>
  );
}
