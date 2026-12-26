import { type ReactNode, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { withOccurrenceKeys } from "../app/occurrence-keys.ts";
import { useTranslation } from "../i18n.tsx";
import type {
  PromoPanelAction,
  PromoPanelProps,
  SecretRevealProps,
  SecretRevealValue,
} from "../primitives-share-types.ts";
import { useAccount } from "./account-context.ts";
import { NativeButton } from "./button.tsx";
import { CopyIconButton } from "./copy-share.tsx";
import { RowRule } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { androidSectionHeading, sectionHeadingStyle } from "./section-heading.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const MASK = "••••••••";

const sharePanelStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const radius = radiusScale(colors.radius).lg + 4;
  return StyleSheet.create({
    group: { backgroundColor: colors.card, borderRadius: radius, overflow: "hidden" },
    secretRow: { gap: 4, minHeight: 44, paddingVertical: 11, paddingHorizontal: 16 },
    secretHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    toggle: { minHeight: 44, justifyContent: "center" },
    toggleLabel: { fontSize: 15, color: colors.primary, ...font },
    secretLabel: { fontSize: 13, color: colors.mutedForeground, ...font },
    secretHelp: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground, ...font },
    secretValueRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    secretValue: { flex: 1, fontFamily: "monospace", fontSize: 15, color: colors.foreground },
    promo: {
      gap: 8,
      padding: 16,
      borderRadius: radius,
      backgroundColor: colors.secondary,
      borderWidth: 1,
      borderColor: colors.borderRow,
    },
    eyebrow: {
      fontSize: 12,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: colors.primary,
      ...font,
    },
    eyebrowAndroid: androidSectionHeading(colors),
    promoTitle: { fontSize: 17, fontWeight: "600", color: colors.foreground, ...font },
    promoBody: { gap: 4 },
    promoAction: { alignSelf: "flex-start", paddingTop: 4 },
  });
});

function SecretValueRow({
  entry,
  ruled,
  copyLabel,
  copiedLabel,
  onCopied,
}: {
  readonly entry: SecretRevealValue;
  readonly ruled: boolean;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly onCopied: SecretRevealProps["onCopied"];
}): ReactNode {
  const styles = useThemedStyles(sharePanelStyles);
  const t = useTranslation();
  const [shown, setShown] = useState(false);
  const serverUrl = useAccount()?.serverUrl ?? "";
  const value = entry.open === "appUrl" ? `${serverUrl}${entry.value}` : entry.value;
  const readable = shown || entry.open !== undefined;
  const text = readable ? value : MASK;
  const toggleLabel = t(shown ? "kumiko.secretMint.hide" : "kumiko.secretMint.show");
  return (
    <View testID={`secret-reveal-${entry.label}`} style={styles.secretRow}>
      {ruled ? <RowRule /> : null}
      <View style={styles.secretHeader}>
        <Text style={styles.secretLabel}>{entry.label}</Text>
        {entry.open === undefined ? (
          <Pressable
            role="button"
            accessibilityLabel={`${toggleLabel}: ${entry.label}`}
            accessibilityState={{ expanded: shown }}
            onPress={() => setShown((current) => !current)}
            style={styles.toggle}
          >
            <Text style={styles.toggleLabel}>{toggleLabel}</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.secretValueRow}>
        <Text selectable={readable} style={styles.secretValue}>
          {text}
        </Text>
        {entry.copyable ? (
          <CopyIconButton
            text={value}
            label={`${copyLabel}: ${entry.label}`}
            copiedLabel={`${copiedLabel}: ${entry.label}`}
            onCopied={() => onCopied?.(value)}
          />
        ) : null}
      </View>
      {entry.description === undefined ? null : (
        <Text style={styles.secretHelp}>{entry.description}</Text>
      )}
    </View>
  );
}

export function NativeSecretReveal({
  values,
  copyLabel,
  copiedLabel,
  testId,
  onCopied,
}: SecretRevealProps): ReactNode {
  const styles = useThemedStyles(sharePanelStyles);
  return (
    <View testID={testId} style={styles.group}>
      {withOccurrenceKeys(values, (value) => value.label).map(({ entry, key }, index) => (
        <SecretValueRow
          key={key}
          entry={entry}
          ruled={index > 0}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
          onCopied={onCopied}
        />
      ))}
    </View>
  );
}

function openAction(action: PromoPanelAction): () => void {
  if ("onClick" in action) return action.onClick;
  return () => {
    void Linking.openURL(action.href);
  };
}

export function NativePromoPanel({
  title,
  eyebrow,
  children,
  action,
  testId,
}: PromoPanelProps): ReactNode {
  const styles = useThemedStyles(sharePanelStyles);
  return (
    <View testID={testId} style={styles.promo}>
      {eyebrow === undefined ? null : (
        <Text style={sectionHeadingStyle(styles.eyebrow, styles.eyebrowAndroid)}>{eyebrow}</Text>
      )}
      <Text role="heading" style={styles.promoTitle}>
        {title}
      </Text>
      {children === undefined ? null : <View style={styles.promoBody}>{children}</View>}
      {action === undefined ? null : (
        <View style={styles.promoAction}>
          <NativeButton
            {...(action.testId !== undefined && { testId: action.testId })}
            onClick={openAction(action)}
          >
            {action.label}
          </NativeButton>
        </View>
      )}
    </View>
  );
}
