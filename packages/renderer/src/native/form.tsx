import { type ReactNode, type RefObject, useContext, useEffect, useRef } from "react";
import { type HostInstance, ScrollView, StyleSheet, Text, View } from "react-native";
import { fieldIssueText } from "../field-issue-text.ts";
import { useTranslation } from "../i18n.tsx";
import type { FieldProps, FormProps, SectionProps } from "../primitives.tsx";
import { ErrorFieldRegistryContext, FieldLabelContext } from "./field-context.ts";
import { FormSubmitContext } from "./form-submit-context.ts";
import { GroupedRowsContext } from "./grid.tsx";
import { asText, isRenderedNode, useIsWideLayout } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { useScrollToFirstError } from "./scroll-to-first-error.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

const SCREEN_PADDING = 16;

const formStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const headingFont = fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily);
  const radii = radiusScale(colors.radius);
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    scroll: { flex: 1 },
    content: { padding: SCREEN_PADDING, paddingBottom: 32, gap: 8 },
    header: { gap: 4, paddingBottom: 8 },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    titleWrap: { flexShrink: 1 },
    title: { fontSize: 22, fontWeight: "600", color: colors.foreground, ...headingFont },
    subtitle: { fontSize: 14, color: colors.mutedForeground, ...font },
    summary: {
      backgroundColor: colors.card,
      borderRadius: radii.lg,
      padding: 12,
      gap: 2,
    },
    summaryTitle: { fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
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
    <View style={pinned ? styles.footerPinned : styles.footer}>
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

function FormHeader({
  title,
  subtitle,
  titleAction,
}: Pick<FormProps, "title" | "subtitle" | "titleAction">): ReactNode {
  const styles = useThemedStyles(formStyles);
  const screenTitle = useContext(ScreenTitleContext);
  // The navigation header already names the screen.
  const shownTitle = typeof title === "string" && title === screenTitle ? undefined : title;
  const hasHeader =
    isRenderedNode(shownTitle) || isRenderedNode(subtitle) || isRenderedNode(titleAction);
  if (!hasHeader) return null;
  return (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        {isRenderedNode(shownTitle) && (
          <View role="heading" style={styles.titleWrap}>
            {asText(shownTitle, styles.title)}
          </View>
        )}
        {titleAction}
      </View>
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
      {summary.subtitle !== undefined && <Text style={styles.subtitle}>{summary.subtitle}</Text>}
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
  const footer = (
    <FormFooter
      actions={actions}
      secondaryActions={secondaryActions}
      unsavedCount={unsavedCount}
      pinned={pinned}
    />
  );
  return (
    <FormSubmitContext value={onSubmit}>
      <ErrorFieldRegistryContext value={registry}>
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
            {children}
            {!pinned && footer}
          </ScrollView>
          {pinned && footer}
        </View>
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
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 16,
    },
    titles: { flexShrink: 1, gap: 2 },
    titleHeading: { fontSize: 14, fontWeight: "600", color: colors.foreground, ...headingFont },
    titleLabel: {
      fontSize: 12,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: colors.mutedForeground,
      ...headingFont,
    },
    subtitle: { fontSize: 13, color: colors.mutedForeground, ...font },
    group: {
      backgroundColor: colors.card,
      borderRadius: radii.xl,
      overflow: "hidden",
    },
    groupDestructive: { borderWidth: 1, borderColor: colors.destructive },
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
  titleStyle,
}: Pick<SectionProps, "title" | "subtitle" | "actions"> & {
  readonly showTitle: boolean;
  readonly titleStyle: NonNullable<SectionProps["titleStyle"]>;
}): ReactNode {
  const styles = useThemedStyles(sectionStyles);
  return (
    <View style={styles.titleRow}>
      <View style={styles.titles}>
        {showTitle && (
          <View role="heading">
            <Text style={titleStyle === "label" ? styles.titleLabel : styles.titleHeading}>
              {title}
            </Text>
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
  titleStyle = "heading",
  hint,
  testId,
  icon,
}: SectionProps): ReactNode {
  const styles = useThemedStyles(sectionStyles);
  const wide = useIsWideLayout();
  const showTitle = title !== undefined && (titleOnNarrow !== false || wide);
  const hasTitleRow = showTitle || isRenderedNode(subtitle) || isRenderedNode(actions);
  const hintNode = <SectionHint hint={hint} wide={wide} />;
  return (
    <View nativeID={id} testID={testId} role="group" aria-label={title} style={styles.section}>
      {icon !== undefined && showTitle && <ReportGap name="Section icon" />}
      {hasTitleRow && (
        <SectionTitleRow
          title={title}
          showTitle={showTitle}
          subtitle={subtitle}
          actions={actions}
          titleStyle={titleStyle}
        />
      )}
      {!wide && hintNode}
      <GroupedRowsContext value>
        <View style={[styles.group, variant === "destructive" && styles.groupDestructive]}>
          {children}
        </View>
      </GroupedRowsContext>
      {wide && hintNode}
    </View>
  );
}

const fieldStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
    accent: { borderLeftWidth: 2, borderLeftColor: colors.primary },
    inlineRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    inlineText: { flex: 1, gap: 4 },
    labelRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
    label: { fontSize: 13, color: colors.foreground, ...font },
    labelError: { color: colors.destructive },
    required: { fontSize: 13, color: colors.destructive, ...font },
    changed: { fontSize: 12, color: colors.statusActive, ...font },
    description: { fontSize: 13, color: colors.mutedForeground, ...font },
    error: { fontSize: 12, color: colors.destructive, ...font },
    errors: { gap: 2 },
    statusPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, marginLeft: "auto" },
    statusText: { fontSize: 12, fontWeight: "500", ...font },
  });
});

function FieldErrors({
  id,
  testId,
  issues,
}: Pick<FieldProps, "id" | "testId"> & {
  readonly issues: NonNullable<FieldProps["issues"]>;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const t = useTranslation();
  return (
    <View
      nativeID={`${id}-error`}
      testID={testId !== undefined ? `${testId}-errors` : undefined}
      role="alert"
      style={styles.errors}
    >
      {issues.map((issue) => (
        <Text key={`${issue.path}:${issue.code}`} style={styles.error}>
          {fieldIssueText(t, issue)}
        </Text>
      ))}
    </View>
  );
}

function FieldStatusPill({
  status,
  testId,
}: {
  readonly status: NonNullable<FieldProps["status"]>;
  readonly testId: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const look = toneColors(useNativeTheme(), status.tone);
  return (
    <View
      testID={status.testId ?? (testId !== undefined ? `${testId}-status` : undefined)}
      style={[styles.statusPill, { backgroundColor: look.surface }]}
    >
      <Text style={[styles.statusText, { color: look.text }]}>{status.label}</Text>
    </View>
  );
}

function FieldLabelRow({
  id,
  label,
  required,
  hasError,
  labelAppendix,
  status,
  changed,
  testId,
}: Pick<FieldProps, "id" | "label" | "required" | "labelAppendix" | "status" | "changed"> & {
  readonly hasError: boolean;
  readonly testId: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const t = useTranslation();
  return (
    <View style={styles.labelRow}>
      <Text nativeID={`${id}-label`} style={[styles.label, hasError && styles.labelError]}>
        {label}
      </Text>
      {required === true && <Text style={styles.required}>*</Text>}
      {changed === true && (
        <Text
          testID={testId !== undefined ? `${testId}-changed` : undefined}
          style={styles.changed}
        >
          {t("kumiko.form.changed")}
        </Text>
      )}
      {labelAppendix}
      {status !== undefined && <FieldStatusPill status={status} testId={testId} />}
    </View>
  );
}

export function NativeField({
  id,
  label,
  required,
  issues,
  labelAppendix,
  fieldAppendix,
  appendixPlacement = "above-control",
  description,
  status,
  children,
  layout = "stacked",
  accent,
  hideLabel,
  changed,
  testId,
}: FieldProps): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const hasError = issues !== undefined && issues.length > 0;
  const labelId = `${id}-label`;
  const labelElement =
    hideLabel === true ? null : (
      <FieldLabelRow
        id={id}
        label={label}
        required={required}
        hasError={hasError}
        labelAppendix={labelAppendix}
        status={status}
        changed={changed}
        testId={testId}
      />
    );
  const descriptionElement = isRenderedNode(description)
    ? asText(description, styles.description)
    : null;
  const errorsElement = hasError ? <FieldErrors id={id} testId={testId} issues={issues} /> : null;
  const labelProps =
    hideLabel === true
      ? ({ "aria-label": label } as const)
      : ({ "aria-labelledby": labelId } as const);
  const appendixAbove = appendixPlacement === "above-control" ? fieldAppendix : null;
  const appendixBelow = appendixPlacement === "below-control" ? fieldAppendix : null;
  const groupRef = useErrorRegistration(id, hasError);

  if (layout === "inline") {
    return (
      <FieldLabelContext value={label}>
        <View
          ref={groupRef}
          testID={testId}
          role="group"
          {...labelProps}
          style={[styles.row, styles.inlineRow]}
        >
          <View style={styles.inlineText}>
            {labelElement}
            {descriptionElement}
            {errorsElement}
          </View>
          {children}
        </View>
      </FieldLabelContext>
    );
  }

  return (
    <FieldLabelContext value={label}>
      <View
        ref={groupRef}
        testID={testId}
        role="group"
        {...labelProps}
        style={[styles.row, layout === "row" && accent === true && styles.accent]}
      >
        {labelElement}
        {descriptionElement}
        {appendixAbove}
        {children}
        {appendixBelow}
        {errorsElement}
      </View>
    </FieldLabelContext>
  );
}

function useErrorRegistration(id: string, hasError: boolean): RefObject<HostInstance | null> {
  const ref = useRef<HostInstance | null>(null);
  const registry = useContext(ErrorFieldRegistryContext);
  useEffect(() => {
    if (!hasError || registry === undefined) return;
    registry.add(id, ref);
    return () => registry.remove(id);
  }, [id, hasError, registry]);
  return ref;
}
