import { type ReactNode, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type {
  PromoPanelAction,
  PromoPanelProps,
  SecretRevealProps,
  SecretRevealValue,
} from "../primitives-share-types.ts";
import { NativeButton } from "./button.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const MASK = "••••••••";

const sharePanelStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const radius = radiusScale(colors.radius).lg + 4;
  return StyleSheet.create({
    group: { backgroundColor: colors.card, borderRadius: radius, overflow: "hidden" },
    secretRow: { gap: 4, minHeight: 44, paddingVertical: 11, paddingHorizontal: 16 },
    separated: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    secretHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    toggle: { minHeight: 44, justifyContent: "center" },
    toggleLabel: { fontSize: 15, color: colors.primary, ...font },
    secretLabel: { fontSize: 13, color: colors.mutedForeground, ...font },
    secretValue: { fontFamily: "monospace", fontSize: 15, color: colors.foreground },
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
    promoTitle: { fontSize: 17, fontWeight: "600", color: colors.foreground, ...font },
    promoBody: { gap: 4 },
    promoAction: { alignSelf: "flex-start", paddingTop: 4 },
  });
});

function SecretValueRow({
  entry,
  ruled,
}: {
  readonly entry: SecretRevealValue;
  readonly ruled: boolean;
}): ReactNode {
  const styles = useThemedStyles(sharePanelStyles);
  const t = useTranslation();
  const [shown, setShown] = useState(false);
  const text = shown ? entry.value : MASK;
  const toggleLabel = t(shown ? "kumiko.secretMint.hide" : "kumiko.secretMint.show");
  return (
    <View
      testID={`secret-reveal-${entry.label}`}
      style={[styles.secretRow, ruled ? styles.separated : undefined]}
    >
      <View style={styles.secretHeader}>
        <Text style={styles.secretLabel}>{entry.label}</Text>
        <Pressable
          role="button"
          accessibilityLabel={`${toggleLabel}: ${entry.label}`}
          accessibilityState={{ expanded: shown }}
          onPress={() => setShown((current) => !current)}
          style={styles.toggle}
        >
          <Text style={styles.toggleLabel}>{toggleLabel}</Text>
        </Pressable>
      </View>
      <Text selectable={shown} style={styles.secretValue}>
        {text}
      </Text>
    </View>
  );
}

export function NativeSecretReveal({ values, testId }: SecretRevealProps): ReactNode {
  const styles = useThemedStyles(sharePanelStyles);
  return (
    <View testID={testId} style={styles.group}>
      {values.some((entry) => entry.copyable) ? <ReportGap name="SecretReveal copy" /> : null}
      {values.map((entry, index) => (
        <SecretValueRow key={entry.label} entry={entry} ruled={index > 0} />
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
      {eyebrow === undefined ? null : <Text style={styles.eyebrow}>{eyebrow}</Text>}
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
