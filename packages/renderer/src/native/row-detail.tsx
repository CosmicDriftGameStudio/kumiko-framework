import { type ReactNode, useContext, useEffect } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { openContactLink } from "./contact-link.ts";
import { FileRow } from "./file-rows.tsx";
import { RuledRows } from "./layout-helpers.tsx";
import { isNavBarEditAction } from "./nav-bar-edit-action.ts";
import { cardEdgeStyle, fontFamilyStyle, radiusScale } from "./palette.ts";
import { useRememberedScroll } from "./remembered-scroll.ts";
import { offeredActions, triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";
import type { RowDetail, RowDetailEntry } from "./row-detail-store.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { useSystemControls } from "./system-controls.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneFill } from "./tone-colors.ts";

export const detailStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    content: { paddingBottom: 32 },
    group: {
      marginHorizontal: 16,
      marginTop: 20,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      ...cardEdgeStyle(colors),
      overflow: "hidden",
    },
    row: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 16,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    label: { fontSize: 17, color: colors.foreground, ...font },
    value: {
      flex: 1,
      flexDirection: "row",
      justifyContent: "flex-end",
      alignItems: "center",
      gap: 8,
    },
    valueText: {
      flexShrink: 1,
      textAlign: "right",
      fontSize: 17,
      color: colors.mutedForeground,
      ...font,
    },
    dot: { width: 8, height: 8, borderRadius: 4 },
    fileEntry: {
      flexDirection: "column",
      alignItems: "stretch",
      justifyContent: "flex-start",
      gap: 4,
    },
    actionRow: { justifyContent: "flex-start", gap: 12 },
    action: { fontSize: 17, color: colors.primary, ...font },
    actionDanger: { color: colors.destructive },
    dim: { opacity: 0.4 },
  });
});

function EntryRow({ entry }: { readonly entry: RowDetailEntry }): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const theme = useNativeTheme();
  if (entry.fileIds !== undefined) {
    return (
      <View testID={`row-detail-entry-${entry.field}`} style={[styles.row, styles.fileEntry]}>
        <Text style={styles.label}>{entry.label}</Text>
        {entry.fileIds.map((fileId) => (
          <FileRow
            key={fileId}
            fileId={fileId}
            showChevron
            testId={`row-detail-file-${entry.field}-${fileId}`}
          />
        ))}
      </View>
    );
  }
  if (entry.contactHref !== undefined) {
    const { contactHref } = entry;
    return (
      <Pressable
        role="link"
        accessibilityLabel={`${entry.label}, ${entry.value}`}
        testID={`row-detail-entry-${entry.field}`}
        style={styles.row}
        onPress={() => openContactLink(contactHref)}
      >
        <Text style={styles.label}>{entry.label}</Text>
        <View style={styles.value}>
          <Text style={[styles.valueText, { color: theme.primary }]}>{entry.value}</Text>
        </View>
      </Pressable>
    );
  }
  return (
    <View testID={`row-detail-entry-${entry.field}`} style={styles.row}>
      <Text style={styles.label}>{entry.label}</Text>
      <View style={styles.value}>
        {entry.tone === undefined ? null : (
          <View style={[styles.dot, { backgroundColor: toneFill(theme, entry.tone) }]} />
        )}
        <Text style={styles.valueText}>{entry.value}</Text>
      </View>
    </View>
  );
}

export function ActionGroup({
  actions,
  detail,
  onDone,
}: {
  readonly actions: readonly DataTableRowAction[];
  readonly detail: RowDetail;
  readonly onDone: () => void;
}): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const t = useTranslation();
  const theme = useNativeTheme();
  const { Symbol: SymbolControl } = useSystemControls();
  const reportFailure = useReportRowFailure();
  if (actions.length === 0) return null;
  return (
    <View style={styles.group}>
      <RuledRows>
        {actions.map((action) => {
          const disabled = action.isDisabled?.(detail.row) === true;
          const textColor = action.style === "danger" ? theme.destructive : theme.primary;
          return (
            <Pressable
              key={action.id}
              role="button"
              accessibilityLabel={action.label}
              accessibilityState={{ disabled }}
              disabled={disabled}
              testID={`row-detail-action-${action.id}`}
              style={[styles.row, styles.actionRow, disabled && styles.dim]}
              onPress={() => triggerWithConfirm(action, detail.row, t, reportFailure, onDone)}
            >
              {SymbolControl === undefined || action.icon === undefined ? null : (
                <SymbolControl name={action.icon} size={20} color={textColor} />
              )}
              <Text style={[styles.action, action.style === "danger" && styles.actionDanger]}>
                {action.label}
              </Text>
            </Pressable>
          );
        })}
      </RuledRows>
    </View>
  );
}

/** The page behind a tapped row: one line per column, then its actions, destructive ones set apart. */
export function RowDetailView({
  detail,
  onActionDone,
}: {
  readonly detail: RowDetail;
  readonly onActionDone: () => void;
}): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const rememberedScroll = useRememberedScroll();
  const t = useTranslation();
  const reportFailure = useReportRowFailure();
  const header = useContext(ScreenHeaderContext);
  const offered = offeredActions(detail.actions, detail.row);
  // Without a bar (outside a navigation) the edit action stays among the rows.
  const editAction = header === undefined ? undefined : offered.find(isNavBarEditAction);
  const rowActions = offered.filter((action) => action !== editAction);
  const editDisabled = editAction?.isDisabled?.(detail.row) === true;
  const editLabel = t("kumiko.actions.edit");
  // Runs every render like the list's header buttons: the bridge only touches the navigator when the look changes.
  useEffect(() => {
    header?.setSpec({
      buttons:
        editAction === undefined
          ? []
          : [
              {
                key: "edit",
                label: editLabel,
                disabled: editDisabled,
                onPress: () =>
                  triggerWithConfirm(editAction, detail.row, t, reportFailure, onActionDone),
              },
            ],
    });
  });
  useEffect(() => {
    if (header === undefined) return;
    return () => header.setSpec({});
  }, [header]);
  return (
    <ScrollView
      {...rememberedScroll}
      testID="row-detail"
      style={styles.root}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <View style={styles.group}>
        <RuledRows>
          {detail.entries.map((entry) => (
            <EntryRow key={entry.field} entry={entry} />
          ))}
        </RuledRows>
      </View>
      <ActionGroup
        actions={rowActions.filter((action) => action.style !== "danger")}
        detail={detail}
        onDone={onActionDone}
      />
      <ActionGroup
        actions={rowActions.filter((action) => action.style === "danger")}
        detail={detail}
        onDone={onActionDone}
      />
    </ScrollView>
  );
}
