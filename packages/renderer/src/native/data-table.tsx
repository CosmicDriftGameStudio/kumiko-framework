import { type ReactNode, useContext, useEffect } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from "react-native";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps } from "../primitives.tsx";
import { ListCreateButton, PinnedSearch, splitCreateAction } from "./list-header.tsx";
import { needsPager, PagerFooter } from "./list-pager.tsx";
import { ListRow } from "./list-row.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ScreenHeaderContext, type ScreenHeaderControl } from "./screen-header.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const tableStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    list: { flex: 1, backgroundColor: colors.background },
    toolbar: { padding: 12, gap: 8 },
    toolbarHead: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    toolbarEnd: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 8,
    },
    toolbarTitle: { fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
    empty: { alignItems: "center", padding: 32 },
    note: { fontSize: 13, color: colors.mutedForeground, textAlign: "center", ...font },
  });
});

function ListToolbar({
  title,
  start,
  end,
}: {
  readonly title: ReactNode;
  readonly start: ReactNode;
  readonly end: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(tableStyles);
  return (
    <View style={styles.toolbar}>
      <View style={styles.toolbarHead}>
        {typeof title === "string" ? <Text style={styles.toolbarTitle}>{title}</Text> : title}
        <View style={styles.toolbarEnd}>{end}</View>
      </View>
      {/* Its own full-width line: a search field inside a row would collapse to its padding. */}
      {start === undefined ? null : <View>{start}</View>}
    </View>
  );
}

function ListFooter({ props }: { readonly props: DataTableProps }): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  const locale = useOptionalLocale();
  const { pager, onReachEnd, loadingMore, hasMore } = props;
  return (
    <>
      {loadingMore === true && <ActivityIndicator />}
      {onReachEnd !== undefined && hasMore === false && (
        <Text style={styles.note}>{t("kumiko.list.end-of-list")}</Text>
      )}
      {pager !== undefined && needsPager(pager) && (
        <PagerFooter pager={pager} t={t} locale={locale} />
      )}
    </>
  );
}

// Only the list that is the screen itself takes over the navigation header; a list inside a form keeps its toolbar.
function useScreenListHeader(props: DataTableProps): {
  readonly screenHeader: ScreenHeaderControl | undefined;
  readonly toolbarTitle: DataTableProps["toolbarTitle"];
  readonly end: ReactNode;
  readonly hasToolbar: boolean;
} {
  const headerTitle = useContext(ScreenTitleContext);
  const header = useContext(ScreenHeaderContext);
  const { toolbarStart, toolbarEnd } = props;
  const screenHeader =
    headerTitle !== undefined && props.toolbarTitle === headerTitle ? header : undefined;
  // The header already names the screen.
  const toolbarTitle = props.toolbarTitle === headerTitle ? undefined : props.toolbarTitle;
  const { create, rest } =
    screenHeader === undefined
      ? { create: undefined, rest: [toolbarEnd] }
      : splitCreateAction(toolbarEnd);
  const hasEnd = rest.some((node) => node !== undefined && node !== null && node !== false);
  useEffect(() => screenHeader?.enableLargeTitle(), [screenHeader]);
  // Runs every render like the form's header action: the store, not the navigator, re-renders.
  useEffect(() => {
    screenHeader?.setActions(create === undefined ? null : <ListCreateButton action={create} />);
  });
  useEffect(() => {
    if (screenHeader === undefined) return;
    return () => screenHeader.setActions(null);
  }, [screenHeader]);
  return {
    screenHeader,
    toolbarTitle,
    end: screenHeader === undefined ? toolbarEnd : rest,
    hasToolbar:
      toolbarTitle !== undefined ||
      (screenHeader === undefined && toolbarStart !== undefined) ||
      hasEnd,
  };
}

// Facets, date filters, bulk selection, cell editors, sorting, totals, groups, export, pinning,
// row tone/muted/struck/fill and the other table-only props are not part of the native row list
export function NativeDataTable(props: DataTableProps): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  const { rows, onReachEnd, loadingMore, hasMore, toolbarStart } = props;
  const { screenHeader, toolbarTitle, end, hasToolbar } = useScreenListHeader(props);
  const reachesEnd = onReachEnd !== undefined && hasMore !== false && loadingMore !== true;
  return (
    <View style={styles.root}>
      <FlatList
        testID={props.testId}
        style={styles.list}
        data={rows}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(row) => row.id}
        renderItem={({ item }) => <ListRow props={props} row={item} />}
        ListHeaderComponent={
          hasToolbar ? (
            <ListToolbar
              title={toolbarTitle}
              start={screenHeader === undefined ? toolbarStart : undefined}
              end={end}
            />
          ) : undefined
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            {props.emptyState ?? (
              <Text style={styles.toolbarTitle}>{t("kumiko.list.no-entries")}</Text>
            )}
          </View>
        }
        ListFooterComponent={<ListFooter props={props} />}
        onEndReached={reachesEnd ? onReachEnd : undefined}
      />
      {screenHeader !== undefined && toolbarStart !== undefined ? (
        <PinnedSearch bottomInset={screenHeader.bottomInset}>{toolbarStart}</PinnedSearch>
      ) : null}
    </View>
  );
}
