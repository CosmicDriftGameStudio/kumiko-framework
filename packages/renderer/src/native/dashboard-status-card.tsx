import type {
  DashboardStatGroupLink,
  DashboardStatPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ComponentType, createContext, type ReactNode, useContext } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { homeStatusOf } from "../app/dashboard-home-status.ts";
import { useNav } from "../app/nav.tsx";
import { useTranslation } from "../index.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { useStatBoard } from "./dashboard-stat-board.tsx";
import { openStatTarget, SYMBOL_ON_FILL, useStatTargetOf } from "./dashboard-stat-tiles.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";
import { toneCardFill } from "./tone-colors.ts";

export type HomeStatusProps = {
  readonly tone: "ok" | "warn" | "negative";
  readonly headline: string;
  /** When the figures were read, e.g. "As of 17:39". */
  readonly asOf: string;
  /** Opens what is behind the state; missing when there is nothing to open. */
  readonly onPress: (() => void) | undefined;
};

/** The app's own drawing of the start page's status, in place of the coloured card. */
export const HomeStatusContext = createContext<ComponentType<HomeStatusProps> | undefined>(
  undefined,
);

const statusStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      marginHorizontal: 16,
      marginBottom: 12,
      padding: 16,
      borderRadius: radiusScale(colors.radius).xl + 6,
    },
    text: { flex: 1, gap: 2 },
    headline: { fontSize: 19, fontWeight: "700", color: SYMBOL_ON_FILL, ...font },
    asOf: { fontSize: 13, color: SYMBOL_ON_FILL, ...font },
  });
});

/** The start page's one-glance summary: the worst tone of the stats and what is behind it. */
export function HomeStatusCard({
  stats,
  groupLink,
}: {
  readonly stats: readonly DashboardStatPanel[];
  readonly groupLink?: DashboardStatGroupLink | undefined;
}): ReactNode {
  const styles = useThemedStyles(statusStyles);
  const t = useTranslation();
  const nav = useNav();
  const formats = useNativeDashboardFormats();
  const { reports, mounted } = useStatBoard();
  const AppStatus = useContext(HomeStatusContext);
  const targetOf = useStatTargetOf(groupLink);
  const answered = stats.flatMap((stat) => {
    const report = reports.get(stat.id);
    return report === undefined ? [] : [{ stat, report }];
  });
  // Fail-closed: a tile on screen that has not answered (still loading, or failed) could be the alarm, so no card says "all clear" before it did.
  const waiting = stats.some((stat) => mounted.has(stat.id) && !reports.has(stat.id));
  if (answered.length === 0 || waiting) return null;
  const status = homeStatusOf(answered.map(({ report }) => report));
  const contributing = answered.find(
    ({ report }) =>
      status.tone !== "ok" &&
      report.value !== undefined &&
      report.value > 0 &&
      report.tone === status.tone,
  )?.stat;
  const lastAnswerMs = Math.max(...answered.map(({ report }) => report.answeredAtMs));
  const target = targetOf(contributing);
  const headline =
    status.tone === "ok" ? t("kumiko.native.home.allClear") : status.parts.join(" · ");
  const asOf = t("kumiko.native.home.statusAsOf", { time: formats.formatClock(lastAnswerMs) });
  const open = (): void => {
    if (target !== undefined) openStatTarget(nav, target);
  };
  if (AppStatus !== undefined) {
    return (
      <AppStatus
        tone={status.tone}
        headline={headline}
        asOf={asOf}
        onPress={target === undefined ? undefined : open}
      />
    );
  }
  const card = (
    <View
      testID="dashboard-home-status"
      style={[styles.card, { backgroundColor: toneCardFill(status.tone) }]}
    >
      <ControlSymbol
        name={status.tone === "ok" ? "check-circle" : "alert-triangle"}
        size={32}
        color={SYMBOL_ON_FILL}
      />
      <View style={styles.text}>
        <Text style={styles.headline}>{headline}</Text>
        <Text style={styles.asOf}>{asOf}</Text>
      </View>
    </View>
  );
  if (target === undefined) return card;
  return (
    <Pressable role="button" accessibilityLabel={`${headline}. ${asOf}`} onPress={open}>
      {card}
    </Pressable>
  );
}
