import { cardColumnRoles, cardMetaLines } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useContext, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { resolveRowActions, resolveRowExpansion } from "../app/data-table-model.ts";
import { needsActionConfirm } from "../components/render-edit-action-button.tsx";
import { defaultCellRender, isEmptyCellValue } from "../headless/cell-text.ts";
import { applyFormatSpec } from "../headless/format/index.ts";
import type { ListColumnViewModel, ListRowViewModel } from "../headless/index.ts";
import { pagerRange } from "../headless/pager-range.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps, DataTableRowAction } from "../primitives.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { useReportGap } from "./placeholders.tsx";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";
import { useNativeToast } from "./toast.tsx";

const tableStyles = createThemedStyles((colors) => {
  const radii = radiusScale(colors.radius);
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    list: { backgroundColor: colors.background },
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
    item: { marginHorizontal: 12, marginBottom: 8 },
    card: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.card,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.borderRow,
      minHeight: 72,
    },
    body: { flex: 1, paddingVertical: 12, paddingLeft: 16, gap: 2 },
    titleLine: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
    title: { fontSize: 15, fontWeight: "600", color: colors.foreground, flexShrink: 1, ...font },
    status: { fontSize: 12, color: colors.mutedForeground, ...font },
    metaLine: { flexDirection: "row", flexWrap: "wrap", columnGap: 12 },
    meta: { fontSize: 12.5, color: colors.mutedForeground, ...font },
    iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    expansion: {
      backgroundColor: colors.secondary,
      padding: 12,
      borderRadius: radii.lg,
      marginTop: 4,
    },
    empty: { alignItems: "center", padding: 32 },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      padding: 12,
    },
    pagerButtons: { flexDirection: "row", gap: 8 },
    pagerButton: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.card,
    },
    dim: { opacity: 0.4 },
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.3)", justifyContent: "flex-end" },
    sheet: {
      backgroundColor: colors.card,
      padding: 8,
      borderTopLeftRadius: radii.xl,
      borderTopRightRadius: radii.xl,
    },
    menuTitle: {
      padding: 16,
      paddingBottom: 8,
      fontSize: 14,
      fontWeight: "600",
      color: colors.mutedForeground,
      ...font,
    },
    menuItem: { padding: 16 },
    menuCancel: { padding: 16, marginTop: 8, borderTopWidth: 1, borderTopColor: colors.borderRow },
    menuItemText: { fontSize: 16, color: colors.foreground, ...font },
    danger: { color: colors.destructive },
  });
});

type Translate = ReturnType<typeof useTranslation>;

// Projection lists type every column "text", so the boolean value itself decides. Same labels as web's boolean format spec.
function booleanCellText(value: boolean, col: ListColumnViewModel, t: Translate): string {
  const renderer = col.renderer;
  if (propertyOf(renderer, "format") === "boolean") {
    return applyFormatSpec(
      {
        format: "boolean",
        trueLabel: propertyOf(renderer, "trueLabel"),
        falseLabel: propertyOf(renderer, "falseLabel"),
      },
      value,
      t,
    );
  }
  // A card has no column header, so a bare yes or no would not say what it answers.
  return `${col.label}: ${t(value ? "kumiko.boolean.yes" : "kumiko.boolean.no")}`;
}

function isBareBoolean(row: ListRowViewModel, col: ListColumnViewModel): boolean {
  return (
    typeof row.values[col.field] === "boolean" && propertyOf(col.renderer, "format") !== "boolean"
  );
}

function cellText(
  row: ListRowViewModel,
  col: ListColumnViewModel,
  locale: string | undefined,
  t: Translate,
): string {
  const value = row.values[col.field];
  if (typeof value === "boolean") return booleanCellText(value, col, t);
  if (isEmptyCellValue(value)) return "";
  // Column renderers (format specs, components, links, badges, files, hints) fall back to the type default
  return defaultCellRender(value, col.type, col.optionLabels, locale, col.field);
}

function textOf(text: string | ((row: ListRowViewModel) => string), row: ListRowViewModel): string {
  return typeof text === "function" ? text(row) : text;
}

// typeToConfirm needs a text field in the dialog, which Alert cannot offer: such actions never run natively.
function isRunnableNatively(action: DataTableRowAction): boolean {
  return action.typeToConfirm === undefined;
}

type ReportFailure = (error: unknown) => void;

// A swallowed write error looks like "nothing happened", so a failed action is reported.
function runAction(
  action: DataTableRowAction,
  row: ListRowViewModel,
  reportFailure: ReportFailure,
): void {
  try {
    void Promise.resolve(action.onTrigger(row)).catch(reportFailure);
  } catch (error) {
    reportFailure(error);
  }
}

function triggerWithConfirm(
  action: DataTableRowAction,
  row: ListRowViewModel,
  t: Translate,
  reportFailure: ReportFailure,
): void {
  if (!needsActionConfirm(action)) {
    runAction(action, row, reportFailure);
    return;
  }
  Alert.alert(
    action.confirmTitle !== undefined ? textOf(action.confirmTitle, row) : action.label,
    action.confirm !== undefined ? textOf(action.confirm, row) : undefined,
    [
      { text: t("kumiko.dialog.cancel"), style: "cancel" },
      {
        text: action.confirmLabel ?? action.label,
        style: action.style === "danger" ? "destructive" : "default",
        onPress: () => runAction(action, row, reportFailure),
      },
    ],
  );
}

function TypeToConfirmGap(): ReactNode {
  useReportGap("RowAction typeToConfirm");
  return null;
}

function RowMenu({
  title,
  row,
  actions,
  testId,
}: {
  readonly title: string;
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  readonly testId: string;
}): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const toast = useNativeToast();
  const reportFailure = (error: unknown): void =>
    toast({
      intent: "error",
      title: t("kumiko.rowAction.failed"),
      description: error instanceof Error ? error.message : String(error),
    });
  return (
    <>
      <Pressable
        role="button"
        accessibilityLabel={t("kumiko.list.row-actions.more")}
        testID={`${testId}-menu`}
        style={styles.iconButton}
        onPress={() => setOpen(true)}
      >
        <Text style={styles.status}>•••</Text>
      </Pressable>
      <Modal transparent visible={open} animationType="none" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <View role="menu" style={styles.sheet}>
            <Text role="heading" style={styles.menuTitle}>
              {title}
            </Text>
            {actions.map((action) => (
              <Pressable
                key={action.id}
                role="menuitem"
                accessibilityLabel={action.label}
                accessibilityState={{ disabled: action.isDisabled?.(row) === true }}
                disabled={action.isDisabled?.(row) === true}
                testID={`${testId}-action-${action.id}`}
                style={styles.menuItem}
                onPress={() => {
                  setOpen(false);
                  triggerWithConfirm(action, row, t, reportFailure);
                }}
              >
                <Text style={[styles.menuItemText, action.style === "danger" && styles.danger]}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
            <Pressable
              role="menuitem"
              testID={`${testId}-cancel`}
              style={styles.menuCancel}
              onPress={() => setOpen(false)}
            >
              <Text style={styles.menuItemText}>{t("kumiko.actions.cancel")}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

function CardBody({
  columns,
  row,
  locale,
}: {
  readonly columns: readonly ListColumnViewModel[];
  readonly row: ListRowViewModel;
  readonly locale: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  const roles = cardColumnRoles(columns);
  const text = (col: ListColumnViewModel | undefined): string =>
    col === undefined ? "" : cellText(row, col, locale, t);
  const metaPart = (col: ListColumnViewModel): string =>
    col.cardLabel === true && !isBareBoolean(row, col) ? `${col.label}: ${text(col)}` : text(col);
  // The card's lead sentence and leading image are not drawn
  return (
    <>
      <View style={styles.titleLine}>
        <Text style={styles.title}>{text(roles.title)}</Text>
        <Text style={styles.status}>{text(roles.status)}</Text>
      </View>
      {cardMetaLines(roles.meta).map((line) => (
        <View key={line.map((col) => col.field).join("|")} style={styles.metaLine}>
          {line.map((col) =>
            metaPart(col) === "" ? null : (
              <Text key={col.field} style={styles.meta}>
                {metaPart(col)}
              </Text>
            ),
          )}
        </View>
      ))}
    </>
  );
}

function Card({
  props,
  row,
}: {
  readonly props: DataTableProps;
  readonly row: ListRowViewModel;
}): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  const locale = useOptionalLocale();
  const rowTestId = props.getRowTestId?.(row) ?? `row-${row.id}`;
  const { menuActions, rowOpener } = resolveRowActions(props);
  const visibleActions = (menuActions ?? []).filter(
    (action) => action.isVisible === undefined || action.isVisible(row),
  );
  const actions = visibleActions.filter(isRunnableNatively);
  const hasUnrunnableAction = visibleActions.length > actions.length;
  const openRow = rowOpener(row);
  const expansion = resolveRowExpansion(props);
  const { expandedRowIds } = props;
  const expandable = expansion !== undefined;
  const expanded = expandedRowIds?.has(row.id) === true;
  const firstColumn = props.columns[0];
  const title = firstColumn === undefined ? "" : cellText(row, firstColumn, locale, t);
  const body = <CardBody columns={props.columns} row={row} locale={locale} />;
  // The menu and toggle sit beside the opener, not inside it, so their taps never reach onRowClick.
  return (
    <View style={styles.item}>
      <View testID={rowTestId} style={styles.card}>
        {expandable && (
          <Pressable
            role="button"
            accessibilityLabel={t(
              expanded ? "kumiko.list.row.collapse" : "kumiko.list.row.expand",
              {
                title,
              },
            )}
            accessibilityState={{ expanded }}
            testID={`${rowTestId}-toggle`}
            style={styles.iconButton}
            onPress={() => expansion?.onToggleRowExpanded(row.id)}
          >
            <Text style={styles.status}>{expanded ? "▾" : "▸"}</Text>
          </Pressable>
        )}
        {openRow !== undefined ? (
          <Pressable
            role="button"
            testID={`${rowTestId}-open`}
            style={styles.body}
            onPress={openRow}
          >
            {body}
          </Pressable>
        ) : (
          <View style={styles.body}>{body}</View>
        )}
        {hasUnrunnableAction && <TypeToConfirmGap />}
        {actions.length > 0 && (
          <RowMenu title={title} row={row} actions={actions} testId={rowTestId} />
        )}
      </View>
      {expandable && expanded && (
        <View testID={`${rowTestId}-expansion`} style={styles.expansion}>
          {expansion.renderExpandedRow(row)}
        </View>
      )}
    </View>
  );
}

function PagerFooter({
  pager,
  t,
  locale,
}: {
  readonly pager: NonNullable<DataTableProps["pager"]>;
  readonly t: Translate;
  readonly locale: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const { page, limit, total, onPageChange } = pager;
  const { totalPages, safePage, from, to } = pagerRange({ page, limit, total });
  const button = (
    label: string,
    glyph: string,
    disabled: boolean,
    target: number,
    testID: string,
  ): ReactNode => (
    <Pressable
      role="button"
      accessibilityLabel={label}
      testID={testID}
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={[styles.pagerButton, disabled && styles.dim]}
      onPress={() => onPageChange(target)}
    >
      <Text style={styles.menuItemText}>{glyph}</Text>
    </Pressable>
  );
  // No page-size select
  return (
    <View style={styles.footer}>
      <Text style={styles.meta}>
        {total === 0
          ? t("kumiko.pager.statusEmpty")
          : t("kumiko.pager.status", {
              from: from.toLocaleString(locale),
              to: to.toLocaleString(locale),
              total: total.toLocaleString(locale),
            })}
      </Text>
      <View style={styles.pagerButtons}>
        {button(t("kumiko.pager.previousPage"), "‹", safePage <= 1, safePage - 1, "pager-prev")}
        {button(
          t("kumiko.pager.nextPage"),
          "›",
          safePage >= totalPages,
          safePage + 1,
          "pager-next",
        )}
      </View>
    </View>
  );
}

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
        {typeof title === "string" ? <Text style={styles.title}>{title}</Text> : title}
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
        <Text style={styles.meta}>{t("kumiko.list.end-of-list")}</Text>
      )}
      {pager !== undefined && <PagerFooter pager={pager} t={t} locale={locale} />}
    </>
  );
}

// Facets, date filters, bulk selection, cell editors, sorting, totals, groups, export, pinning,
// row tone/muted/struck/fill and the other table-only props are not part of the native card list
export function NativeDataTable(props: DataTableProps): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  const headerTitle = useContext(ScreenTitleContext);
  const { rows, onReachEnd, loadingMore, hasMore, toolbarStart, toolbarEnd } = props;
  // The header already names the screen.
  const toolbarTitle = props.toolbarTitle === headerTitle ? undefined : props.toolbarTitle;
  const hasToolbar =
    toolbarTitle !== undefined || toolbarStart !== undefined || toolbarEnd !== undefined;
  const reachesEnd = onReachEnd !== undefined && hasMore !== false && loadingMore !== true;
  return (
    <FlatList
      testID={props.testId}
      style={styles.list}
      data={rows}
      keyExtractor={(row) => row.id}
      renderItem={({ item }) => <Card props={props} row={item} />}
      ListHeaderComponent={
        hasToolbar ? (
          <ListToolbar title={toolbarTitle} start={toolbarStart} end={toolbarEnd} />
        ) : undefined
      }
      ListEmptyComponent={
        <View style={styles.empty}>
          {props.emptyState ?? <Text style={styles.title}>{t("kumiko.list.no-entries")}</Text>}
        </View>
      }
      ListFooterComponent={<ListFooter props={props} />}
      onEndReached={reachesEnd ? onReachEnd : undefined}
    />
  );
}
