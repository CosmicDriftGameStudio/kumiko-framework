import type {
  DashboardFeedPanel,
  DashboardListPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, type TextStyle, View } from "react-native";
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
import { namedFilterNavigateAllows, navigateTargetAllows } from "../app/screen-access.ts";
import { screenLinkFor } from "../components/use-render-list-columns.ts";
import type { Translate } from "../headless/index.ts";
import { isRecord } from "../headless/is-record.ts";
import { useLocale } from "../i18n.tsx";
import { dispatcherErrorText, useAppFeatures, useTranslation, useUserRoles } from "../index.ts";
import { serverNowMs } from "../server-clock.ts";
import {
  panelCellText,
  panelColumnsOf,
  panelDetailText,
  panelRowLayoutOf,
  panelTimeText,
  panelTitleText,
} from "./dashboard-cells.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { useDashboardQuery } from "./dashboard-queries.tsx";
import { SYMBOL_ON_FILL } from "./dashboard-stat-tiles.tsx";
import { RowRule, useIsWideLayout } from "./layout-helpers.tsx";
import { cardEdgeStyle, fontFamilyStyle, radiusScale } from "./palette.ts";
import { NativeSwipe, type NativeSwipeAction } from "./row-swipe.tsx";
import {
  androidSectionHeading,
  brandSectionHeading,
  iosSectionHeading,
  sectionHeadingStyle,
} from "./section-heading.ts";
import { NativeStatusBadge } from "./status-badge.tsx";
import { useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { type NativeToneName, toneColors, toneNameOf } from "./tone-colors.ts";
import { toneFill } from "./tone-fill.ts";

const rowStyles = createThemedStyles((colors) => {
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
    headingBrand: brandSectionHeading(colors, { paddingHorizontal: 20, paddingBottom: 10 }),
    headingRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    headingTextInRow: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 },
    group: {
      marginHorizontal: 16,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      ...cardEdgeStyle(colors),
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
    badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    actions: { flexDirection: "row", flexWrap: "wrap", columnGap: 16 },
    rowBelow: { paddingHorizontal: 16, paddingBottom: 10 },
    rowAction: { minHeight: 44, justifyContent: "center" },
    todoActions: { paddingLeft: 16 + 10 + 12, paddingRight: 16 },
    error: { fontSize: 13, color: colors.statusBad, ...font },
    todo: {
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: colors.card,
    },
    todoMark: { width: 10, height: 10, borderRadius: 5, marginTop: 7 },
    todoTop: { flexDirection: "row", alignItems: "center", gap: 6 },
    todoTitle: { flex: 1, fontSize: 17, fontWeight: "600", color: colors.foreground, ...font },
    todoSentence: { fontSize: 15, color: colors.mutedForeground, ...font },
    todoBadge: { fontSize: 13, fontWeight: "600", ...font },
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
  const headingStyle = [
    sectionHeadingStyle(styles.heading, styles.headingAndroid),
    styles.headingBrand,
  ];
  if (iconKey === undefined) return <Text style={headingStyle}>{title}</Text>;
  // The row takes the heading's insets so the symbol centers on the text instead of on the padded text box.
  const flatHeading: TextStyle = StyleSheet.flatten(headingStyle) ?? {};
  const { paddingHorizontal, paddingTop, paddingBottom, fontSize } = flatHeading;
  return (
    <View
      testID="group-heading-icon-row"
      style={[styles.headingRow, { paddingHorizontal, paddingTop, paddingBottom }]}
    >
      <ControlSymbol
        name={iconKey}
        size={typeof fontSize === "number" ? fontSize : 14}
        color={theme.mutedForeground}
      />
      <Text style={[headingStyle, styles.headingTextInRow]}>{title}</Text>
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
  below,
  children,
}: {
  readonly ruled: boolean;
  readonly onPress: (() => void) | undefined;
  readonly testId: string;
  /** Controls that must stay outside a tappable row: iOS merges a Pressable's children into one VoiceOver element. */
  readonly below?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  if (onPress === undefined) {
    return (
      <View testID={testId} style={styles.row}>
        {ruled ? <RowRule /> : null}
        {children}
      </View>
    );
  }
  const pressable = (
    <Pressable role="button" testID={testId} style={styles.row} onPress={onPress}>
      {ruled ? <RowRule /> : null}
      {children}
      {Platform.OS === "android" ? null : <DisclosureChevron />}
    </Pressable>
  );
  if (below === undefined) return pressable;
  return (
    <View>
      {pressable}
      <View style={styles.rowBelow}>{below}</View>
    </View>
  );
}

type TodoAction = {
  readonly column: { readonly field: string; readonly variant?: "primary" | undefined };
  readonly text: string;
  readonly onPress: () => void;
};

/** The "to do" cell of the iPhone system look: tone dot, title of up to two lines, two-line sentence; a tap opens the row's link, swipe and long press hold the actions. Without both system controls the actions stand as small buttons in the cell. */
function TodoCell({
  testId,
  ruled,
  tone,
  title,
  sentence,
  badges,
  time,
  actions,
  onOpen,
}: {
  readonly testId: string;
  readonly ruled: boolean;
  readonly tone: NativeToneName | undefined;
  readonly title: string;
  readonly sentence: string;
  readonly badges: readonly { readonly text: string; readonly tone: NativeToneName | undefined }[];
  readonly time: string | undefined;
  readonly actions: readonly TodoAction[];
  readonly onOpen: (() => void) | undefined;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const { Menu, SwipeRow } = useSystemControls();
  const resolving = actions.filter((action) => action.column.variant === "primary");
  const others = actions.filter((action) => action.column.variant !== "primary");
  const press = onOpen;
  // A binding without swipe rows or menus would leave actions out of reach, so they are drawn in the cell then.
  const actionsInCell = Menu === undefined || SwipeRow === undefined;
  const swipeActions: readonly NativeSwipeAction[] = [...resolving, ...others].map((action) => ({
    id: action.column.field,
    label: action.text,
    onPress: action.onPress,
    ...(action.column.variant === "primary"
      ? { tone: "ok" as const, symbol: "check-circle-fill" }
      : { tone: "neutral" as const }),
  }));
  const spoken = [title, time ?? "", sentence, ...badges.map((badge) => badge.text)].filter(
    (part) => part !== "",
  );
  const body = (
    <Pressable
      {...(press !== undefined && { role: "button" as const, onPress: press })}
      testID={testId}
      accessibilityLabel={spoken.join(", ")}
      style={styles.todo}
    >
      {ruled ? <RowRule inset={16 + 10 + 12} /> : null}
      <View
        aria-hidden
        style={[
          styles.todoMark,
          {
            backgroundColor:
              tone === undefined ? theme.statusNeutral : toneColors(theme, tone).text,
          },
        ]}
      />
      <View style={styles.texts}>
        <View style={styles.todoTop}>
          <Text style={styles.todoTitle} numberOfLines={2}>
            {title}
          </Text>
          {time === undefined ? null : <Text style={styles.time}>{time}</Text>}
          {press === undefined ? null : <DisclosureChevron />}
        </View>
        {badges.length === 0 ? null : (
          <Text style={styles.line} numberOfLines={1}>
            {withOccurrenceKeys(badges, (badge) => badge.text).map(({ entry, key }, index) => (
              <Text
                key={key}
                style={[styles.todoBadge, { color: toneColors(theme, entry.tone ?? "muted").text }]}
              >
                {index > 0 ? " · " : ""}
                {entry.text}
              </Text>
            ))}
          </Text>
        )}
        {sentence === "" ? null : (
          <Text style={styles.todoSentence} numberOfLines={2}>
            {sentence}
          </Text>
        )}
      </View>
    </Pressable>
  );
  const pressable =
    Menu === undefined || actions.length === 0 ? (
      body
    ) : (
      <Menu
        onLongPress
        actions={actions.map((action) => ({ id: action.column.field, title: action.text }))}
        onPick={(id) => actions.find((action) => action.column.field === id)?.onPress()}
      >
        {body}
      </Menu>
    );
  const menu =
    actionsInCell && actions.length > 0 ? (
      <View>
        {pressable}
        <View style={[styles.actions, styles.todoActions]}>
          {actions.map((action) => (
            <Pressable
              key={action.column.field}
              role="button"
              accessibilityLabel={action.text}
              testID={`${testId}-action-${action.column.field}`}
              style={styles.rowAction}
              onPress={action.onPress}
            >
              <Text style={styles.action}>{action.text}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    ) : (
      pressable
    );
  return (
    <NativeSwipe actions={swipeActions} rest={theme.card}>
      {menu}
    </NativeSwipe>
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

type PanelColumnOf = ReturnType<typeof panelColumnsOf>[number];
type PanelRowValues = Readonly<Record<string, unknown>>;

function rowBadgesOf(
  columns: readonly PanelColumnOf[],
  row: PanelRowValues,
  locale: string,
  translate: Translate,
) {
  return columns.flatMap((column) => {
    const text = panelCellText(column, row, locale, translate);
    const word = column.badgeToneField === undefined ? undefined : row[column.badgeToneField];
    return text === ""
      ? []
      : [{ column, text, tone: typeof word === "string" ? toneNameOf(word) : undefined }];
  });
}

function rowActionsOf(
  columns: readonly PanelColumnOf[],
  row: PanelRowValues,
  locale: string,
  translate: Translate,
  linkOf: (column: PanelColumnOf) => { readonly onPress: () => void } | undefined,
) {
  const candidates = columns.map((column) => ({
    column,
    text: panelCellText(column, row, locale, translate),
    link: linkOf(column),
  }));
  const actions = candidates.flatMap(({ column, text, link }) =>
    text === "" || link === undefined ? [] : [{ column, text, onPress: link.onPress }],
  );
  // A data column whose link does not resolve keeps its text, like the web cell; only a bare button has nothing to show.
  const unlinkedTexts = candidates
    .filter(({ column, link }) => link === undefined && column.display !== "button")
    .map(({ text }) => text);
  return { actions, unlinkedTexts };
}

function RowActionButtons({
  panelId,
  index,
  actions,
}: {
  readonly panelId: string;
  readonly index: number;
  readonly actions: ReturnType<typeof rowActionsOf>["actions"];
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  return (
    <View style={styles.actions}>
      {actions.map((action) => (
        <Pressable
          key={action.column.field}
          role="button"
          accessibilityLabel={action.text}
          testID={`dashboard-panel-${panelId}-row-${index}-action-${action.column.field}`}
          style={styles.rowAction}
          onPress={action.onPress}
        >
          <Text style={styles.action}>{action.text}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function RowBadges({
  panelId,
  index,
  badges,
}: {
  readonly panelId: string;
  readonly index: number;
  readonly badges: ReturnType<typeof rowBadgesOf>;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  if (badges.length === 0) return null;
  return (
    <View style={styles.badges}>
      {badges.map((badge) => (
        <NativeStatusBadge
          key={badge.column.field}
          value={badge.text}
          tone={badge.tone}
          testId={`dashboard-panel-${panelId}-row-${index}-badge-${badge.column.field}`}
        />
      ))}
    </View>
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
  const openFooter = useFooterTarget(panel.footerLink);
  const wide = useIsWideLayout();
  const systemLook = isSystemLook(theme);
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
  const rows = (data.rows ?? []).slice(0, wide ? undefined : panel.narrow?.limit);
  const columns = panelColumnsOf(panel);
  const layout = panelRowLayoutOf(columns);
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
        const timeColumn = layout.lines.find(
          (column) => panelTimeText(column, row, locale, translate, nowMs) !== undefined,
        );
        const detail = panelDetailText(columns, row, wide);
        const badges = rowBadgesOf(layout.badges, row, locale, translate);
        const linkOf = (column: (typeof columns)[number]) =>
          column.linkScreenField === undefined
            ? undefined
            : screenLinkFor(
                resolveScreenLink,
                column.linkScreenField,
                column.linkParamsField,
              )(undefined, row);
        const { actions, unlinkedTexts } = rowActionsOf(
          layout.actions,
          row,
          locale,
          translate,
          linkOf,
        );
        const lines = [
          ...layout.lines
            .filter((column) => column !== timeColumn)
            .map((column) => panelCellText(column, row, locale, translate)),
          ...unlinkedTexts,
          ...(detail === undefined ? [] : [detail]),
        ].filter((text) => text !== "");
        const toneWord = panel.rowToneField === undefined ? undefined : row[panel.rowToneField];
        const tone = typeof toneWord === "string" ? toneNameOf(toneWord) : undefined;
        const titleLink = layout.title === undefined ? undefined : linkOf(layout.title);
        const press = linkFor?.(row)?.onPress ?? titleLink?.onPress;
        const actionsNode =
          actions.length === 0 ? null : (
            <RowActionButtons panelId={panel.id} index={index} actions={actions} />
          );
        if (systemLook) {
          return (
            <TodoCell
              key={key}
              testId={`dashboard-panel-${panel.id}-row-${index}`}
              ruled={index > 0}
              tone={tone}
              title={panelTitleText(panel, layout.title, row, locale, translate, wide)}
              sentence={lines.join(" · ")}
              badges={badges}
              time={
                timeColumn === undefined
                  ? undefined
                  : panelTimeText(timeColumn, row, locale, translate, nowMs)
              }
              actions={actions}
              onOpen={press}
            />
          );
        }
        return (
          <GroupRow
            key={key}
            ruled={index > 0}
            onPress={press}
            testId={`dashboard-panel-${panel.id}-row-${index}`}
            below={press === undefined ? undefined : (actionsNode ?? undefined)}
          >
            {tone === undefined ? null : (
              <View style={[styles.tile, { backgroundColor: toneFill(theme, tone) }]}>
                <View style={styles.tileDot} />
              </View>
            )}
            <View style={styles.texts}>
              <Text style={styles.title} numberOfLines={2}>
                {panelTitleText(panel, layout.title, row, locale, translate, wide)}
              </Text>
              <RowBadges panelId={panel.id} index={index} badges={badges} />
              {withOccurrenceKeys(lines, (line) => line).map(({ entry: line, key: lineKey }) => (
                <Text key={lineKey} style={styles.line} numberOfLines={2}>
                  {line}
                </Text>
              ))}
              {press === undefined ? actionsNode : null}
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
