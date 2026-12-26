import type {
  DashboardPanelDefinition,
  DashboardStatPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactElement, type ReactNode, useContext, useState } from "react";
import {
  type RefreshControlProps,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import type { DashboardBodyProps } from "../app/dashboard-body.tsx";
import { dashboardDescription } from "../app/dashboard-description.ts";
import { panelsInNarrowOrder } from "../app/dashboard-narrow-order.ts";
import type { ScreenParams } from "../app/dashboard-panel-payload.ts";
import { resolveRefreshIntervalMs } from "../app/dashboard-refresh.ts";
import { DashboardRowsProvider, useRowLeadIds } from "../app/dashboard-row-disclosure.tsx";
import { useMountableSlot } from "../app/extension-sections.tsx";
import type { Translate } from "../headless/index.ts";
import { lastSegment, useTranslation } from "../index.ts";
import { type DashboardBlock, dashboardBlocksOf } from "./dashboard-blocks.ts";
import { ChartPanel } from "./dashboard-chart-panel.tsx";
import { OfflineNoticeProvider } from "./dashboard-offline-notice.tsx";
import { FeedPanel, GroupHeading, ListPanel } from "./dashboard-panel-rows.tsx";
import {
  DashboardRefreshProvider,
  useNativeScreenParams,
  VisibleWhenGate,
} from "./dashboard-queries.tsx";
import { foldWaysIntoRows, ScreenPanelRow } from "./dashboard-screen-panel.tsx";
import { StatBoardProvider } from "./dashboard-stat-board.tsx";
import { StatTileGrid } from "./dashboard-stat-tiles.tsx";
import { HomeStatusCard, HomeStatusContext } from "./dashboard-status-card.tsx";
import { TextPanel } from "./dashboard-text-panel.tsx";
import { Group } from "./home-parts.tsx";
import { HomeDashboardContext } from "./home-screen-context.ts";
import { useIsWideLayout } from "./layout-helpers.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { ScreenHeaderContext, useLargeTitle } from "./screen-header.ts";
import { ScreenRefreshContext, useScreenRefresh } from "./screen-refresh.tsx";
import { shellStyles } from "./shell-styles.ts";
import { isSystemLook } from "./system-look.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

export type NativeDashboardBodyProps = DashboardBodyProps & {
  /** The start page: sums the stat tiles up in a status card on top. */
  readonly asHome?: boolean;
  /** Drawn inside a parent scroll view (the start page) instead of scrolling itself. */
  readonly embedded?: boolean;
};

const bodyStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    footnote: {
      paddingHorizontal: 32,
      paddingBottom: 8,
      fontSize: 13,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    hintMargin: { paddingHorizontal: 32, paddingVertical: 8 },
    bottom: { height: 32 },
    // Pulls the first row's separator out of the card, so hidden rows need no bookkeeping.
    screenRows: { marginTop: -StyleSheet.hairlineWidth },
  }),
);

type ScreenWays = ReturnType<typeof foldWaysIntoRows>["ways"];

function isScreenBlock(block: DashboardBlock | undefined): boolean {
  return block?.kind === "panel" && block.panel.kind === "screen";
}

function isFoldingScreenBlock(block: DashboardBlock | undefined): boolean {
  return (
    block?.kind === "panel" && block.panel.kind === "screen" && block.panel.collapsed !== undefined
  );
}

// Neighbouring folding rows are one list and share a card.
function cardsOf(blocks: readonly DashboardBlock[]): readonly (readonly DashboardBlock[])[] {
  const cards: DashboardBlock[][] = [];
  for (const block of blocks) {
    const card = cards.at(-1);
    if (card !== undefined && isFoldingScreenBlock(card[0]) && isFoldingScreenBlock(block))
      card.push(block);
    else cards.push([block]);
  }
  return cards;
}

// Panels without a native drawing say so in the dev footer instead of vanishing.
const UNDRAWN_PANEL_GAP: Readonly<Partial<Record<DashboardPanelDefinition["kind"], string>>> = {
  "progress-list": "dashboard-progress-list",
  custom: "dashboard-custom",
};

// An app-owned panel: its registered component, a `native: { hint }` note, else nothing but a gap entry.
function CustomPanelView({
  panel,
  screenId,
}: {
  readonly panel: Extract<DashboardPanelDefinition, { kind: "custom" }>;
  readonly screenId: string;
}): ReactNode {
  const styles = useThemedStyles(bodyStyles);
  const { Component, hint } = useMountableSlot(panel.component);
  if (Component === undefined) return <ReportGap name={UNDRAWN_PANEL_GAP.custom ?? "custom"} />;
  const slot = (
    <Component
      entityName={screenId}
      entityId={null}
      screenId={screenId}
      {...(hint !== undefined && { hint })}
    />
  );
  // A hint is a bare footnote; it takes the page margin the section rows have.
  return hint === undefined ? slot : <View style={styles.hintMargin}>{slot}</View>;
}

function PanelView({
  panel,
  screenId,
  screenParams,
  translate,
  narrow,
  ways,
}: {
  readonly ways: ScreenWays;
  readonly panel: DashboardPanelDefinition;
  readonly screenId: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
  readonly narrow: boolean;
}): ReactNode {
  switch (panel.kind) {
    case "list":
      return <ListPanel panel={panel} screenParams={screenParams} translate={translate} />;
    case "feed":
      return <FeedPanel panel={panel} screenParams={screenParams} translate={translate} />;
    case "text":
      return (
        <TextPanel
          panel={panel}
          label={panel.label === undefined ? undefined : translate(panel.label)}
          narrow={narrow}
          screenParams={screenParams}
          translate={translate}
        />
      );
    case "stat":
    case "stat-group":
      return null;
    case "custom":
      return <CustomPanelView panel={panel} screenId={screenId} />;
    case "screen":
      return <ScreenPanelRow panel={panel} translate={translate} ways={ways.get(panel.id)} ruled />;
    case "chart":
      return <ChartPanel panel={panel} screenParams={screenParams} translate={translate} />;
    case "progress-list":
      return <ReportGap name={UNDRAWN_PANEL_GAP[panel.kind] ?? panel.kind} />;
  }
}

// Whether a row shows is decided inside it (visibility query, access), so the card measures.
function ScreenRowsCard({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(bodyStyles);
  const [filled, setFilled] = useState(true);
  return (
    <Group title={undefined} empty={!filled}>
      <View
        testID="dashboard-screen-rows"
        style={styles.screenRows}
        onLayout={(event) => setFilled(event.nativeEvent.layout.height > 0)}
      >
        {children}
      </View>
    </Group>
  );
}

function BlockView({
  block,
  screenId,
  withStatus,
  statusStats,
  screenParams,
  translate,
  narrow,
  ways,
}: {
  readonly ways: ScreenWays;
  readonly block: DashboardBlock;
  readonly screenId: string;
  readonly withStatus: boolean;
  readonly statusStats: readonly DashboardStatPanel[];
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
  readonly narrow: boolean;
}): ReactNode {
  const statusLeads = useContext(HomeStatusContext) !== undefined;
  const systemLook = isSystemLook(useNativeTheme());
  const wide = useIsWideLayout();
  const rowLeads = useRowLeadIds();
  // The iPhone system look draws the heading as the group's own title.
  const groupInRows = systemLook && !wide;
  if (block.kind === "panel") {
    const { panel } = block;
    return (
      <VisibleWhenGate
        panel={panel}
        screenParams={screenParams}
        placeholder={
          panel.kind === "screen" && rowLeads?.has(panel.id) === true
            ? (verdict, retry) => (
                <ScreenPanelRow
                  panel={panel}
                  translate={translate}
                  gate={{ verdict, retry }}
                  ways={ways.get(panel.id)}
                  ruled
                />
              )
            : undefined
        }
      >
        <PanelView
          panel={block.panel}
          screenId={screenId}
          screenParams={screenParams}
          translate={translate}
          narrow={narrow}
          ways={ways}
        />
      </VisibleWhenGate>
    );
  }
  const grid = (
    <View testID={`dashboard-panel-${block.id}`}>
      {withStatus && (statusLeads || groupInRows) ? (
        <HomeStatusCard stats={statusStats} groupLink={block.link} />
      ) : null}
      {block.label === undefined || groupInRows ? null : (
        <GroupHeading title={translate(block.label)} iconKey={block.iconKey} />
      )}
      {withStatus && !statusLeads && !groupInRows ? (
        <HomeStatusCard stats={statusStats} groupLink={block.link} />
      ) : null}
      <StatTileGrid
        stats={block.stats}
        groupLink={block.link}
        columns={block.columns}
        title={block.label === undefined ? undefined : translate(block.label)}
        screenParams={screenParams}
        translate={translate}
      />
    </View>
  );
  return block.gate === undefined ? (
    grid
  ) : (
    <VisibleWhenGate panel={block.gate} screenParams={screenParams}>
      {grid}
    </VisibleWhenGate>
  );
}

function Scroller({
  embedded,
  testID,
  style,
  pullToRefresh,
  children,
}: {
  readonly embedded: boolean;
  readonly testID: string;
  readonly style: StyleProp<ViewStyle>;
  readonly pullToRefresh: ReactElement<RefreshControlProps>;
  readonly children: ReactNode;
}): ReactNode {
  return embedded ? (
    <View testID={testID}>{children}</View>
  ) : (
    <ScrollView
      testID={testID}
      style={style}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={pullToRefresh}
    >
      {children}
    </ScrollView>
  );
}

export function NativeDashboardBody({
  screen,
  translate,
  asHome,
  embedded = false,
}: NativeDashboardBodyProps): ReactNode {
  const t = useTranslation();
  const homeDashboardId = useContext(HomeDashboardContext);
  const isHome =
    asHome ?? (homeDashboardId !== undefined && homeDashboardId === lastSegment(screen.id));
  const tr = translate ?? t;
  const styles = useThemedStyles(bodyStyles);
  const shell = useThemedStyles(shellStyles);
  const header = useContext(ScreenHeaderContext);
  useLargeTitle(header);
  const { screenParams, recordMissing } = useNativeScreenParams(screen);
  // On the start page the home list owns the pull and the return from the background.
  const hostRefresh = useContext(ScreenRefreshContext);
  const ownRefresh = useScreenRefresh(hostRefresh === undefined);
  const wide = useIsWideLayout();
  const panels = panelsInNarrowOrder(screen.panels, !wide).filter(
    (panel) =>
      panel.hideInNativeApp !== true &&
      (wide || (panel.hideOnNarrow !== true && panel.hideOnNarrow !== "native")),
  );
  const folded = foldWaysIntoRows(panels);
  const blocks = dashboardBlocksOf(folded.panels);
  const statusBlocks = blocks.filter((block) => block.kind === "stats");
  const firstStatsBlock = statusBlocks[0];
  // Only the leading group speaks for the app's state; later groups (e.g. operations figures)
  // must not turn the start page red while the product itself is fine.
  const statusStats = firstStatsBlock?.stats ?? [];
  const description = dashboardDescription(screen, tr);
  const gaps = [
    screen.filter === undefined ? undefined : "dashboard-filter",
    screen.headerActions === undefined ? undefined : "dashboard-header-actions",
    screen.record?.query === undefined ? undefined : "dashboard-record",
  ].filter((name) => name !== undefined);
  return (
    <ScreenRefreshContext value={hostRefresh ?? ownRefresh.registry}>
      <DashboardRefreshProvider intervalMs={resolveRefreshIntervalMs(screen.refresh, null)}>
        <StatBoardProvider>
          <Scroller
            embedded={embedded}
            testID={`dashboard-${screen.id}`}
            style={shell.fill}
            pullToRefresh={ownRefresh.pullToRefresh}
          >
            <OfflineNoticeProvider>
              {description === undefined ? null : (
                <Text style={styles.footnote}>{description}</Text>
              )}
              {gaps.map((name) => (
                <ReportGap key={name} name={name} />
              ))}
              <DashboardRowsProvider panels={screen.panels}>
                {recordMissing
                  ? null
                  : cardsOf(blocks).map((card) => {
                      const views = card.map((block) => (
                        <BlockView
                          key={block.kind === "stats" ? block.id : block.panel.id}
                          block={block}
                          screenId={screen.id}
                          withStatus={isHome && block === firstStatsBlock}
                          statusStats={statusStats}
                          screenParams={screenParams}
                          translate={tr}
                          narrow={!wide}
                          ways={folded.ways}
                        />
                      ));
                      const first = card[0];
                      return first?.kind === "panel" && isScreenBlock(first) ? (
                        <ScreenRowsCard key={first.panel.id}>{views}</ScreenRowsCard>
                      ) : (
                        views
                      );
                    })}
              </DashboardRowsProvider>
              <View style={styles.bottom} />
            </OfflineNoticeProvider>
          </Scroller>
        </StatBoardProvider>
      </DashboardRefreshProvider>
    </ScreenRefreshContext>
  );
}
