import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { withOccurrenceKeys } from "../app/occurrence-keys.ts";
import type { StepBarProps, WizardStepGroupProps } from "../primitives.tsx";
import type { RecordStepsProps, StepListProps } from "../primitives-record-guidance.ts";
import { FieldGroupStack } from "./field-group.tsx";
import { RuledRows, useIsWideLayout } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors, toneNameOf } from "./tone-colors.ts";

export type StepState = "done" | "current" | "upcoming";

const MARKER_SIZE = 22;

const stepStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    group: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).lg + 4,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 44,
      paddingVertical: 10,
      paddingHorizontal: 16,
    },
    marker: { width: MARKER_SIZE, textAlign: "center", fontSize: 16, ...font },
    body: { flex: 1, gap: 2 },
    title: { fontSize: 17, color: colors.foreground, ...font },
    titleDone: { color: colors.foreground },
    titleCurrent: { fontWeight: "600", color: colors.primary },
    titleUpcoming: { color: colors.mutedForeground },
    subtitle: { fontSize: 14, color: colors.mutedForeground, ...font },
    trailing: { fontSize: 14, color: colors.mutedForeground, ...font },
    progressText: { fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
    progressTrack: {
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.secondary,
      overflow: "hidden",
    },
    progressFill: { height: 4, backgroundColor: colors.primary },
    progress: { gap: 8, paddingVertical: 4 },
    inset: { padding: 16 },
    hidden: { display: "none" },
    heading: { fontSize: 13, color: colors.mutedForeground, paddingHorizontal: 16, ...font },
    headingRow: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    headingTitle: { fontSize: 13, color: colors.mutedForeground, ...font },
    extras: { paddingHorizontal: 16, paddingBottom: 10, gap: 8 },
    reason: { paddingHorizontal: 16, paddingBottom: 12, gap: 4 },
    reasonTitle: { fontSize: 14, fontWeight: "600", color: colors.foreground, ...font },
    reasonText: { fontSize: 14, color: colors.mutedForeground, ...font },
    toggle: { minHeight: 44, justifyContent: "center", paddingHorizontal: 16 },
    toggleText: { fontSize: 15, color: colors.primary, ...font },
    infoButton: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
    empty: { fontSize: 15, color: colors.mutedForeground, padding: 16, ...font },
  });
});

function RuledGroup({
  children,
  testId,
}: {
  readonly children: ReactNode;
  readonly testId?: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(stepStyles);
  return (
    <View testID={testId} style={styles.group}>
      <RuledRows>{children}</RuledRows>
    </View>
  );
}

function StepMarker({ state }: { readonly state: StepState }): ReactNode {
  const styles = useThemedStyles(stepStyles);
  const theme = useNativeTheme();
  if (state === "done") return <Text style={[styles.marker, { color: theme.statusOk }]}>✓</Text>;
  if (state === "current") return <Text style={[styles.marker, { color: theme.primary }]}>●</Text>;
  return <Text style={[styles.marker, { color: theme.mutedForeground }]}>○</Text>;
}

const TITLE_STYLE = {
  done: "titleDone",
  current: "titleCurrent",
  upcoming: "titleUpcoming",
} as const;

type StepRowProps = {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly state: StepState;
  readonly marker?: ReactNode;
  readonly trailing?: ReactNode;
  readonly titleColor?: string | undefined;
  readonly onPress?: (() => void) | undefined;
  readonly testId?: string | undefined;
};

function StepRow({
  title,
  subtitle,
  state,
  marker,
  trailing,
  titleColor,
  onPress,
  testId,
}: StepRowProps): ReactNode {
  const styles = useThemedStyles(stepStyles);
  const content = (
    <>
      {marker ?? <StepMarker state={state} />}
      <View style={styles.body}>
        <Text
          style={[
            styles.title,
            styles[TITLE_STYLE[state]],
            titleColor === undefined ? undefined : { color: titleColor },
          ]}
        >
          {title}
        </Text>
        {subtitle === undefined ? null : <Text style={styles.subtitle}>{subtitle}</Text>}
      </View>
      {trailing}
    </>
  );
  if (onPress === undefined) {
    return (
      <View testID={testId} style={styles.row}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      role="button"
      accessibilityLabel={title}
      accessibilityState={{ selected: state === "current" }}
      testID={testId}
      style={styles.row}
      onPress={onPress}
    >
      {content}
    </Pressable>
  );
}

function stepStateAt(props: StepBarProps, index: number): StepState {
  if (index === props.currentIndex) return "current";
  const done = props.doneSteps?.[index] ?? index < props.currentIndex;
  return done ? "done" : "upcoming";
}

function isStepSelectable(props: StepBarProps, index: number): boolean {
  if (props.onStepSelect === undefined || index === props.currentIndex) return false;
  return props.selectableSteps === "all" || stepStateAt(props, index) === "done";
}

function StepBarGaps({ props }: { readonly props: StepBarProps }): ReactNode {
  return (
    <>
      {props.upNext === undefined ? null : <ReportGap name="StepBar upNext" />}
      {props.heading === undefined ? null : <ReportGap name="StepBar heading" />}
      {props.description === undefined ? null : <ReportGap name="StepBar description" />}
    </>
  );
}

export function NativeStepBar(props: StepBarProps): ReactNode {
  const styles = useThemedStyles(stepStyles);
  const { steps, currentIndex, compactLabel, onStepSelect } = props;
  const fraction = steps.length === 0 ? 0 : Math.min(1, (currentIndex + 1) / steps.length);
  return (
    <View testID={props.testId} style={styles.progress}>
      <StepBarGaps props={props} />
      <Text
        testID={props.compactTestId}
        role="heading"
        accessibilityLabel={compactLabel}
        style={styles.progressText}
      >
        {compactLabel}
      </Text>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.round(fraction * 100)}%` }]} />
      </View>
      {onStepSelect === undefined ? null : (
        <RuledGroup>
          {withOccurrenceKeys(steps, (step) => step).map(({ entry: label, key }, index) => (
            <StepRow
              key={key}
              title={label}
              subtitle={props.subtitles?.[index]}
              state={stepStateAt(props, index)}
              onPress={isStepSelectable(props, index) ? () => onStepSelect(index) : undefined}
              testId={props.testId === undefined ? undefined : `${props.testId}-step-${index}`}
            />
          ))}
        </RuledGroup>
      )}
    </View>
  );
}

export function NativeWizardStepGroup({
  hidden,
  inset,
  children,
}: WizardStepGroupProps): ReactNode {
  const styles = useThemedStyles(stepStyles);
  // Kept mounted while hidden so the step's drafts survive a step change.
  return (
    <View aria-hidden={hidden} style={[hidden && styles.hidden, inset === true && styles.inset]}>
      <FieldGroupStack gap={12}>{children}</FieldGroupStack>
    </View>
  );
}

type StepListItem = StepListProps["items"][number];

function isDoneTone(item: StepListItem): boolean {
  const tone = item.statusTone === undefined ? undefined : toneNameOf(item.statusTone);
  return tone === "ok";
}

function StatusText({ item }: { readonly item: StepListItem }): ReactNode {
  const styles = useThemedStyles(stepStyles);
  const theme = useNativeTheme();
  if (item.status === undefined) return null;
  const tone = (item.statusTone === undefined ? undefined : toneNameOf(item.statusTone)) ?? "muted";
  return (
    <Text style={[styles.trailing, { color: toneColors(theme, tone).text }]}>{item.status}</Text>
  );
}

export function NativeStepList({ items, testId }: StepListProps): ReactNode {
  return (
    <RuledGroup testId={testId}>
      {items.map((item, index) => (
        <StepRow
          key={item.id}
          title={item.title}
          subtitle={item.description}
          state={isDoneTone(item) ? "done" : "upcoming"}
          marker={isDoneTone(item) ? undefined : <IndexMarker index={index} />}
          trailing={<StatusText item={item} />}
          testId={testId === undefined ? undefined : `${testId}-step-${item.id}`}
        />
      ))}
    </RuledGroup>
  );
}

function IndexMarker({ index }: { readonly index: number }): ReactNode {
  const styles = useThemedStyles(stepStyles);
  const theme = useNativeTheme();
  return <Text style={[styles.marker, { color: theme.mutedForeground }]}>{index + 1}</Text>;
}

type RecordStepItem = RecordStepsProps["items"][number];

function RecordStepMarker({ done }: { readonly done: boolean | undefined }): ReactNode {
  const styles = useThemedStyles(stepStyles);
  const theme = useNativeTheme();
  if (done === undefined) return <View style={{ width: MARKER_SIZE }} />;
  return (
    <Text style={[styles.marker, { color: done ? theme.statusOk : theme.statusWarn }]}>
      {done ? "✓" : "○"}
    </Text>
  );
}

function ReasonBlock({ item }: { readonly item: RecordStepItem }): ReactNode {
  const styles = useThemedStyles(stepStyles);
  return (
    <View testID={`record-step-${item.id}-reason`} style={styles.reason}>
      {item.reasonTitle === undefined ? null : (
        <Text style={styles.reasonTitle}>{item.reasonTitle}</Text>
      )}
      <Text style={styles.reasonText}>{item.reason}</Text>
    </View>
  );
}

function ReasonToggle({
  label,
  open,
  onToggle,
}: {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  const styles = useThemedStyles(stepStyles);
  return (
    <Pressable
      role="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      style={styles.infoButton}
      onPress={onToggle}
    >
      <Text style={styles.toggleText}>ⓘ</Text>
    </Pressable>
  );
}

function RecordStepRow({
  item,
  reasonLabel,
  moreActionsLabel,
  narrow,
}: {
  readonly item: RecordStepItem;
  readonly reasonLabel: string;
  readonly moreActionsLabel: string | undefined;
  readonly narrow: boolean;
}): ReactNode {
  const theme = useNativeTheme();
  const [reasonOpen, setReasonOpen] = useState(item.reasonOpen === true);
  const toneName = item.tone === undefined ? undefined : toneNameOf(item.tone);
  return (
    <View testID={`record-step-${item.id}`}>
      <StepRow
        title={narrow ? (item.narrowTitle ?? item.title) : item.title}
        subtitle={narrow ? (item.narrowDetail ?? item.detail) : item.detail}
        state={item.done === true ? "done" : "upcoming"}
        marker={<RecordStepMarker done={item.done} />}
        titleColor={toneName === undefined ? undefined : toneColors(theme, toneName).text}
        trailing={
          item.reason === undefined ? undefined : (
            <ReasonToggle
              label={reasonLabel}
              open={reasonOpen}
              onToggle={() => setReasonOpen((open) => !open)}
            />
          )
        }
      />
      {item.reason !== undefined && reasonOpen ? <ReasonBlock item={item} /> : null}
      <RecordStepExtras item={item} moreActionsLabel={moreActionsLabel} />
    </View>
  );
}

function RecordStepExtras({
  item,
  moreActionsLabel,
}: {
  readonly item: RecordStepItem;
  readonly moreActionsLabel: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(stepStyles);
  if (item.actions === undefined && item.moreActions === undefined) return null;
  return (
    <View style={styles.extras}>
      {item.actions}
      {item.moreActions === undefined ? null : (
        <View testID={`record-step-${item.id}-more-actions`}>
          {moreActionsLabel === undefined ? null : (
            <Text style={styles.subtitle}>{moreActionsLabel}</Text>
          )}
          {item.moreActions}
        </View>
      )}
    </View>
  );
}

function visibleStepItems(
  props: RecordStepsProps,
  narrow: boolean,
  expanded: boolean,
): readonly RecordStepItem[] {
  const limited =
    narrow && props.narrowLimit !== undefined && props.items.length > props.narrowLimit;
  return limited && !expanded ? props.items.slice(0, props.narrowLimit) : props.items;
}

function RecordStepsHeading({ props }: { readonly props: RecordStepsProps }): ReactNode {
  const styles = useThemedStyles(stepStyles);
  return (
    <View style={styles.headingRow}>
      <Text role="heading" style={styles.headingTitle}>
        {props.title}
      </Text>
      {props.count === undefined ? null : (
        <Text style={styles.headingTitle}>{String(props.count)}</Text>
      )}
      {props.subtitle === undefined ? null : (
        <Text style={styles.headingTitle}>{props.subtitle}</Text>
      )}
    </View>
  );
}

export function NativeRecordSteps(props: RecordStepsProps): ReactNode {
  const styles = useThemedStyles(stepStyles);
  const narrow = !useIsWideLayout();
  const [expanded, setExpanded] = useState(false);
  const visible = visibleStepItems(props, narrow, expanded);
  const hidden = props.items.length - visible.length;
  const toggleLabel =
    props.moreLabel === undefined || props.lessLabel === undefined
      ? undefined
      : expanded
        ? props.lessLabel
        : props.moreLabel(hidden);
  return (
    <View testID={props.testId} style={{ gap: 6 }}>
      <RecordStepsHeading props={props} />
      {props.items.length === 0 ? (
        <View style={styles.group}>
          <Text style={styles.empty}>{props.emptyLabel}</Text>
        </View>
      ) : (
        <RuledGroup>
          {visible.map((item) => (
            <RecordStepRow
              key={item.id}
              item={item}
              reasonLabel={props.reasonLabel}
              moreActionsLabel={props.moreActionsLabel}
              narrow={narrow}
            />
          ))}
        </RuledGroup>
      )}
      {narrow && toggleLabel !== undefined && (hidden > 0 || expanded) ? (
        <Pressable
          role="button"
          testID={`${props.testId ?? "record-steps"}-toggle`}
          accessibilityState={{ expanded }}
          style={styles.toggle}
          onPress={() => setExpanded((open) => !open)}
        >
          <Text style={styles.toggleText}>{toggleLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
