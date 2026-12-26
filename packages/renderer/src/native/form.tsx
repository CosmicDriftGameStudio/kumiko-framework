import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type HostInstance, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { FormDockContext } from "../app/action-form-preview.tsx";
import { AllRequiredHintHiddenContext } from "../components/all-required-hint.tsx";
import { GroupedSelectionViewContext } from "../components/multi-select-grouped.tsx";
import { useTranslation } from "../i18n.tsx";
import { useInsideDrawer } from "../inside-drawer.ts";
import type { FormProps, SectionProps } from "../primitives.tsx";
import { FLOATED_LABEL_OVERHANG } from "./android-outlined-field.tsx";
import { EmbeddedRowsContext } from "./embedded-rows-context.ts";
import { fieldCardShape } from "./field-box-styles.ts";
import { ErrorFieldRegistryContext, FieldPresenceContext } from "./field-context.ts";
import { FormActionRows } from "./form-action-rows.tsx";
import { useFormBarPlacement } from "./form-bar-placement.ts";
import { DockArea, DockSlotContext, HandedUpDock, SheetDockContext } from "./form-dock.tsx";
import { FormLeaveGuard } from "./form-leave-guard.tsx";
import { FormSubmitContext } from "./form-submit-context.ts";
import { FieldScrollContext } from "./keyboard-reveal.ts";
import { asText, isRenderedNode, useIsWideLayout } from "./layout-helpers.tsx";
import { NativeGroupedSelection } from "./multi-select-grouped.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { isSameName, ShownNamesContext } from "./redundant-titles.ts";
import { useRememberedScroll } from "./remembered-scroll.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { useScrollToFirstError } from "./scroll-to-first-error.ts";
import {
  androidSectionHeading,
  iosSectionHeading,
  sectionHeadingStyle,
} from "./section-heading.ts";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const SCREEN_PADDING = 16;
const GROUP_TEXT_INSET = 16;

const CONTENT_GAP = 8;
// On Android the floated label of an outlined field reaches up into this gap.
const FIELD_GAP = Platform.OS === "android" ? 14 : 6;

const formStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const headingFont = fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily);
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    scroll: { flex: 1 },
    pinnedError: { flexGrow: 0, maxHeight: "40%" },
    pinnedErrorContent: { gap: 8 },
    content: { padding: SCREEN_PADDING, paddingBottom: 32, gap: CONTENT_GAP },
    contentInSheet: {
      padding: 0,
      paddingTop: Platform.OS === "android" ? FLOATED_LABEL_OVERHANG : 0,
    },
    header: { gap: 4 },
    footnote: { marginTop: -4 },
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
      ...fieldCardShape(colors),
      paddingHorizontal: GROUP_TEXT_INSET,
      paddingVertical: 10,
      gap: 2,
      marginBottom: Math.max(0, FIELD_GAP - CONTENT_GAP),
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
  savesItself,
}: Pick<FormProps, "actions" | "secondaryActions" | "unsavedCount"> & {
  readonly pinned: boolean;
  /** The form has no action of its own: there is nothing that could stay unsaved. */
  readonly savesItself: boolean;
}): ReactNode {
  const styles = useThemedStyles(formStyles);
  const showsStatus = unsavedCount !== undefined && (unsavedCount > 0 || !savesItself);
  const hasContent = isRenderedNode(actions) || isRenderedNode(secondaryActions) || showsStatus;
  if (!hasContent) return null;
  return (
    <View testID="form-footer" style={pinned ? styles.footerPinned : styles.footer}>
      {showsStatus && <UnsavedStatus count={unsavedCount} />}
      <View style={styles.footerRow}>
        <View style={styles.secondaryRow}>
          {isRenderedNode(secondaryActions) ? secondaryActions : null}
        </View>
        <View style={styles.actionRow}>{isRenderedNode(actions) ? actions : null}</View>
      </View>
    </View>
  );
}

// The explanation sits under the fields like the footnote of a system settings group, not above them.
function FormFootnote({ subtitle }: Pick<FormProps, "subtitle">): ReactNode {
  const styles = useThemedStyles(formStyles);
  if (!isRenderedNode(subtitle)) return null;
  return <View style={styles.footnote}>{asText(subtitle, styles.subtitle)}</View>;
}

function FormHeader({ title, titleAction }: Pick<FormProps, "title" | "titleAction">): ReactNode {
  const styles = useThemedStyles(formStyles);
  const screenTitle = useContext(ScreenTitleContext);
  const namedBySheet = useInsideDrawer() && screenTitle !== undefined && screenTitle !== "";
  // The navigation header already names the screen.
  const shownTitle =
    namedBySheet ||
    (typeof title === "string" && screenTitle !== undefined && isSameName(title, screenTitle))
      ? undefined
      : title;
  const hasHeader = isRenderedNode(shownTitle) || isRenderedNode(titleAction);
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

// `sectionNav` is left out on purpose: system forms have no jump list, their sections scroll.
function FormGaps({ sideRail }: Pick<FormProps, "sideRail">): ReactNode {
  return isRenderedNode(sideRail) ? <ReportGap name="Form sideRail" /> : null;
}

// A page with its own large heading needs no second name in the bar.
function useHeadingAsScreenName(
  ownsPage: boolean,
  title: FormProps["title"],
  screenName: string | undefined,
): void {
  const replaces =
    ownsPage &&
    typeof title === "string" &&
    screenName !== undefined &&
    screenName !== "" &&
    !isSameName(title, screenName);
  const setBarTitle = useContext(ScreenHeaderContext)?.setTitle;
  useEffect(() => {
    if (!replaces || screenName === undefined) return;
    setBarTitle?.("");
    return () => setBarTitle?.(screenName);
  }, [replaces, screenName, setBarTitle]);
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
  hasUnsavedChanges,
  summary,
  errorBanner,
  liveNotice,
  sideRail,
  sidebar,
  focusFirstErrorKey,
}: FormProps): ReactNode {
  const styles = useThemedStyles(formStyles);
  const hasErrorBanner = isRenderedNode(errorBanner);
  const { scrollRef, registry, onPinnedBannerLayout } = useScrollToFirstError(
    focusFirstErrorKey,
    hasErrorBanner,
  );
  const rememberedScroll = useRememberedScroll(scrollRef);
  const pinned = stickyActions === true;
  const [docked, setDocked] = useState<ReactNode>(null);
  // A form without a field shows its docked hint at the top; at the foot it would hang under an empty page.
  const [fieldCount, setFieldCount] = useState(0);
  const reportField = useCallback(() => {
    setFieldCount((count) => count + 1);
    return () => setFieldCount((count) => count - 1);
  }, []);
  const hasFields = fieldCount > 0;
  // A sheet scrolls the form and brings its own margins, so the dock stands below that sheet's content.
  const setSheetDocked = useContext(SheetDockContext);
  const sheetScroll = useContext(FieldScrollContext);
  const page = useRef<HostInstance>(null);
  const ownScroll = useMemo(() => ({ scroll: rememberedScroll.ref, page }), [rememberedScroll.ref]);
  const placement = useFormBarPlacement({
    actions,
    secondaryActions,
    unsavedCount,
    hasUnsavedChanges,
    onSubmit,
  });
  const { mainAction, sideActionRows } = placement;
  const screenName = useContext(ScreenTitleContext);
  useHeadingAsScreenName(placement.onPage && mainAction !== undefined, title, screenName);
  const mainLabel = mainAction?.label;
  const shownNames = useMemo(
    () => [screenName, mainLabel].filter((name): name is string => name !== undefined),
    [screenName, mainLabel],
  );
  const footer = (
    <FormFooter
      actions={placement.footerActions}
      secondaryActions={placement.footerSecondaryActions}
      unsavedCount={placement.footerUnsavedCount}
      pinned={pinned}
      savesItself={!isRenderedNode(actions) && !isRenderedNode(secondaryActions)}
    />
  );
  const pinnedError = pinned && hasErrorBanner && (
    <ScrollView
      style={styles.pinnedError}
      contentContainerStyle={styles.pinnedErrorContent}
      onLayout={onPinnedBannerLayout}
    >
      {errorBanner}
    </ScrollView>
  );
  return (
    <FormSubmitContext value={onSubmit}>
      <ErrorFieldRegistryContext value={registry}>
        <ShownNamesContext value={shownNames}>
          <View ref={page} testID={testId} style={styles.root}>
            {placement.guardsLeave && (
              <FormLeaveGuard dirty={placement.dirty} submit={mainAction} />
            )}
            <FormGaps sideRail={sideRail} />
            {Platform.OS !== "android" && pinnedError}
            {!(pinned && Platform.OS === "android") && liveNotice}
            <ScrollView
              {...rememberedScroll}
              style={styles.scroll}
              contentContainerStyle={[styles.content, setSheetDocked && styles.contentInSheet]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              automaticallyAdjustKeyboardInsets
            >
              <EmbeddedRowsContext value>
                {headerRegion}
                <FormHeader title={title} titleAction={titleAction} />
                <FormSummary summary={summary} />
                {hasFields ? null : docked}
                <FieldScrollContext value={setSheetDocked ? sheetScroll : ownScroll}>
                  <FieldPresenceContext value={reportField}>
                    <DockSlotContext value={hasFields ? (setSheetDocked ?? setDocked) : setDocked}>
                      <FormDockContext value={HandedUpDock}>
                        <GroupedSelectionViewContext value={NativeGroupedSelection}>
                          <AllRequiredHintHiddenContext value>
                            {children}
                          </AllRequiredHintHiddenContext>
                        </GroupedSelectionViewContext>
                      </FormDockContext>
                    </DockSlotContext>
                  </FieldPresenceContext>
                </FieldScrollContext>
                {isRenderedNode(sidebar) && <View testID="form-sidebar">{sidebar}</View>}
                <FormFootnote subtitle={subtitle} />
                {sideActionRows !== undefined && <FormActionRows rows={sideActionRows} />}
                {!pinned && errorBanner}
                {!pinned && footer}
              </EmbeddedRowsContext>
            </ScrollView>
            <DockArea>{hasFields ? docked : null}</DockArea>
            {pinned && Platform.OS === "android" && liveNotice}
            {Platform.OS === "android" && pinnedError}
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
    // On Android the label of an outlined field sits on its frame and reaches up towards the heading.
    section: { marginTop: 16, gap: FIELD_GAP },
    sectionUntitled: { marginTop: 0 },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 16,
    },
    titles: { flexShrink: 1, gap: 2 },
    heading: { flexDirection: "row", alignItems: "center", gap: 6 },
    titleLabel: {
      ...iosSectionHeading(colors),
      ...headingFont,
    },
    // On Android a section heads its fields: larger than a field's own heading and on the same edge.
    titleLabelAndroid: { ...androidSectionHeading(colors), fontSize: 20, fontWeight: "700" },
    flushAndroid: { paddingHorizontal: 0 },
    subtitle: { fontSize: 13, color: colors.mutedForeground, ...font },
    fields: { gap: Platform.OS === "android" ? 16 : 12 },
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
    <Text testID={hint.testId} style={sectionHeadingStyle(styles.hint, styles.flushAndroid)}>
      {hintText}
    </Text>
  );
}

function SectionTitleRow({
  title,
  showTitle,
  icon,
  subtitle,
  actions,
}: Pick<SectionProps, "title" | "subtitle" | "actions" | "icon"> & {
  readonly showTitle: boolean;
}): ReactNode {
  const styles = useThemedStyles(sectionStyles);
  // The system's group headers are words only.
  const system = isSystemLook(useNativeTheme());
  const showIcon = icon !== undefined && !system;
  return (
    <View style={sectionHeadingStyle(styles.titleRow, styles.flushAndroid)}>
      <View style={styles.titles}>
        {showTitle && (
          <View role="heading" style={styles.heading}>
            {showIcon && icon !== undefined && <ControlSymbol name={icon} size={14} />}
            <Text style={sectionHeadingStyle(styles.titleLabel, styles.titleLabelAndroid)}>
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
      {hasTitleRow && (
        <SectionTitleRow
          title={title}
          showTitle={showTitle}
          icon={icon}
          subtitle={subtitle}
          actions={actions}
        />
      )}
      <View style={[styles.fields, variant === "destructive" && styles.fieldsDestructive]}>
        {children}
      </View>
      {hintNode}
    </View>
  );
}
