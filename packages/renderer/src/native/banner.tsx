import { type ReactNode, useId } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { BannerProps } from "../primitives.tsx";
import { asText } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { useErrorRegistration } from "./scroll-to-first-error.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

const bannerStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    outer: { padding: 16 },
    band: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 12,
      borderRadius: radiusScale(colors.radius).lg + 4,
      paddingVertical: 12,
      paddingHorizontal: 14,
    },
    compact: { gap: 8, paddingVertical: 8, paddingHorizontal: 10 },
    text: { flex: 1, flexBasis: 160, gap: 2 },
    title: { fontSize: 15, fontWeight: "600", ...font },
    body: { fontSize: 14, color: colors.foreground, ...font },
    strong: { fontWeight: "600" },
    actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
    actionsBelow: { flexBasis: "100%" },
  });
});

function Parts({ parts }: { readonly parts: NonNullable<BannerProps["parts"]> }): ReactNode {
  const styles = useThemedStyles(bannerStyles);
  // Parts are a static ordered list; the occurrence counter keeps repeated texts (separators) unique.
  const seen = new Map<string, number>();
  return (
    <Text style={styles.body}>
      {parts.map((part) => {
        const base = `${part.strong === true ? "strong" : "plain"}:${part.text}`;
        const occurrence = seen.get(base) ?? 0;
        seen.set(base, occurrence + 1);
        return (
          <Text
            key={`${base}:${occurrence}`}
            style={part.strong === true ? styles.strong : undefined}
          >
            {part.text}
          </Text>
        );
      })}
    </Text>
  );
}

type BannerTextProps = Pick<
  BannerProps,
  "title" | "narrowTitle" | "narrowText" | "titleTestId" | "children" | "parts" | "inline"
> & { readonly titleColor: string };

function BannerText({
  title: fullTitle,
  narrowTitle,
  narrowText,
  titleTestId,
  titleColor,
  children,
  parts,
  inline,
}: BannerTextProps): ReactNode {
  const styles = useThemedStyles(bannerStyles);
  // A native app is always the phone layout, so the narrow wording always applies.
  const title = narrowTitle ?? fullTitle;
  const showsNarrowText = narrowText !== undefined;
  const dropsText = inline === true && !showsNarrowText;
  const text = showsNarrowText ? narrowText : children;
  return (
    <View style={styles.text}>
      {title === undefined
        ? null
        : asText(title, [styles.title, { color: titleColor }], titleTestId)}
      {dropsText || text === undefined ? null : asText(text, styles.body)}
      {dropsText || showsNarrowText || parts === undefined ? null : <Parts parts={parts} />}
    </View>
  );
}

function BannerActions({
  actions,
  below,
}: {
  readonly actions: ReactNode;
  readonly below: boolean;
}): ReactNode {
  const styles = useThemedStyles(bannerStyles);
  return <View style={[styles.actions, below ? styles.actionsBelow : undefined]}>{actions}</View>;
}

export function NativeBanner({
  variant = "info",
  density = "default",
  icon,
  busy = false,
  inline = false,
  title: fullTitle,
  narrowTitle,
  narrowText,
  titleTestId,
  children,
  parts,
  actions,
  actionsPlacement = "end",
  padded,
  testId,
  id,
  live,
}: BannerProps): ReactNode {
  const styles = useThemedStyles(bannerStyles);
  const look = toneColors(useNativeTheme(), variant);
  const compact = density === "compact";
  const actionsBelow = actionsPlacement === "below" && !compact && actions !== undefined;
  const errorRef = useErrorRegistration(useId(), variant === "error", "banner");
  const banner = (
    <View
      ref={errorRef}
      role={variant === "error" ? "alert" : undefined}
      aria-live={live}
      nativeID={id}
      testID={testId}
      style={[styles.band, compact ? styles.compact : undefined, { backgroundColor: look.surface }]}
    >
      {icon === undefined ? null : <ReportGap name="Banner icon" />}
      {busy ? <ActivityIndicator size="small" color={look.text} /> : null}
      <BannerText
        title={fullTitle}
        narrowTitle={narrowTitle}
        narrowText={narrowText}
        titleTestId={titleTestId}
        titleColor={look.text}
        parts={parts}
        inline={inline}
      >
        {children}
      </BannerText>
      {actions === undefined ? null : <BannerActions actions={actions} below={actionsBelow} />}
    </View>
  );
  return padded === true ? <View style={styles.outer}>{banner}</View> : banner;
}
