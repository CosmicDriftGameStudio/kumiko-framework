import { type ReactNode, useContext } from "react";
import { StyleSheet, View } from "react-native";
import type { CardProps } from "../primitives.tsx";
import { InlineRowsContext, RelatedCardContext } from "./embedded-rows-context.ts";
import { asText, isRenderedNode, useIsWideLayout } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import {
  androidSectionHeading,
  iosSectionHeading,
  sectionHeadingStyle,
} from "./section-heading.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const CARD_PADDING = 16;

const cardStyles = createThemedStyles((colors) => {
  const radii = radiusScale(colors.radius);
  const font = fontFamilyStyle(colors.fontFamily);
  const headingFont = fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily);
  return StyleSheet.create({
    surface: { overflow: "hidden" },
    framed: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.borderRow,
    },
    radiusLg: { borderRadius: radii.lg },
    radiusXl: { borderRadius: radii.xl },
    fill: { flexShrink: 1, minHeight: 0 },
    body: { flexGrow: 1 },
    bodyFill: { flexShrink: 1, minHeight: 0 },
    padded: { padding: CARD_PADDING },
    paddedUnderHeader: { paddingHorizontal: CARD_PADDING, paddingBottom: CARD_PADDING },
    screenBody: { padding: CARD_PADDING, gap: 24 },
    header: {
      paddingHorizontal: CARD_PADDING,
      paddingTop: CARD_PADDING,
      paddingBottom: 12,
      gap: 12,
    },
    headerFlush: { paddingHorizontal: 0, paddingTop: 4, paddingBottom: 8 },
    headerInline: { paddingTop: 14, paddingBottom: 0 },
    titleRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    titleRowInline: { alignItems: "baseline", flexWrap: "wrap", justifyContent: "flex-start" },
    titles: { flexShrink: 1, gap: 4 },
    titleHeading: { fontSize: 16, fontWeight: "600", color: colors.foreground, ...headingFont },
    titleLabel: {
      ...iosSectionHeading(colors),
      ...headingFont,
    },
    titleLabelAndroid: androidSectionHeading(colors),
    subtitle: { fontSize: 14, color: colors.mutedForeground, ...font },
    footer: {
      flexDirection: "row",
      justifyContent: "flex-end",
      alignItems: "center",
      paddingVertical: 12,
      gap: 8,
    },
    footerInset: { paddingHorizontal: CARD_PADDING },
    footerBordered: {
      borderTopWidth: 1,
      borderTopColor: colors.borderRow,
      backgroundColor: colors.secondary,
    },
  });
});

type CardOptions = NonNullable<CardProps["options"]>;
type CardSlots = NonNullable<CardProps["slots"]>;

function DefaultCardHeader({
  slots,
  options,
  showTitle,
}: {
  readonly slots: CardSlots;
  readonly options: CardOptions | undefined;
  readonly showTitle: boolean;
}): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const { title, subtitle, headerActions, headerContent } = slots;
  const inline = options?.headerLayout === "inline";
  const hasTitleRow = showTitle || subtitle !== undefined || headerActions !== undefined;
  const titleStyle =
    options?.titleStyle === "label"
      ? sectionHeadingStyle(styles.titleLabel, styles.titleLabelAndroid)
      : styles.titleHeading;
  return (
    <View
      style={[
        styles.header,
        options?.headerPadding === "flush" && styles.headerFlush,
        inline && styles.headerInline,
      ]}
    >
      {options?.titleIcon !== undefined && showTitle && <ReportGap name="Card titleIcon" />}
      {hasTitleRow && (
        <View style={[styles.titleRow, inline && styles.titleRowInline]}>
          <View style={styles.titles}>
            {showTitle && <View accessibilityRole="header">{asText(title, titleStyle)}</View>}
            {subtitle !== undefined && asText(subtitle, styles.subtitle)}
          </View>
          {headerActions}
        </View>
      )}
      {headerContent}
    </View>
  );
}

function CardFooter({
  options,
  children,
}: {
  readonly options: CardOptions | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(cardStyles);
  return (
    <View
      style={[
        styles.footer,
        options?.footerInset !== false && styles.footerInset,
        options?.footerBordered !== false && styles.footerBordered,
      ]}
    >
      {children}
    </View>
  );
}

function CardBody({
  options,
  hasHeader,
  children,
}: {
  readonly options: CardOptions | undefined;
  readonly hasHeader: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const screenBody = options?.screenBody ?? false;
  const padded = screenBody ? false : (options?.padded ?? true);
  return (
    <View
      style={[
        styles.body,
        screenBody && styles.screenBody,
        padded && (hasHeader ? styles.paddedUnderHeader : styles.padded),
        options?.fillHeight === true && styles.bodyFill,
      ]}
    >
      {children}
    </View>
  );
}

function hasDefaultHeaderContent(slots: CardSlots, showTitle: boolean): boolean {
  return (
    showTitle ||
    slots.subtitle !== undefined ||
    slots.headerActions !== undefined ||
    slots.headerContent !== undefined
  );
}

export function NativeCard({ slots, options, children, testId }: CardProps): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const wide = useIsWideLayout();
  // The detail page draws the heading of its related card itself.
  const inRelatedCard = useContext(RelatedCardContext);
  const framed = options?.screenBody === true ? false : (options?.framed ?? true);
  const slotted = slots ?? {};
  const showTitle =
    !inRelatedCard && slotted.title !== undefined && (options?.titleOnNarrow !== false || wide);
  const inlineRows = useContext(InlineRowsContext);
  const header = inlineRows
    ? null
    : (slotted.header ??
      (hasDefaultHeaderContent(slotted, showTitle) ? (
        <DefaultCardHeader slots={slotted} options={options} showTitle={showTitle} />
      ) : null));

  return (
    <View
      testID={testId}
      style={[
        styles.surface,
        framed && styles.framed,
        framed && (options?.radius === "lg" ? styles.radiusLg : styles.radiusXl),
        options?.fillHeight === true && styles.fill,
      ]}
    >
      {header}
      {isRenderedNode(children) && (
        <CardBody options={options} hasHeader={isRenderedNode(header)}>
          {children}
        </CardBody>
      )}
      {isRenderedNode(slotted.footer) && (
        <CardFooter options={options}>{slotted.footer}</CardFooter>
      )}
    </View>
  );
}
