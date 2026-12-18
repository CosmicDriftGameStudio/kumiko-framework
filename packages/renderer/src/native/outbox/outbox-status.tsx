import { type ReactNode, useContext, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { pluralKey } from "../../headless/plural-key.ts";
import { useOptionalLocale, useOptionalTimeZone, useTranslation } from "../../i18n.tsx";
import { NativeButton } from "../button.tsx";
import { showNativeConfirm } from "../confirm.ts";
import type { Translate } from "../data-table-text.ts";
import { fontFamilyStyle } from "../palette.ts";
import { NativeSwipe } from "../row-swipe.tsx";
import { NativeSheet } from "../sheet.tsx";
import { NativeCell, NativeGroup } from "../system-cells.tsx";
import { useSystemControls } from "../system-controls.ts";
import { isSystemLook } from "../system-look.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "../theme.tsx";
import { useOutboxState } from "./outbox-context.tsx";
import type { OutboxItem } from "./outbox-store.ts";

const outboxStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    frame: { flex: 1 },
    line: {
      paddingHorizontal: 16,
      paddingBottom: 6,
      backgroundColor: colors.secondary,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderRow,
    },
    lineText: { fontSize: 13, color: colors.mutedForeground, textAlign: "center", ...font },
    row: {
      paddingVertical: 12,
      gap: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderRow,
    },
    rowTitle: { fontSize: 16, color: colors.foreground, ...font },
    rowDetail: { fontSize: 13, color: colors.mutedForeground, ...font },
    rowError: { fontSize: 13, color: colors.destructive, ...font },
    rowActions: { flexDirection: "row", gap: 8, paddingTop: 4 },
  });
});

const LINE_GAP = 6;

function statusLineText(
  online: boolean | undefined,
  items: readonly OutboxItem[],
  t: Translate,
): string {
  const failed = items.filter((item) => item.state === "failed").length;
  const pending = items.length - failed;
  const parts: string[] = [];
  if (online === false) parts.push(t("kumiko.native.outbox.offline"));
  if (pending > 0) {
    const base =
      online === false ? "kumiko.native.outbox.waitsForNetwork" : "kumiko.native.outbox.waiting";
    parts.push(t(pluralKey(base, pending), { count: pending.toLocaleString() }));
  }
  if (failed > 0) {
    parts.push(
      t(pluralKey("kumiko.native.outbox.failed", failed), { count: failed.toLocaleString() }),
    );
  }
  return parts.join(" · ");
}

function createdAtText(createdAt: string, locale: string | undefined, timeZone: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  }).format(date);
}

const STATE_KEYS = {
  waiting: "kumiko.native.outbox.state.waiting",
  sending: "kumiko.native.outbox.state.sending",
  failed: "kumiko.native.outbox.state.failed",
} as const;

function useOutboxRowParts(item: OutboxItem): {
  readonly title: string;
  readonly detail: string;
  readonly reason: string | undefined;
  readonly retry: () => void;
  readonly askDiscard: () => void;
} {
  const t = useTranslation();
  const locale = useOptionalLocale();
  const timeZone = useOptionalTimeZone();
  const { retry, discard } = useOutboxState();
  const title =
    item.unreadable === true
      ? t("kumiko.native.outbox.unreadableTitle")
      : (item.title ?? t(item.kind));
  const time = createdAtText(item.createdAt, locale, timeZone);
  const detail = [time, t(STATE_KEYS[item.state])].filter((part) => part !== "").join(" · ");
  // A sending item has no reason yet; the one of its last try would only confuse.
  const reason =
    item.errorKey !== undefined && item.state !== "sending" ? t(item.errorKey) : undefined;
  const askDiscard = (): void =>
    showNativeConfirm(
      {
        title: t("kumiko.native.outbox.delete.question"),
        message: t("kumiko.native.outbox.delete.message"),
        confirmLabel: t("kumiko.native.outbox.delete"),
        destructive: true,
        onConfirm: () => void discard(item.id),
      },
      t,
    );
  return { title, detail, reason, retry: () => void retry(item.id), askDiscard };
}

function SystemOutboxCell({ item }: { readonly item: OutboxItem }): ReactNode {
  const t = useTranslation();
  const { title, detail, reason, retry, askDiscard } = useOutboxRowParts(item);
  const failed = item.state === "failed";
  const cell = (
    <NativeCell
      testID={`outbox-item-${item.id}`}
      title={title}
      subtitle={reason === undefined ? detail : `${detail}\n${reason}`}
      chevron={false}
    />
  );
  if (!failed) return cell;
  return (
    <NativeSwipe
      actions={[
        {
          id: "delete",
          label: t("kumiko.native.outbox.delete"),
          symbol: "trash",
          tone: "danger",
          onPress: askDiscard,
        },
        {
          id: "retry",
          label: t("kumiko.native.outbox.sendAgain"),
          symbol: "refresh",
          tone: "ok",
          onPress: retry,
        },
      ]}
    >
      {cell}
    </NativeSwipe>
  );
}

function OutboxRow({ item }: { readonly item: OutboxItem }): ReactNode {
  const styles = useThemedStyles(outboxStyles);
  const t = useTranslation();
  const { title, detail, reason, retry, askDiscard } = useOutboxRowParts(item);
  return (
    <View style={styles.row} testID={`outbox-item-${item.id}`}>
      <Text style={styles.rowTitle}>{title}</Text>
      <Text style={styles.rowDetail}>{detail}</Text>
      {reason === undefined ? null : (
        <Text style={item.state === "failed" ? styles.rowError : styles.rowDetail}>{reason}</Text>
      )}
      {item.state === "failed" ? (
        <View style={styles.rowActions}>
          <NativeButton
            variant="secondary"
            size="sm"
            testId={`outbox-retry-${item.id}`}
            onClick={retry}
          >
            {t("kumiko.native.outbox.retry")}
          </NativeButton>
          <NativeButton
            variant="danger-ghost"
            size="sm"
            testId={`outbox-delete-${item.id}`}
            onClick={askDiscard}
          >
            {t("kumiko.native.outbox.delete")}
          </NativeButton>
        </View>
      ) : null}
    </View>
  );
}

function OutboxSheet({
  visible,
  onClose,
}: {
  readonly visible: boolean;
  readonly onClose: () => void;
}): ReactNode {
  const t = useTranslation();
  const { items } = useOutboxState();
  // Without a swipe row the delete and send-again actions would be out of reach, so the rows keep their buttons.
  const { SwipeRow } = useSystemControls();
  const swipeable = isSystemLook(useNativeTheme()) && SwipeRow !== undefined;
  return (
    <NativeSheet
      visible={visible}
      title={t("kumiko.native.outbox.title")}
      onClose={onClose}
      testID="outbox-sheet"
    >
      {swipeable ? (
        <NativeGroup>
          {items.map((item) => (
            <SystemOutboxCell key={item.id} item={item} />
          ))}
        </NativeGroup>
      ) : (
        items.map((item) => <OutboxRow key={item.id} item={item} />)
      )}
    </NativeSheet>
  );
}

/**
 * A quiet line above the screens while the device is offline or items wait; tapping it lists them.
 * The line takes the status bar inset, so the headers below keep their own place.
 */
export function OutboxStatusFrame({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(outboxStyles);
  const t = useTranslation();
  const { online, items } = useOutboxState();
  const insets = useContext(SafeAreaInsetsContext);
  const [sheetOpen, setSheetOpen] = useState(false);
  const shown = online === false || items.length > 0;
  const text = statusLineText(online, items, t);
  const innerInsets = useMemo(
    () => (shown && insets !== null ? { ...insets, top: 0 } : insets),
    [shown, insets],
  );
  // The children keep their place in the tree whether the line shows or not, so going offline never resets navigation.
  return (
    <View style={styles.frame}>
      {shown ? (
        <Pressable
          role="button"
          testID="outbox-status-line"
          accessibilityLabel={text}
          disabled={items.length === 0}
          onPress={() => setSheetOpen(true)}
          style={[styles.line, { paddingTop: (insets?.top ?? 0) + LINE_GAP }]}
        >
          <Text style={styles.lineText}>{text}</Text>
        </Pressable>
      ) : null}
      <SafeAreaInsetsContext value={innerInsets}>{children}</SafeAreaInsetsContext>
      <OutboxSheet visible={sheetOpen && items.length > 0} onClose={() => setSheetOpen(false)} />
    </View>
  );
}
