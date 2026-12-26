import { type ComponentProps, type ReactNode, useContext, useEffect, useState } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { ArrangeBoard, useArrangeScroll } from "./arrange-board.tsx";
import { ArrangeFloat, ArrangeModeContext } from "./arrange-rows.tsx";
import { openContactLink } from "./contact-link.ts";
import { EmbeddedRowsContext, RelatedCardContext } from "./embedded-rows-context.ts";
import { FileRow } from "./file-rows.tsx";
import { doneButtonSpec, type HeaderButtonSpec } from "./header-spec.ts";
import { HairlineRule, RuledRows } from "./layout-helpers.tsx";
import { isNavBarEditAction } from "./nav-bar-edit-action.ts";
import { cardEdgeStyle, fontFamilyStyle, radiusScale } from "./palette.ts";
import { useRememberedScroll } from "./remembered-scroll.ts";
import { offeredActions, triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";
import { useSingleFlightRowActions } from "./row-button.tsx";
import {
  ExpandedParentContext,
  type RowDetail,
  RowDetailContext,
  type RowDetailEntry,
} from "./row-detail-store.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import {
  androidSectionHeading,
  brandSectionHeading,
  iosSectionHeading,
  sectionHeadingStyle,
} from "./section-heading.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { useToastClearance } from "./toast.tsx";
import { isExceptionTone, toneColors } from "./tone-colors.ts";
import { toneFill } from "./tone-fill.ts";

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
    actionAndroid: { color: colors.foreground },
    actionDanger: { color: colors.destructive },
    dim: { opacity: 0.4 },
    heading: {
      marginHorizontal: 32,
      marginTop: 20,
      marginBottom: -12,
      ...iosSectionHeading(colors),
      ...font,
    },
    headingAndroid: androidSectionHeading(colors),
    headingBrand: brandSectionHeading(colors, {
      marginHorizontal: 20,
      marginTop: 24,
      marginBottom: -8,
    }),
    statusLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginHorizontal: 20,
      marginTop: 12,
    },
    statusText: { fontSize: 17, fontWeight: "600", color: colors.mutedForeground, ...font },
    linkRow: { justifyContent: "flex-start", gap: 12, paddingVertical: 12 },
    linkTile: {
      width: 44,
      height: 44,
      borderRadius: radiusScale(colors.radius).xl + 4,
      alignItems: "center",
      justifyContent: "center",
    },
    linkBody: { flex: 1, gap: 2 },
    linkTitle: { fontWeight: "600" },
    linkDetail: { fontSize: 15, color: colors.mutedForeground, ...font },
  });
});

function EntryRow({
  entry,
  onBack,
}: {
  readonly entry: RowDetailEntry;
  readonly onBack: () => void;
}): ReactNode {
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
  if (entry.leadsBack === true) {
    return (
      <Pressable
        role="link"
        accessibilityLabel={`${entry.label}, ${entry.value}`}
        testID={`row-detail-entry-${entry.field}`}
        style={styles.row}
        onPress={onBack}
      >
        <Text style={styles.label}>{entry.label}</Text>
        <View style={styles.value}>
          <Text style={styles.valueText}>{entry.value}</Text>
          <DisclosureChevron />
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

function StatusLine({ status }: { readonly status: NonNullable<RowDetail["status"]> }): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const theme = useNativeTheme();
  const tone = status.tone ?? "muted";
  return (
    <View testID="row-detail-status" style={styles.statusLine}>
      <View style={[styles.dot, { backgroundColor: toneFill(theme, tone) }]} />
      <Text
        style={[
          styles.statusText,
          isExceptionTone(tone) && { color: toneColors(theme, tone).text },
        ]}
      >
        {status.text}
      </Text>
    </View>
  );
}

function LinkCard({ link }: { readonly link: NonNullable<RowDetail["link"]> }): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const theme = useNativeTheme();
  return (
    <View style={styles.group}>
      <Pressable
        role="link"
        accessibilityLabel={[link.title, link.detail].filter((part) => part !== "").join(", ")}
        testID="row-detail-link"
        style={[styles.row, styles.linkRow]}
        onPress={link.open}
      >
        {link.icon === undefined ? null : (
          <View
            style={[styles.linkTile, { backgroundColor: toneFill(theme, link.tone ?? "muted") }]}
          >
            <ControlSymbol name={link.icon} size={22} color="#ffffff" />
          </View>
        )}
        <View style={styles.linkBody}>
          <Text style={[styles.label, styles.linkTitle]}>{link.title}</Text>
          {link.detail === "" ? null : <Text style={styles.linkDetail}>{link.detail}</Text>}
        </View>
        <DisclosureChevron />
      </Pressable>
    </View>
  );
}

function RelatedCard({
  related,
  detail,
  scroll,
}: {
  readonly scroll: ComponentProps<typeof ArrangeBoard>["scroll"];
  readonly related: NonNullable<RowDetail["related"]>;
  readonly detail: RowDetail;
}): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const reportFailure = useReportRowFailure();
  const [add] = useSingleFlightRowActions(related.add === undefined ? [] : [related.add]);
  const disabled = add?.isDisabled?.(detail.row) === true;
  const content = (
    <RowDetailContext value={related.openDetail}>
      <ExpandedParentContext value={detail.title}>
        <EmbeddedRowsContext value>
          <RelatedCardContext value>{related.content()}</RelatedCardContext>
        </EmbeddedRowsContext>
      </ExpandedParentContext>
    </RowDetailContext>
  );
  const card = (
    <>
      {related.title === undefined ? null : (
        <Text
          style={[sectionHeadingStyle(styles.heading, styles.headingAndroid), styles.headingBrand]}
        >
          {related.title}
        </Text>
      )}
      <View testID="row-detail-related" style={styles.group}>
        {content}
        {add === undefined ? null : (
          <>
            <HairlineRule />
            <Pressable
              role="button"
              accessibilityLabel={add.label}
              accessibilityState={{ disabled }}
              disabled={disabled}
              testID={`row-detail-action-${add.id}`}
              style={[styles.row, styles.actionRow, disabled && styles.dim]}
              // Stays on this page: the new entry belongs into the card the tap came from.
              onPress={() => triggerWithConfirm(add, detail.row, t, reportFailure, () => {})}
            >
              <ControlSymbol name={add.icon ?? "plus"} size={20} color={theme.primary} />
              <Text style={styles.action}>{add.label}</Text>
            </Pressable>
          </>
        )}
      </View>
    </>
  );
  if (related.arrange === undefined) return card;
  return (
    <ArrangeBoard scroll={scroll} float={<ArrangeFloat />}>
      {card}
    </ArrangeBoard>
  );
}

/** An action that opened a sheet keeps this page under it; leaving at once would close the sheet too. */
function doneOf(
  action: DataTableRowAction,
  onDone: () => void,
  onSheetOpened: (() => void) | undefined,
): () => void {
  return action.opensDrawer === true && onSheetOpened !== undefined ? onSheetOpened : onDone;
}

export function ActionGroup({
  actions,
  detail,
  onDone,
  onSheetOpened,
}: {
  readonly actions: readonly DataTableRowAction[];
  readonly detail: RowDetail;
  readonly onDone: () => void;
  /** Runs instead of `onDone` when the action opens a sheet over this page. */
  readonly onSheetOpened?: (() => void) | undefined;
}): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const t = useTranslation();
  const theme = useNativeTheme();
  const { Symbol: SymbolControl } = useSystemControls();
  const reportFailure = useReportRowFailure();
  if (actions.length === 0) return null;
  // Material: rows in the text colour, what destroys something last and in red. Same as the form's rows.
  const android = Platform.OS === "android";
  const isDanger = (action: DataTableRowAction): number => Number(action.style === "danger");
  const ordered = android ? [...actions].sort((a, b) => isDanger(a) - isDanger(b)) : actions;
  const neutralColor = android ? theme.foreground : theme.primary;
  return (
    <View style={styles.group}>
      <RuledRows>
        {ordered.map((action) => {
          const disabled = action.isDisabled?.(detail.row) === true;
          const textColor = action.style === "danger" ? theme.destructive : neutralColor;
          return (
            <Pressable
              key={action.id}
              role="button"
              accessibilityLabel={action.label}
              accessibilityState={{ disabled }}
              disabled={disabled}
              testID={`row-detail-action-${action.id}`}
              style={[styles.row, styles.actionRow, disabled && styles.dim]}
              onPress={() =>
                triggerWithConfirm(
                  action,
                  detail.row,
                  t,
                  reportFailure,
                  doneOf(action, onDone, onSheetOpened),
                )
              }
            >
              {SymbolControl === undefined || action.icon === undefined ? null : (
                <SymbolControl name={action.icon} size={20} color={textColor} />
              )}
              <Text
                style={[
                  styles.action,
                  android && styles.actionAndroid,
                  action.style === "danger" && styles.actionDanger,
                ]}
              >
                {action.label}
              </Text>
            </Pressable>
          );
        })}
      </RuledRows>
    </View>
  );
}

/** The page behind a tapped row: status line, link card, sub-list card, one line per column, then its actions. */
export function RowDetailView({
  detail,
  onActionDone,
  onSheetOpened,
}: {
  readonly detail: RowDetail;
  readonly onActionDone: () => void;
  /** Absent where a sheet cannot rise over this page. */
  readonly onSheetOpened?: (() => void) | undefined;
}): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const rememberedScroll = useRememberedScroll();
  const arrangeScroll = useArrangeScroll((y) =>
    rememberedScroll.ref.current?.scrollTo({ y, animated: false }),
  );
  const toastClearance = useToastClearance() ?? 0;
  const arranged = detail.related?.arrange !== undefined;
  const [sorting, setSorting] = useState(false);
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
    const editButtons: HeaderButtonSpec[] =
      editAction === undefined
        ? []
        : [
            {
              key: "edit",
              label: editLabel,
              disabled: editDisabled,
              onPress: () =>
                triggerWithConfirm(
                  editAction,
                  detail.row,
                  t,
                  reportFailure,
                  doneOf(editAction, onActionDone, onSheetOpened),
                ),
            },
          ];
    const sortButtons: HeaderButtonSpec[] = arranged
      ? [
          {
            key: "more",
            label: t("kumiko.list.row-actions.more"),
            symbol: "ellipsis.circle",
            iconKey: "more-vertical",
            menu: [
              {
                key: "action:sort-rows",
                label: t("kumiko.list.arrange.start"),
                onPress: () => setSorting(true),
              },
            ],
            onPress: () => {},
          },
        ]
      : [];
    header?.setSpec({
      buttons: sorting
        ? [doneButtonSpec(t("kumiko.actions.done"), () => setSorting(false))]
        : [...editButtons, ...sortButtons],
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
      {...(arranged && {
        scrollEventThrottle: 16,
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
          rememberedScroll.onScroll?.(event);
          arrangeScroll.track(event);
        },
      })}
      contentContainerStyle={[
        styles.content,
        arranged && toastClearance > 0 && { paddingBottom: toastClearance },
      ]}
      contentInsetAdjustmentBehavior="automatic"
    >
      {detail.status === undefined ? null : <StatusLine status={detail.status} />}
      {detail.link === undefined ? null : <LinkCard link={detail.link} />}
      {detail.related === undefined ? null : (
        <ArrangeModeContext value={sorting}>
          <RelatedCard related={detail.related} detail={detail} scroll={arrangeScroll} />
        </ArrangeModeContext>
      )}
      {detail.entries.length === 0 ? null : (
        <View style={styles.group}>
          <RuledRows>
            {detail.entries.map((entry) => (
              <EntryRow key={entry.field} entry={entry} onBack={onActionDone} />
            ))}
          </RuledRows>
        </View>
      )}
      <ActionGroup
        actions={rowActions.filter((action) => action.style !== "danger")}
        detail={detail}
        onDone={onActionDone}
        onSheetOpened={onSheetOpened}
      />
      <ActionGroup
        actions={rowActions.filter((action) => action.style === "danger")}
        detail={detail}
        onDone={onActionDone}
        onSheetOpened={onSheetOpened}
      />
    </ScrollView>
  );
}
