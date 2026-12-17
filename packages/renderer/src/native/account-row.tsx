import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../index.ts";
import { useAccount } from "./account-context.ts";
import { type AccountSummary, accountSummaryOf } from "./account-summary.ts";
import { Group } from "./home-parts.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const ROW_AVATAR = 44;
const PAGE_AVATAR = 72;

const accountStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: {
      minHeight: 64,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    avatar: { backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
    avatarText: { color: colors.primaryForeground, fontWeight: "600", ...font },
    texts: { flex: 1 },
    title: { fontSize: 17, fontWeight: "600", color: colors.foreground, ...font },
    subtitle: { fontSize: 14, color: colors.mutedForeground, ...font },
    summary: {
      alignItems: "center",
      gap: 4,
      paddingTop: 24,
      paddingBottom: 8,
      paddingHorizontal: 16,
    },
    centered: { textAlign: "center" },
    summaryTitle: {
      fontSize: 22,
      fontWeight: "600",
      color: colors.foreground,
      textAlign: "center",
      ...font,
    },
  });
});

export function Avatar({
  initials,
  size,
}: {
  readonly initials: string;
  readonly size: number;
}): ReactNode {
  const styles = useThemedStyles(accountStyles);
  return (
    <View
      testID="account-avatar"
      style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <Text style={[styles.avatarText, { fontSize: size * 0.4 }]}>{initials}</Text>
    </View>
  );
}

function useSummary(): AccountSummary | undefined {
  const t = useTranslation();
  const account = useAccount();
  return account === undefined
    ? undefined
    : accountSummaryOf(account.user, t("kumiko.native.account"));
}

// A mail address has no spaces, so a narrow sidebar would split it mid-word; a zero-width space after "@" gives the line a clean break point.
function breakableAfterAt(text: string): string {
  return text.replace("@", "@\u200B");
}

/** The first row of the start page, like the Apple account row of the iOS settings: opens the account page. */
export function AccountRow({ onPress }: { readonly onPress: () => void }): ReactNode {
  const styles = useThemedStyles(accountStyles);
  const summary = useSummary();
  if (summary === undefined) return null;
  return (
    <Group title={undefined}>
      <Pressable
        role="button"
        testID="account-row"
        accessibilityLabel={
          summary.subtitle === undefined ? summary.title : `${summary.title}, ${summary.subtitle}`
        }
        style={styles.row}
        onPress={onPress}
      >
        <Avatar initials={summary.initials} size={ROW_AVATAR} />
        <View style={styles.texts}>
          <Text numberOfLines={1} style={styles.title}>
            {summary.title}
          </Text>
          {summary.subtitle === undefined ? null : (
            <Text numberOfLines={2} style={styles.subtitle}>
              {breakableAfterAt(summary.subtitle)}
            </Text>
          )}
        </View>
        {Platform.OS === "android" ? null : <DisclosureChevron />}
      </Pressable>
    </Group>
  );
}

/** Big avatar, name and email on top of the account page. */
export function AccountSummaryHeader(): ReactNode {
  const styles = useThemedStyles(accountStyles);
  const summary = useSummary();
  if (summary === undefined) return null;
  return (
    <View style={styles.summary}>
      <Avatar initials={summary.initials} size={PAGE_AVATAR} />
      <Text style={styles.summaryTitle}>{summary.title}</Text>
      {summary.subtitle === undefined ? null : (
        <Text style={[styles.subtitle, styles.centered]}>{summary.subtitle}</Text>
      )}
    </View>
  );
}
