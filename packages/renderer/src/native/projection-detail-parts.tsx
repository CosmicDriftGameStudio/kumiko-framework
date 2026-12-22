import { isFormatSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { Fragment, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { FeatureSchema } from "../app/feature-schema.ts";
import type { NavApi } from "../app/nav.tsx";
import { metricLabel } from "../app/projection-detail-header.tsx";
import {
  formatOrRaw,
  headerSecondaryStatusTone,
  headerStatusTone,
  resolveHeaderSecondaryStatusText,
  resolveHeaderStatusText,
} from "../app/projection-detail-header-model.ts";
import { buildSubtitleParts, type SubtitlePartView } from "../app/projection-detail-navigation.ts";
import type { ProjectionDetailScreenWithTarget } from "../app/projection-detail-states.tsx";
import type { ReturnHost } from "../app/return-to.tsx";
import { resolveRecordTitle } from "../components/render-edit-helpers.tsx";
import { readOnlyDisplayText } from "../components/render-field-read-only.tsx";
import { useReferenceParts } from "../components/render-field-reference.tsx";
import { fileIdsOf } from "../file-ids-of.ts";
import {
  applyFormatSpec,
  type EditFieldViewModel,
  EMPTY_VALUE_PLACEHOLDER,
  isEmptyCellValue,
  type Translate,
} from "../headless/index.ts";
import { deriveNativeFileDisplay } from "../headless/view-model/list-file-display.ts";
import { useTranslation } from "../i18n.tsx";
import type { SectionProps } from "../primitives.tsx";
import { fieldContactHref, formattedPhoneHref, openContactLink } from "./contact-link.ts";
import { FileFieldRow, ImageFieldRow } from "./detail-field-row.tsx";
import { RuledRows } from "./layout-helpers.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { detailStyles } from "./row-detail.tsx";
import {
  androidSectionHeading,
  brandSectionHeading,
  iosSectionHeading,
  sectionHeadingStyle,
} from "./section-heading.ts";
import { NativeStatusBadge } from "./status-badge.tsx";
import { NativeCell, NativeGroup } from "./system-cells.tsx";
import { isSystemLook } from "./system-look.ts";
import { DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { isExceptionTone } from "./tone-colors.ts";
import { toneFill } from "./tone-fill.ts";

const partStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    // Android's bar is a surface of its own without a large title under it, so the badge needs the gap to it.
    header: { marginHorizontal: 20, marginTop: Platform.OS === "android" ? 16 : 4, gap: 8 },
    badges: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    statusLine: { flexDirection: "row", alignItems: "center", gap: 6 },
    statusDot: { width: 8, height: 8, borderRadius: 4 },
    subtitle: { fontSize: 15, color: colors.mutedForeground, ...font },
    subtitleLink: { color: colors.primary },
    screenDescription: {
      marginHorizontal: 20,
      marginTop: 4,
      fontSize: 16,
      color: colors.mutedForeground,
      ...font,
    },
    footnote: {
      marginHorizontal: 32,
      marginTop: 8,
      fontSize: 13,
      color: colors.mutedForeground,
      ...font,
    },
    groupTitle: {
      marginHorizontal: 32,
      marginTop: 20,
      marginBottom: -12,
      ...iosSectionHeading(colors),
      ...font,
    },
    groupTitleAndroid: androidSectionHeading(colors),
    groupTitleBrand: brandSectionHeading(colors, {
      marginHorizontal: 20,
      marginTop: 24,
      marginBottom: -8,
    }),
    // Inside a card the rows follow without the gap between cards, on their own inset.
    groupTitleInCard: {
      marginHorizontal: 16,
      marginTop: 16,
      marginBottom: 0,
      // Brand headings are larger than the card's own title.
      ...(colors.brandLook === true ? { fontSize: 16, lineHeight: 22 } : {}),
    },
    stacked: { alignItems: "flex-start", flexDirection: "column", gap: 4 },
    stackedValue: { fontSize: 17, color: colors.foreground, ...font },
    sectionCount: { fontSize: 17, color: colors.mutedForeground, ...font },
    fillSection: { flex: 1 },
    sectionRowEnd: { flexDirection: "row", alignItems: "center", gap: 8 },
    linkValue: { color: colors.primary },
  });
});

type Record_ = Readonly<Record<string, unknown>>;

/** What a subtitle part with a link target needs to decide whether it may offer it. */
export type SubtitleContext = {
  readonly nav: NavApi;
  readonly features: readonly FeatureSchema[];
  readonly roles: readonly string[] | undefined;
  readonly host: ReturnHost | undefined;
};

const MULTI_LINE_THRESHOLD = 40;

/** The text of a read-only field, formatted like the shared detail formats it. */
export function fieldValueText(
  field: EditFieldViewModel,
  locale: string,
  translate: Translate,
): string {
  // A field drawn by a React cell on the web names its native text in the `native` branch, like a list column.
  const nativeBranch = propertyOf(field.renderer, "native");
  const renderer = isFormatSpec(nativeBranch) ? nativeBranch : field.renderer;
  if (
    renderer !== undefined &&
    isFormatSpec(renderer) &&
    renderer.format !== "json" &&
    renderer.format !== "file"
  ) {
    if (isEmptyCellValue(field.value) && renderer.format !== "priority") {
      return EMPTY_VALUE_PLACEHOLDER;
    }
    const ownLocale = propertyOf(renderer, "locale");
    const text = applyFormatSpec(
      { ...renderer, locale: typeof ownLocale === "string" ? ownLocale : locale },
      field.value,
      translate,
    );
    return text === "" ? EMPTY_VALUE_PLACEHOLDER : text;
  }
  return readOnlyDisplayText(field, locale, translate);
}

/** Whether the read view would only show the placeholder dash for this field. */
export function isEmptyField(
  field: EditFieldViewModel,
  locale: string,
  translate: Translate,
): boolean {
  if (deriveNativeFileDisplay(field.renderer) !== undefined) {
    return fileIdsOf(field.value).length === 0;
  }
  if (field.type === "reference" && field.refEntity !== undefined) {
    return isEmptyCellValue(field.value);
  }
  return fieldValueText(field, locale, translate) === EMPTY_VALUE_PLACEHOLDER;
}

/** The fields the header already shows (title, status badges, subtitle parts, metric tiles); the body need not repeat them. */
export function headerFieldKeysOf(
  screen: ProjectionDetailScreenWithTarget,
  shownMetrics: ProjectionDetailScreenWithTarget["metrics"],
): ReadonlySet<string> {
  const keys = new Set<string>();
  const { header } = screen;
  // Only a tile that is drawn names its field; one hidden on the phone or by its tab or condition would leave the field nowhere.
  for (const metric of shownMetrics ?? []) {
    if (metric.hideOnNarrow !== true) keys.add(metric.field);
  }
  if (screen.recordTitleField !== undefined) keys.add(screen.recordTitleField);
  if (header === undefined) return keys;
  keys.add(header.title);
  if (header.status !== undefined) keys.add(header.status);
  if (header.secondaryStatus !== undefined) keys.add(header.secondaryStatus);
  const { subtitle } = header;
  if (typeof subtitle === "string") keys.add(subtitle);
  else if (subtitle !== undefined) {
    for (const part of subtitle) keys.add(typeof part === "string" ? part : part.field);
  }
  return keys;
}

/** A row the header only repeats in text: the row can call, mail or open its record, the header part cannot unless it is a link. */
export function rowActsBeyondHeader(
  field: EditFieldViewModel,
  header: ProjectionDetailScreenWithTarget["header"],
): boolean {
  const acts =
    fieldContactHref(field) !== undefined ||
    (field.type === "reference" && field.refEntity !== undefined);
  if (!acts) return false;
  const subtitle = header?.subtitle;
  if (subtitle === undefined || typeof subtitle === "string") return true;
  return !subtitle.some(
    (part) => typeof part !== "string" && part.field === field.field && part.navigate !== undefined,
  );
}

export function recordTitleOf(
  screen: ProjectionDetailScreenWithTarget,
  record: Record_,
): string | undefined {
  if (screen.header !== undefined) return resolveRecordTitle(record[screen.header.title]);
  return screen.recordTitleField === undefined
    ? undefined
    : resolveRecordTitle(record[screen.recordTitleField]);
}

function subtitleOf(
  input: {
    readonly screen: ProjectionDetailScreenWithTarget;
    readonly record: Record_;
    readonly translate: Translate;
    readonly locale: string;
  },
  context: SubtitleContext,
): readonly SubtitlePartView[] {
  const { screen, record, translate, locale } = input;
  const subtitle = screen.header?.subtitle;
  if (subtitle === undefined) return [];
  if (typeof subtitle === "string") {
    const text = String(record[subtitle] ?? "");
    return text === "" ? [] : [{ field: subtitle, text }];
  }
  return buildSubtitleParts(
    subtitle,
    record,
    context.nav,
    context.features,
    context.roles,
    context.host,
    translate,
    locale,
  );
}

function DetailBadges({
  header,
  record,
  statusText,
  secondaryText,
}: {
  readonly header: NonNullable<ProjectionDetailScreenWithTarget["header"]>;
  readonly record: Record_;
  readonly statusText: string;
  readonly secondaryText: string;
}): ReactNode {
  const styles = useThemedStyles(partStyles);
  const theme = useNativeTheme();
  if (isSystemLook(theme)) {
    // Contacts and Settings state the status as a grey line; only an exception gets a dot.
    const entries = [
      {
        text: statusText,
        tone: headerStatusTone(header, record),
      },
      {
        text: secondaryText,
        tone: headerSecondaryStatusTone(header, record),
      },
    ].filter((entry) => entry.text !== "");
    const exceptionTone = entries.map((entry) => entry.tone).find(isExceptionTone);
    return (
      <View style={styles.statusLine} testID="projection-detail-status">
        {exceptionTone === undefined ? null : (
          <View
            testID="projection-detail-status-dot"
            style={[styles.statusDot, { backgroundColor: toneFill(theme, exceptionTone) }]}
          />
        )}
        <Text style={styles.subtitle}>{entries.map((entry) => entry.text).join(" · ")}</Text>
      </View>
    );
  }
  return (
    <View style={styles.badges}>
      {header.status !== undefined && statusText !== "" ? (
        <NativeStatusBadge
          value={statusText}
          tone={headerStatusTone(header, record)}
          testId="projection-detail-status"
        />
      ) : null}
      {header.secondaryStatus !== undefined && secondaryText !== "" ? (
        <NativeStatusBadge
          value={secondaryText}
          tone={headerSecondaryStatusTone(header, record)}
          testId="projection-detail-secondary-status"
        />
      ) : null}
    </View>
  );
}

/** Status badges and the record's subtitle under the large title. */
export function DetailHeaderBlock(props: {
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly record: Record_;
  readonly translate: Translate;
  readonly locale: string;
  readonly subtitleContext: SubtitleContext;
}): ReactNode {
  const styles = useThemedStyles(partStyles);
  const systemLook = isSystemLook(useNativeTheme());
  const { screen, record, translate } = props;
  const header = screen.header;
  const statusText = resolveHeaderStatusText(screen, record, translate);
  const secondaryText = resolveHeaderSecondaryStatusText(screen, record, translate);
  const subtitle = subtitleOf(props, props.subtitleContext);
  const hasStatus = header?.status !== undefined && statusText !== "";
  const hasSecondary = header?.secondaryStatus !== undefined && secondaryText !== "";
  if (!hasStatus && !hasSecondary && subtitle.length === 0) return null;
  // The iPhone system look has no link inside a line of text: the parts with a target become cells under the header.
  const linkedParts = systemLook ? subtitle.filter((part) => part.onPress !== undefined) : [];
  const plainSubtitle = systemLook
    ? subtitle.filter((part) => part.onPress === undefined)
    : subtitle;
  return (
    <>
      <View style={styles.header} testID="projection-detail-header">
        {header !== undefined && (hasStatus || hasSecondary) ? (
          <DetailBadges
            header={header}
            record={record}
            statusText={statusText}
            secondaryText={secondaryText}
          />
        ) : null}
        {plainSubtitle.length === 0 ? null : (
          <Text style={styles.subtitle} testID="projection-detail-subtitle">
            {plainSubtitle.map((part, index) => (
              <Fragment key={part.field}>
                {index > 0 ? " · " : null}
                {part.prefix === undefined ? null : `${part.prefix} `}
                {part.onPress === undefined ? (
                  part.text
                ) : (
                  <Text
                    role="link"
                    style={styles.subtitleLink}
                    onPress={part.onPress}
                    testID={`projection-detail-subtitle-${part.field}`}
                  >
                    {part.text}
                  </Text>
                )}
              </Fragment>
            ))}
          </Text>
        )}
      </View>
      {linkedParts.length === 0 ? null : (
        <NativeGroup>
          {linkedParts.map((part) => (
            <NativeCell
              key={part.field}
              title={part.prefix ?? part.text}
              {...(part.prefix !== undefined && { value: part.text })}
              onPress={part.onPress ?? (() => {})}
              testID={`projection-detail-subtitle-${part.field}`}
            />
          ))}
        </NativeGroup>
      )}
    </>
  );
}

/** A Section that claims the page height, so the list inside it has a height to scroll in. */
export function FillSection({ children, actions }: SectionProps): ReactNode {
  const styles = useThemedStyles(partStyles);
  // Without actions it adds no view, so the list stays the first native child of the page and its large title collapses.
  if (actions === undefined) return <>{children}</>;
  return (
    <View style={styles.fillSection}>
      <View style={styles.sectionRowEnd}>{actions}</View>
      <View style={styles.fillSection}>{children}</View>
    </View>
  );
}

/** The screen's own description as a paragraph under the title. */
export function ScreenDescription({ text }: { readonly text: string | undefined }): ReactNode {
  const styles = useThemedStyles(partStyles);
  if (text === undefined || text === "") return null;
  return (
    <Text style={styles.screenDescription} testID="projection-detail-description">
      {text}
    </Text>
  );
}

/** Small explanatory text under a group, like an iOS section footer. */
export function GroupFootnote({ text }: { readonly text: string | undefined }): ReactNode {
  const styles = useThemedStyles(partStyles);
  if (text === undefined || text === "") return null;
  return (
    <Text style={styles.footnote} testID="projection-detail-section-description">
      {text}
    </Text>
  );
}

export function GroupTitle({
  title,
  inCard = false,
}: {
  readonly title: string | undefined;
  readonly inCard?: boolean;
}): ReactNode {
  const styles = useThemedStyles(partStyles);
  if (title === undefined || title === "") return null;
  return (
    <Text
      style={[
        sectionHeadingStyle(styles.groupTitle, styles.groupTitleAndroid),
        styles.groupTitleBrand,
        inCard && styles.groupTitleInCard,
      ]}
    >
      {title}
    </Text>
  );
}

export function ValueRow({
  label,
  value,
  testId,
  onPress,
  contactHref,
}: {
  readonly label: string;
  readonly value: string;
  readonly testId: string;
  /** Makes the row a link to the value's own record. */
  readonly onPress?: (() => void) | undefined;
  /** A `tel:` or `mailto:` address the row opens with the phone's own apps. */
  readonly contactHref?: string | undefined;
}): ReactNode {
  const base = useThemedStyles(detailStyles);
  const styles = useThemedStyles(partStyles);
  const systemLook = isSystemLook(useNativeTheme());
  if (onPress === undefined && contactHref !== undefined) {
    return (
      <Pressable
        role="link"
        accessibilityLabel={`${label}, ${value}`}
        testID={testId}
        style={base.row}
        onPress={() => openContactLink(contactHref)}
      >
        <Text style={base.label}>{label}</Text>
        <View style={base.value}>
          <Text style={[base.valueText, styles.linkValue]}>{value}</Text>
        </View>
      </Pressable>
    );
  }
  if (onPress !== undefined) {
    return (
      <Pressable
        role="link"
        accessibilityLabel={`${label}, ${value}`}
        testID={testId}
        style={base.row}
        onPress={onPress}
      >
        <Text style={base.label}>{label}</Text>
        <View style={[base.value, styles.sectionRowEnd]}>
          {/* The system look shows the target by the chevron, like Settings; the value stays grey. */}
          <Text style={[base.valueText, systemLook ? undefined : styles.linkValue]}>{value}</Text>
          {Platform.OS === "android" ? null : <DisclosureChevron />}
        </View>
      </Pressable>
    );
  }
  // A long or multi-line value gets the full width under its label, like a note in Contacts.
  const stacked = value.includes("\n") || value.length > MULTI_LINE_THRESHOLD;
  if (stacked) {
    return (
      <View testID={testId} style={[base.row, styles.stacked]}>
        <Text style={base.label}>{label}</Text>
        <Text style={styles.stackedValue}>{value}</Text>
      </View>
    );
  }
  return (
    <View testID={testId} style={base.row}>
      <Text style={base.label}>{label}</Text>
      <View style={base.value}>
        <Text style={base.valueText}>{value}</Text>
      </View>
    </View>
  );
}

type Metrics = NonNullable<ProjectionDetailScreenWithTarget["metrics"]>;

export function MetricsGroup({
  metrics,
  record,
  translate,
  locale,
}: {
  readonly metrics: Metrics;
  readonly record: Record_;
  readonly translate: Translate;
  readonly locale: string;
}): ReactNode {
  const base = useThemedStyles(detailStyles);
  const system = isSystemLook(useNativeTheme());
  // A metric without a value says nothing on the phone; its label alone would read as a dash.
  const shown = metrics.flatMap((metric) => {
    if (metric.hideOnNarrow === true) return [];
    const formatted = formatOrRaw(metric.format, record[metric.field], translate, locale);
    // A figure the server already wrote as the dash counts as no value in the system look.
    const value = system && formatted === EMPTY_VALUE_PLACEHOLDER ? "" : formatted;
    const subField = metric.subFieldNarrow ?? metric.subField;
    const sub = subField === undefined ? undefined : record[subField];
    const subText = typeof sub === "string" || typeof sub === "number" ? String(sub) : "";
    // Without a value the subline stands in for it: the row has no second line to draw it on.
    const shownValue = value === "" ? subText : value;
    return shownValue === "" && isEmptyCellValue(sub) ? [] : [{ metric, value: shownValue }];
  });
  if (shown.length === 0) return null;
  return (
    <View style={base.group} testID="projection-detail-metrics">
      <RuledRows>
        {shown.map(({ metric, value }) => (
          <ValueRow
            key={metric.field}
            testId={`projection-detail-metric-${metric.field}`}
            label={metricLabel(metric, record, translate)}
            value={value || EMPTY_VALUE_PLACEHOLDER}
            contactHref={formattedPhoneHref(metric.format, record[metric.field])}
          />
        ))}
      </RuledRows>
    </View>
  );
}

/** One read-only field of a detail page; a file or image field draws the file, every other one its text. */
export function FieldValueRow({
  field,
  featureName,
  locale,
  translate,
}: {
  readonly field: EditFieldViewModel;
  /** The screen's feature; an unqualified `refEntity` belongs to it, as on the web. */
  readonly featureName: string;
  readonly locale: string;
  readonly translate: Translate;
}): ReactNode {
  const testId = `projection-detail-field-${field.field}`;
  if (field.type === "reference" && field.refEntity !== undefined) {
    return <ReferenceValueRow field={field} featureName={featureName} testId={testId} />;
  }
  const display = deriveNativeFileDisplay(field.renderer);
  if (display === undefined) {
    return (
      <ValueRow
        testId={testId}
        label={field.label}
        value={fieldValueText(field, locale, translate)}
        contactHref={fieldContactHref(field)}
      />
    );
  }
  const fileIds = fileIdsOf(field.value);
  if (fileIds.length === 0) {
    return <ValueRow testId={testId} label={field.label} value={EMPTY_VALUE_PLACEHOLDER} />;
  }
  return display.kind === "image" ? (
    <ImageFieldRow
      testId={testId}
      label={field.label}
      fileIds={fileIds}
      variant={display.variant}
    />
  ) : (
    <FileFieldRow testId={testId} label={field.label} fileIds={fileIds} />
  );
}

const UNRESOLVED_REFERENCE_KEY = "kumiko.reference.unknown";

/** A reference shows its record's name, never the raw id; with one linked record the row opens it. */
function ReferenceValueRow({
  field,
  featureName,
  testId,
}: {
  readonly field: EditFieldViewModel;
  readonly featureName: string;
  readonly testId: string;
}): ReactNode {
  const t = useTranslation();
  // A record the lookup cannot name (deleted, no access, failed query) still says a value exists.
  const shown = useReferenceParts(field, featureName).flatMap((part) => {
    if (part.label !== undefined) return [{ label: part.label, link: part.link }];
    return part.pending ? [] : [{ label: t(UNRESOLVED_REFERENCE_KEY), link: undefined }];
  });
  const [only, ...more] = shown;
  return (
    <ValueRow
      testId={testId}
      label={field.label}
      value={shown.map((part) => part.label).join(", ") || EMPTY_VALUE_PLACEHOLDER}
      onPress={more.length === 0 ? only?.link?.onPress : undefined}
    />
  );
}

export function FieldGroup({
  title,
  fields,
  featureName,
  locale,
  translate,
  footnote,
}: {
  readonly title: string | undefined;
  readonly fields: readonly EditFieldViewModel[];
  readonly featureName: string;
  readonly locale: string;
  readonly translate: Translate;
  readonly footnote?: string | undefined;
}): ReactNode {
  const base = useThemedStyles(detailStyles);
  const visible = fields.filter((field) => field.visible);
  if (visible.length === 0) return null;
  return (
    <>
      <GroupTitle title={title} />
      <View style={base.group}>
        <RuledRows>
          {visible.map((field) => (
            <FieldValueRow
              key={field.field}
              field={field}
              featureName={featureName}
              locale={locale}
              translate={translate}
            />
          ))}
        </RuledRows>
      </View>
      <GroupFootnote text={footnote} />
    </>
  );
}

export type SectionRowModel = {
  readonly key: string;
  readonly title: string;
  readonly count: number | undefined;
  readonly onPress: () => void;
};

/** One inset group, one row per related list: title, its count and a chevron. */
export function SectionRows({ rows }: { readonly rows: readonly SectionRowModel[] }): ReactNode {
  const base = useThemedStyles(detailStyles);
  const styles = useThemedStyles(partStyles);
  const system = isSystemLook(useNativeTheme());
  if (rows.length === 0) return null;
  return (
    <View style={base.group}>
      <RuledRows>
        {rows.map((row) => (
          <Pressable
            key={row.key}
            role="button"
            accessibilityLabel={row.title}
            testID={`projection-detail-section-${row.key}`}
            style={base.row}
            onPress={row.onPress}
          >
            <Text style={base.label}>{row.title}</Text>
            <View style={styles.sectionRowEnd}>
              {row.count === undefined || (system && row.count === 0) ? null : (
                <Text style={styles.sectionCount}>{row.count}</Text>
              )}
              {Platform.OS === "android" ? null : <DisclosureChevron />}
            </View>
          </Pressable>
        ))}
      </RuledRows>
    </View>
  );
}
