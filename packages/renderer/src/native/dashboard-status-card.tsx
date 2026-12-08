import type { DashboardStatPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { homeStatusOf } from "../app/dashboard-home-status.ts";
import { dashboardNavigationParts } from "../app/dashboard-navigation-target.ts";
import { useNav } from "../app/nav.tsx";
import { useTranslation } from "../index.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { useStatBoard } from "./dashboard-stat-board.tsx";
import { SYMBOL_ON_FILL } from "./dashboard-stat-tiles.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneFill } from "./tone-colors.ts";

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
    asOf: { fontSize: 13, color: SYMBOL_ON_FILL, opacity: 0.85, ...font },
  });
});

/** The start page's one-glance summary: the worst tone of the stats and what is behind it. */
export function HomeStatusCard({
  stats,
}: {
  readonly stats: readonly DashboardStatPanel[];
}): ReactNode {
  const styles = useThemedStyles(statusStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const nav = useNav();
  const formats = useNativeDashboardFormats();
  const { reports, mounted } = useStatBoard();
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
  const target = contributing?.navigate;
  const card = (
    <View
      testID="dashboard-home-status"
      style={[styles.card, { backgroundColor: toneFill(theme, status.tone) }]}
    >
      <ControlSymbol
        name={status.tone === "ok" ? "check-circle" : "alert-triangle"}
        size={32}
        color={SYMBOL_ON_FILL}
      />
      <View style={styles.text}>
        <Text style={styles.headline}>
          {status.tone === "ok" ? t("kumiko.native.home.allClear") : status.parts.join(" · ")}
        </Text>
        <Text style={styles.asOf}>
          {t("kumiko.native.home.statusAsOf", { time: formats.formatClock(lastAnswerMs) })}
        </Text>
      </View>
    </View>
  );
  if (target === undefined) return card;
  const { target: screenTarget, options } = dashboardNavigationParts(target);
  return (
    <Pressable role="button" onPress={() => nav.navigate(screenTarget, options)}>
      {card}
    </Pressable>
  );
}
