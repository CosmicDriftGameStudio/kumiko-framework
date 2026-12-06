import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useNav } from "../app/nav.tsx";
import { useTranslation } from "../index.ts";
import { useGapNames } from "./placeholders.tsx";
import { routeKey, useGapBoard } from "./shell-shared.ts";
import { shellStyles } from "./shell-styles.ts";
import { useThemedStyles } from "./theme.tsx";

export function GapFooter(): ReactNode {
  const styles = useThemedStyles(shellStyles);
  const t = useTranslation();
  const board = useGapBoard();
  const nav = useNav();
  const key = routeKey(nav.route);
  const names = useGapNames(board.collectorFor(key));
  if (names.length === 0) return null;
  return (
    <View style={styles.footer} testID="gaps-footer">
      <Text style={styles.footerText}>
        {t("kumiko.native.gaps.some", { count: names.length, names: names.join(", ") })}
      </Text>
    </View>
  );
}
