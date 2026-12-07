import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatLevelValue, originOf } from "../config-cascade-origin.tsx";
import {
  badgeSourceFor,
  type CascadeDisplayLevel,
  CONFIG_SOURCE_LABEL_KEY,
  readCascade,
} from "../headless/config-cascade-levels.ts";
import { useTranslation } from "../i18n.tsx";
import type { ConfigCascadeViewProps, ConfigSourceBadgeProps } from "../primitives.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { NativeStatusBadge } from "./status-badge.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

type Source = ConfigSourceBadgeProps["source"];

const ROW_SOURCES: ReadonlySet<Source> = new Set(["user-row", "tenant-row", "system-row"]);

export function NativeConfigSourceBadge({
  source,
  screenScope,
}: ConfigSourceBadgeProps): ReactNode {
  const t = useTranslation();
  const effective = badgeSourceFor(source, screenScope);
  const tone = effective === "missing" ? "bad" : ROW_SOURCES.has(effective) ? "accent" : "muted";
  return (
    <NativeStatusBadge
      testId="config-source-badge"
      tone={tone}
      value={t(CONFIG_SOURCE_LABEL_KEY[effective])}
    />
  );
}

const cascadeStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { gap: 8 },
    originRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 12 },
    origin: { flexShrink: 1, fontSize: 13, color: colors.mutedForeground, ...font },
    originOwn: { color: colors.statusActive },
    originBad: { color: colors.statusBad },
    reset: { minHeight: 44, justifyContent: "center" },
    resetLabel: { fontSize: 15, color: colors.primary, ...font },
    group: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).lg + 4,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 16,
      minHeight: 44,
      paddingVertical: 11,
      paddingHorizontal: 16,
    },
    separated: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    level: { flexShrink: 0, maxWidth: "45%", fontSize: 15, color: colors.mutedForeground, ...font },
    value: { flex: 1, fontSize: 15, color: colors.mutedForeground, textAlign: "right", ...font },
    activeText: { color: colors.foreground, fontWeight: "600" },
    marker: { fontSize: 12, color: colors.primary, ...font },
  });
});

function LevelRow({
  display,
  ruled,
  renderValue,
}: {
  readonly display: CascadeDisplayLevel;
  readonly ruled: boolean;
  readonly renderValue: ConfigCascadeViewProps["renderValue"];
}): ReactNode {
  const styles = useThemedStyles(cascadeStyles);
  const t = useTranslation();
  const { level } = display;
  const emphasis = level.isActive ? styles.activeText : undefined;
  return (
    <View
      testID={`config-cascade-level-${display.badgeSource}`}
      style={[styles.row, ruled ? styles.separated : undefined]}
    >
      <Text style={[styles.level, emphasis]}>
        {t(CONFIG_SOURCE_LABEL_KEY[display.badgeSource])}
      </Text>
      <Text style={[styles.value, emphasis]}>
        {formatLevelValue(level.value, level.hasValue, t, renderValue)}
      </Text>
      {level.isActive ? (
        <Text style={styles.marker}>{t("kumiko.config.cascade.activeMarker")}</Text>
      ) : null}
    </View>
  );
}

export function NativeConfigCascadeView(props: ConfigCascadeViewProps): ReactNode {
  const { cascade, screenScope, onReset, qualifiedKey, renderValue, compact = false } = props;
  const styles = useThemedStyles(cascadeStyles);
  const t = useTranslation();
  if (!Array.isArray(cascade?.levels)) return null;
  const reading = readCascade(cascade.levels, screenScope);
  const origin = originOf(reading, props, t);
  const resetLabel = t(
    screenScope === "system" ? "kumiko.config.cascade.resetToApp" : "kumiko.config.cascade.resetTo",
  );
  const reset =
    reading.hasOverride &&
    !reading.isClearedOverride &&
    onReset !== undefined &&
    qualifiedKey !== undefined
      ? () => onReset(qualifiedKey, screenScope)
      : undefined;
  const toneStyle =
    origin.tone === "own" ? styles.originOwn : origin.tone === "bad" ? styles.originBad : undefined;
  return (
    <View testID="config-cascade" style={styles.root}>
      <View style={styles.originRow}>
        <Text testID="config-cascade-origin" style={[styles.origin, toneStyle]}>
          {origin.text}
        </Text>
        {reset !== undefined ? (
          <Pressable
            role="button"
            testID="config-cascade-reset"
            accessibilityLabel={resetLabel}
            onPress={reset}
            style={styles.reset}
          >
            <Text style={styles.resetLabel}>{resetLabel}</Text>
          </Pressable>
        ) : null}
      </View>
      {reading.showsLevels && !compact ? (
        <View style={styles.group}>
          {reading.displayLevels.map((display, index) => (
            <LevelRow
              key={display.level.source}
              display={display}
              ruled={index > 0}
              renderValue={renderValue}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
