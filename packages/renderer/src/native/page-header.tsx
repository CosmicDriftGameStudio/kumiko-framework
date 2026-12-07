import { type ReactNode, useContext } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { PageHeaderProps } from "../primitives.tsx";
import { PageHelpInBar, pageHelpPropsOf } from "./page-help-in-bar.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { isSameName } from "./redundant-titles.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const headerStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    block: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12, gap: 8 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    title: {
      flexShrink: 1,
      fontSize: 28,
      fontWeight: "700",
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    recordTitle: {
      fontSize: 15,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  }),
);

function useShownTitle(title: PageHeaderProps["title"]): PageHeaderProps["title"] {
  const screenTitle = useContext(ScreenTitleContext);
  const isRedundant =
    title !== undefined && screenTitle !== undefined && isSameName(title, screenTitle);
  return isRedundant ? undefined : title;
}

function useBarHelp(help: PageHeaderProps["help"]): {
  readonly barHelpNode: ReactNode;
  readonly inlineHelp: ReactNode;
} {
  const setBarButtons = useContext(ScreenHeaderContext)?.setExtraButtons;
  const barHelp = pageHelpPropsOf(help, setBarButtons);
  const barHelpNode =
    barHelp === undefined || setBarButtons === undefined ? null : (
      <PageHelpInBar {...barHelp} setBarButtons={setBarButtons} />
    );
  return { barHelpNode, inlineHelp: barHelp === undefined ? help : undefined };
}

/** The content header block under the navigation bar; a title the bar already shows is left out. */
export function NativePageHeader({
  title,
  recordTitle,
  status,
  help,
  actions,
}: PageHeaderProps): ReactNode {
  const styles = useThemedStyles(headerStyles);
  const shownTitle = useShownTitle(title);
  const { barHelpNode, inlineHelp } = useBarHelp(help);
  const hasTitleRow = shownTitle !== undefined || status !== undefined || inlineHelp !== undefined;
  const hasActions = actions !== undefined && actions !== null;
  if (!hasTitleRow && recordTitle === undefined && !hasActions) return barHelpNode;
  return (
    <>
      <View style={styles.block}>
        {hasTitleRow ? (
          <View style={styles.titleRow}>
            {shownTitle === undefined ? null : (
              <Text role="heading" style={styles.title}>
                {shownTitle}
              </Text>
            )}
            {status}
            {inlineHelp}
          </View>
        ) : null}
        {recordTitle === undefined ? null : <Text style={styles.recordTitle}>{recordTitle}</Text>}
        {hasActions ? <View style={styles.actions}>{actions}</View> : null}
      </View>
      {barHelpNode}
    </>
  );
}
