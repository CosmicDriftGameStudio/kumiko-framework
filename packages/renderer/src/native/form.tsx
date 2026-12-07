import { isValidElement, type ReactNode, useContext, useEffect, useMemo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { AllRequiredHintHiddenContext } from "../components/all-required-hint.tsx";
import { useTranslation } from "../i18n.tsx";
import type { FormProps, SectionProps } from "../primitives.tsx";
import { FORM_CANCEL_TEST_ID } from "./button.tsx";
import { ErrorFieldRegistryContext } from "./field-context.ts";
import { FormSubmitContext } from "./form-submit-context.ts";
import { asText, flattenChildren, isRenderedNode, useIsWideLayout } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { isSameName, ShownNamesContext } from "./redundant-titles.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { useScrollToFirstError } from "./scroll-to-first-error.ts";
import { SheetHeaderContext } from "./sheet-header-context.ts";
import { sheetMainActionOf } from "./sheet-main-action.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const SCREEN_PADDING = 16;
const GROUP_TEXT_INSET = 16;

const formStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const headingFont = fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily);
  const radii = radiusScale(colors.radius);
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    scroll: { flex: 1 },
    content: { padding: SCREEN_PADDING, paddingBottom: 32, gap: 8 },
    header: { gap: 4 },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    titleWrap: { flexShrink: 1 },
    title: { fontSize: 22, fontWeight: "600", color: colors.foreground, ...headingFont },
    // Like a group footer: small grey text lined up with the text inside the rows below.
    subtitle: {
      fontSize: 13,
      color: colors.mutedForeground,
      paddingHorizontal: GROUP_TEXT_INSET,
      ...font,
    },
    // One row of an inset group, drawn like the field groups.
    summary: {
      backgroundColor: colors.card,
      borderRadius: radii.xl + 6,
      borderWidth: 1,
      borderColor: colors.borderRow,
      paddingHorizontal: GROUP_TEXT_INSET,
      paddingVertical: 10,
      gap: 2,
    },
    summaryTitle: { fontSize: 16, color: colors.foreground, ...font },
    summarySubtitle: { fontSize: 13, color: colors.mutedForeground, ...font },
    footer: { gap: 8, paddingTop: 16 },
    footerPinned: {
      gap: 8,
      paddingHorizontal: SCREEN_PADDING,
      paddingVertical: 12,
      backgroundColor: colors.card,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderStrong,
    },
    // One row: secondary actions on the left, the primary action under the right thumb.
    footerRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
    },
    actionRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
    secondaryRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-start", gap: 8 },
    unsaved: { fontSize: 13, color: colors.mutedForeground, ...font },
    unsavedPending: { color: colors.foreground },
  });
});

function UnsavedStatus({ count }: { readonly count: number }): ReactNode {
  const styles = useThemedStyles(formStyles);
  const t = useTranslation();
  const text =
    count === 0
      ? t("kumiko.form.noUnsavedChanges")
      : count === 1
        ? t("kumiko.form.unsaved.one")
        : t("kumiko.form.unsaved.other", { count });
  return <Text style={[styles.unsaved, count > 0 && styles.unsavedPending]}>{text}</Text>;
}

function FormFooter({
  actions,
  secondaryActions,
  unsavedCount,
  pinned,
}: Pick<FormProps, "actions" | "secondaryActions" | "unsavedCount"> & {
  readonly pinned: boolean;
}): ReactNode {
  const styles = useThemedStyles(formStyles);
  const hasContent =
    isRenderedNode(actions) || isRenderedNode(secondaryActions) || unsavedCount !== undefined;
  if (!hasContent) return null;
  return (
    <View testID="form-footer" style={pinned ? styles.footerPinned : styles.footer}>
      {unsavedCount !== undefined && <UnsavedStatus count={unsavedCount} />}
      <View style={styles.footerRow}>
        <View style={styles.secondaryRow}>
          {isRenderedNode(secondaryActions) ? secondaryActions : null}
        </View>
        <View style={styles.actionRow}>{isRenderedNode(actions) ? actions : null}</View>
      </View>
    </View>
  );
}

// A sheet draws no form cancel (its header has one); a footer holding only that would stay empty.
function withoutFormCancel(node: ReactNode): ReactNode {
  const kept = flattenChildren(node).filter(
    (child) =>
      !(
        isValidElement<{ readonly testId?: string }>(child) &&
        child.props.testId === FORM_CANCEL_TEST_ID
      ),
  );
  return kept.length === 0 ? undefined : kept;
}

function FormHeader({
  title,
  subtitle,
  titleAction,
}: Pick<FormProps, "title" | "subtitle" | "titleAction">): ReactNode {
  const styles = useThemedStyles(formStyles);
  const screenTitle = useContext(ScreenTitleContext);
  // The navigation header already names the screen.
  const shownTitle =
    typeof title === "string" && screenTitle !== undefined && isSameName(title, screenTitle)
      ? undefined
      : title;
  const hasHeader =
    isRenderedNode(shownTitle) || isRenderedNode(subtitle) || isRenderedNode(titleAction);
  if (!hasHeader) return null;
  return (
    <View style={styles.header}>
      {(isRenderedNode(shownTitle) || isRenderedNode(titleAction)) && (
        <View style={styles.titleRow}>
          {isRenderedNode(shownTitle) && (
            <View role="heading" style={styles.titleWrap}>
              {asText(shownTitle, styles.title)}
            </View>
          )}
          {titleAction}
        </View>
      )}
      {isRenderedNode(subtitle) && asText(subtitle, styles.subtitle)}
    </View>
  );
}

function FormSummary({ summary }: Pick<FormProps, "summary">): ReactNode {
  const styles = useThemedStyles(formStyles);
  if (summary === undefined) return null;
  return (
    <View style={styles.summary}>
      <Text style={styles.summaryTitle}>{summary.title}</Text>
      {summary.subtitle !== undefined && (
        <Text style={styles.summarySubtitle}>{summary.subtitle}</Text>
      )}
    </View>
  );
}

function FormGaps({
  sectionNav,
  sideRail,
  sidebar,
}: Pick<FormProps, "sectionNav" | "sideRail" | "sidebar">): ReactNode {
  return (
    <>
      {sectionNav !== undefined && sectionNav.length > 0 && <ReportGap name="Form sectionNav" />}
      {isRenderedNode(sideRail) && <ReportGap name="Form sideRail" />}
      {isRenderedNode(sidebar) && <ReportGap name="Form sidebar" />}
    </>
  );
}

export function NativeForm({
  onSubmit,
  children,
  title,
  subtitle,
  actions,
  secondaryActions,
  testId,
  stickyActions,
  headerRegion,
  titleAction,
  unsavedCount,
  summary,
  topBanner,
  sectionNav,
  sideRail,
  sidebar,
  focusFirstErrorKey,
}: FormProps): ReactNode {
  const styles = useThemedStyles(formStyles);
  const { scrollRef, registry } = useScrollToFirstError(focusFirstErrorKey);
  const pinned = stickyActions === true;
  const sheetHeader = useContext(SheetHeaderContext);
  const mainAction = sheetHeader === undefined ? undefined : sheetMainActionOf(actions, onSubmit);
  const actionsInHeader = mainAction !== undefined;
  const screenName = useContext(ScreenTitleContext);
  const mainLabel = mainAction?.label;
  const shownNames = useMemo(
    () => [screenName, mainLabel].filter((name): name is string => name !== undefined),
    [screenName, mainLabel],
  );
  useEffect(() => {
    if (mainAction !== undefined) sheetHeader?.set(mainAction);
  });
  useEffect(() => {
    if (sheetHeader === undefined || !actionsInHeader) return;
    return () => sheetHeader.set(null);
  }, [actionsInHeader, sheetHeader]);
  const footer = (
    <FormFooter
      actions={actionsInHeader ? undefined : actions}
      secondaryActions={
        sheetHeader === undefined ? secondaryActions : withoutFormCancel(secondaryActions)
      }
      unsavedCount={unsavedCount}
      pinned={pinned}
    />
  );
  return (
    <FormSubmitContext value={onSubmit}>
      <ErrorFieldRegistryContext value={registry}>
        <ShownNamesContext value={shownNames}>
          <View testID={testId} style={styles.root}>
            <FormGaps sectionNav={sectionNav} sideRail={sideRail} sidebar={sidebar} />
            <ScrollView
              ref={scrollRef}
              style={styles.scroll}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              automaticallyAdjustKeyboardInsets
            >
              {headerRegion}
              <FormHeader title={title} subtitle={subtitle} titleAction={titleAction} />
              {topBanner}
              <FormSummary summary={summary} />
              <AllRequiredHintHiddenContext value>{children}</AllRequiredHintHiddenContext>
              {!pinned && footer}
            </ScrollView>
            {pinned && footer}
          </View>
        </ShownNamesContext>
      </ErrorFieldRegistryContext>
    </FormSubmitContext>
  );
}

const sectionStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const headingFont = fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily);
  const radii = radiusScale(colors.radius);
  return StyleSheet.create({
    section: { marginTop: 16, gap: 6 },
    sectionUntitled: { marginTop: 0 },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 16,
    },
    titles: { flexShrink: 1, gap: 2 },
    titleLabel: {
      fontSize: 12,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: colors.mutedForeground,
      ...headingFont,
    },
    subtitle: { fontSize: 13, color: colors.mutedForeground, ...font },
    fields: { gap: 12 },
    fieldsDestructive: {
      borderWidth: 1,
      borderColor: colors.destructive,
      borderRadius: radii.xl,
      padding: 8,
    },
    hint: { fontSize: 13, color: colors.mutedForeground, paddingHorizontal: 16, ...font },
  });
});

function SectionHint({
  hint,
  wide,
}: {
  readonly hint: SectionProps["hint"];
  readonly wide: boolean;
}): ReactNode {
  const styles = useThemedStyles(sectionStyles);
  if (hint === undefined) return null;
  const hintText = wide ? hint.text : (hint.textNarrow ?? hint.text);
  return (
    <Text testID={hint.testId} style={styles.hint}>
      {hintText}
    </Text>
  );
}

function SectionTitleRow({
  title,
  showTitle,
  subtitle,
  actions,
}: Pick<SectionProps, "title" | "subtitle" | "actions"> & {
  readonly showTitle: boolean;
}): ReactNode {
  const styles = useThemedStyles(sectionStyles);
  return (
    <View style={styles.titleRow}>
      <View style={styles.titles}>
        {showTitle && (
          <View role="heading">
            <Text style={styles.titleLabel}>{title}</Text>
          </View>
        )}
        {isRenderedNode(subtitle) && asText(subtitle, styles.subtitle)}
      </View>
      {actions}
    </View>
  );
}

export function NativeSection({
  id,
  title,
  subtitle,
  titleOnNarrow,
  children,
  actions,
  variant = "default",
  hint,
  testId,
  icon,
}: SectionProps): ReactNode {
  const styles = useThemedStyles(sectionStyles);
  const wide = useIsWideLayout();
  const shownNames = useContext(ShownNamesContext);
  const repeatsShownName =
    title !== undefined && shownNames.some((name) => isSameName(name, title));
  const showTitle = title !== undefined && !repeatsShownName && (titleOnNarrow !== false || wide);
  const hasTitleRow = showTitle || isRenderedNode(subtitle) || isRenderedNode(actions);
  const hintNode = <SectionHint hint={hint} wide={wide} />;
  return (
    <View
      nativeID={id}
      testID={testId}
      role="group"
      aria-label={title}
      style={[styles.section, hasTitleRow ? undefined : styles.sectionUntitled]}
    >
      {icon !== undefined && showTitle && <ReportGap name="Section icon" />}
      {hasTitleRow && (
        <SectionTitleRow
          title={title}
          showTitle={showTitle}
          subtitle={subtitle}
          actions={actions}
        />
      )}
      {!wide && hintNode}
      <View style={[styles.fields, variant === "destructive" && styles.fieldsDestructive]}>
        {children}
      </View>
      {wide && hintNode}
    </View>
  );
}
