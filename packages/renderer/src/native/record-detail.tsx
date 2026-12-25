import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { FOLDED_LINES, foldedText, isLongText } from "../app/long-text.ts";
import type {
  DisclosureProps,
  HistoryListProps,
  RecordNextStepProps,
} from "../primitives-record-guidance.ts";
import { openContactLink, phoneContactHref } from "./contact-link.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { NativeStatusBadge } from "./status-badge.tsx";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const ICON_SIZE = 18;

const detailStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    box: {
      marginHorizontal: 16,
      marginTop: 16,
      padding: 16,
      gap: 12,
      borderRadius: radiusScale(colors.radius).lg + 4,
      backgroundColor: colors.card,
    },
    side: { gap: 4, alignItems: "flex-start" },
    divided: { borderTopWidth: 1, borderTopColor: colors.borderStrong, paddingTop: 12 },
    muted: { fontSize: 14, color: colors.mutedForeground, ...font },
    body: { fontSize: 15, color: colors.foreground, ...font },
    big: { fontSize: 20, fontWeight: "600", color: colors.foreground, ...font },
    link: { minHeight: 44, justifyContent: "center" },
    toggle: { fontSize: 14, color: colors.primary, paddingVertical: 8, ...font },
    entry: { flexDirection: "row", gap: 12, paddingVertical: 12 },
    ruled: { borderTopWidth: 1, borderTopColor: colors.borderStrong },
    entryIcon: { width: ICON_SIZE, alignItems: "center" },
    entryText: { flex: 1, gap: 2 },
    entryTitle: { fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
    disclosureRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 44,
      paddingHorizontal: 16,
      marginTop: 16,
    },
    closed: { display: "none" },
  });
});

export function NativeRecordNextStep({ next, contact, testId }: RecordNextStepProps): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const phone = contact?.phone;
  const href = phoneContactHref(phone);
  return (
    <View testID={testId} style={styles.box}>
      {next === undefined ? null : (
        <View style={styles.side}>
          <Text style={styles.muted}>{next.title}</Text>
          <Text style={styles.big}>{next.headline}</Text>
          {next.due === undefined ? null : (
            <NativeStatusBadge value={next.due.text} tone={next.due.tone ?? "muted"} />
          )}
          {next.note === undefined ? null : <Text style={styles.body}>{next.note}</Text>}
        </View>
      )}
      {contact === undefined ? null : (
        <View style={[styles.side, next === undefined ? undefined : styles.divided]}>
          {contact.title === undefined ? null : <Text style={styles.muted}>{contact.title}</Text>}
          {phone === undefined ? null : href === undefined ? (
            <Text style={styles.big}>{phone}</Text>
          ) : (
            <Pressable
              role="link"
              aria-label={phone}
              style={styles.link}
              onPress={() => openContactLink(href)}
            >
              <Text style={styles.big}>{phone}</Text>
            </Pressable>
          )}
          {contact.action}
        </View>
      )}
    </View>
  );
}

function HistoryEntry({
  item,
  ruled,
  moreLabel,
  lessLabel,
}: {
  readonly item: HistoryListProps["items"][number];
  readonly ruled: boolean;
  readonly moreLabel: string;
  readonly lessLabel: string;
}): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const [open, setOpen] = useState(false);
  const long = isLongText(item.text);
  return (
    <View style={[styles.entry, ruled ? styles.ruled : undefined]}>
      <View style={styles.entryIcon}>
        {item.icon === undefined ? null : <ControlSymbol name={item.icon} size={ICON_SIZE} />}
      </View>
      <View style={styles.entryText}>
        <Text style={styles.entryTitle}>{item.title}</Text>
        {item.date === undefined ? null : <Text style={styles.muted}>{item.date}</Text>}
        {item.text === "" ? null : (
          <Text style={styles.body} numberOfLines={long && !open ? FOLDED_LINES : undefined}>
            {long && !open ? foldedText(item.text) : item.text}
          </Text>
        )}
        {long ? (
          <Pressable role="button" aria-expanded={open} onPress={() => setOpen(!open)}>
            <Text style={styles.toggle}>{open ? lessLabel : moreLabel}</Text>
          </Pressable>
        ) : null}
        {item.actions}
      </View>
    </View>
  );
}

export function NativeHistoryList({
  items,
  moreLabel,
  lessLabel,
  testId,
}: HistoryListProps): ReactNode {
  return (
    <View testID={testId}>
      {items.map((item, index) => (
        <HistoryEntry
          key={item.id}
          item={item}
          ruled={index > 0}
          moreLabel={moreLabel}
          lessLabel={lessLabel}
        />
      ))}
    </View>
  );
}

// The content stays mounted while closed, as on the web, so values typed inside are kept.
export function NativeDisclosure({
  title,
  actions,
  children,
  reveal,
  testId,
}: DisclosureProps): ReactNode {
  const styles = useThemedStyles(detailStyles);
  const [open, setOpen] = useState(false);
  if (reveal === true && !open) setOpen(true);
  return (
    <View testID={testId}>
      <View style={styles.disclosureRow}>
        <Pressable
          role="button"
          aria-expanded={open}
          style={styles.header}
          onPress={() => setOpen(!open)}
        >
          <ControlSymbol name={open ? "chevron-down" : "chevron-right"} size={ICON_SIZE} />
          <Text style={styles.entryTitle}>{title}</Text>
        </Pressable>
        {open ? actions : null}
      </View>
      <View style={open ? undefined : styles.closed}>{children}</View>
    </View>
  );
}
