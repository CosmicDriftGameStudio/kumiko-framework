import {
  Children,
  isValidElement,
  type ReactNode,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import {
  MultiSelectCheckboxes,
  ToggleInsideListContext,
} from "../components/multi-select-checkboxes.tsx";
import { MultiSelectCount } from "../components/multi-select-count.tsx";
import { MultiSelectGrouped } from "../components/multi-select-grouped.tsx";
import {
  QueryOptionsMultiSelect,
  QueryOptionsSelect,
} from "../components/query-options-select.tsx";
import { ReferenceInput } from "../components/render-field-reference.tsx";
import { fieldIssueTexts } from "../field-issue-text.ts";
import { useTranslation } from "../i18n.tsx";
import type { FieldProps } from "../primitives.tsx";
import { useInheritedDefaultNote } from "./cascade-placeholder.ts";
import { FIELD_FONT_SIZE, fieldCardShape } from "./field-box-styles.ts";
import {
  type FieldChrome,
  FieldChromeContext,
  FieldFocusRefContext,
  FieldLabelContext,
  type FieldShape,
  GroupToggleLookContext,
} from "./field-context.ts";
import { FieldErrors } from "./field-errors.tsx";
import { FieldGroupCellContext, type GroupEntry, type GroupPosition } from "./field-group.tsx";
import { NativeInput } from "./input.tsx";
import { asText, flattenChildren, HairlineRule, isRenderedNode } from "./layout-helpers.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { useErrorRegistration } from "./scroll-to-first-error.ts";
import { androidSectionHeading, iosSectionHeading } from "./section-heading.ts";
import { NativeText } from "./text.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

// On iOS a name above its field is as large as one beside it.
const STACKED_LABEL_SIZE = Platform.OS === "ios" ? FIELD_FONT_SIZE : 13;

const fieldStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    field: { gap: 6 },
    group: {
      backgroundColor: colors.card,
      ...fieldCardShape(colors),
      overflow: "hidden",
    },
    groupFirst: { borderBottomWidth: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
    groupMiddle: {
      borderTopWidth: 0,
      borderBottomWidth: 0,
      borderRadius: 0,
    },
    groupLast: { borderTopWidth: 0, borderTopLeftRadius: 0, borderTopRightRadius: 0 },
    accent: { borderLeftWidth: 2, borderLeftColor: colors.primary },
    stacked: { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
    inlineRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    inlineText: { flex: 1, gap: 4 },
    inlineValue: { fontSize: FIELD_FONT_SIZE, color: colors.mutedForeground, ...font },
    labelRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
    label: { fontSize: STACKED_LABEL_SIZE, color: colors.foreground, ...font },
    labelError: { color: colors.destructive },
    required: { fontSize: STACKED_LABEL_SIZE, color: colors.destructive, ...font },
    changed: { fontSize: 12, color: colors.statusActive, ...font },
    areaLabel: { paddingHorizontal: 16, paddingTop: 10 },
    labelSecondary: { color: colors.mutedForeground },
    // The same look as the title of a section, so a checkbox group reads as one.
    labelHeading: {
      ...iosSectionHeading(colors),
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    labelHeadingAndroid: androidSectionHeading(colors),
    // The name of a card list is a heading of its own, outside the cards.
    labelCards: {
      fontSize: 18,
      fontWeight: "700",
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    rowSubtitle: {
      marginTop: -4,
      paddingBottom: 10,
      paddingHorizontal: 16,
      fontSize: 13,
      color: colors.mutedForeground,
      ...font,
    },
    description: { fontSize: 13, color: colors.mutedForeground, paddingHorizontal: 16, ...font },
    noteBelow: { paddingHorizontal: 16 },
    textInRow: { paddingHorizontal: 16, paddingBottom: 10 },
    defaultNote: { fontSize: 13, color: colors.mutedForeground, ...font },
    // M3 supporting text: bodySmall, 4dp under the outline.
    defaultNoteOutlined: { fontSize: 12, color: colors.mutedForeground, ...font },
    fieldOutlined: { gap: 4 },
    supportingRow: { flexDirection: "row", alignItems: "flex-start" },
    supportingText: { flex: 1 },
    changedOutlined: { paddingHorizontal: 16 },
    groupHeader: { paddingHorizontal: 16 },
    statusPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, marginLeft: "auto" },
    statusText: { fontSize: 12, fontWeight: "500", ...font },
  });
});

const SHAPE_BY_KIND: Readonly<Record<string, FieldShape>> = {
  text: "line",
  email: "line",
  password: "line",
  number: "line",
  money: "line",
  date: "line",
  timestamp: "line",
  locatedTimestamp: "line",
  tz: "choice",
  month: "choice",
  range: "line",
  code: "line",
  textarea: "area",
  select: "choice",
  combobox: "choice",
  boolean: "switch",
};

type ShapeInputs = Pick<
  FieldProps,
  "children" | "labelAppendix" | "fieldAppendix" | "appendixPlacement" | "status" | "hideLabel"
>;

type ControlProps = {
  readonly kind?: unknown;
  readonly display?: unknown;
  readonly field?: { readonly display?: unknown };
};

// A reference input is a combobox behind its own component, with its create dialog beside it.
function findControl(children: ShapeInputs["children"]): ReactNode {
  return flattenChildren(children).find(
    (node) =>
      isValidElement(node) &&
      (node.type === NativeInput ||
        node.type === ReferenceInput ||
        node.type === MultiSelectCheckboxes ||
        node.type === MultiSelectGrouped ||
        node.type === QueryOptionsSelect ||
        node.type === QueryOptionsMultiSelect),
  );
}

// The month and range steppers are no text fields; they keep their grouped row.
const KINDS_WITHOUT_OUTLINE: ReadonlySet<unknown> = new Set(["month", "range"]);
const OUTLINED_SHAPES: readonly (FieldShape | undefined)[] = ["line", "area", "choice"];

function isOutlinedOnAndroid(
  shape: FieldShape | undefined,
  children: ShapeInputs["children"],
): boolean {
  if (Platform.OS !== "android" || !OUTLINED_SHAPES.includes(shape)) return false;
  const control = findControl(children);
  if (!isValidElement<ControlProps>(control)) return false;
  return !KINDS_WITHOUT_OUTLINE.has(control.props.kind);
}

// An appendix placed below the control reads as a note under the row, so the row keeps its shape.
function hasNoteBelow(field: Pick<FieldProps, "fieldAppendix" | "appendixPlacement">): boolean {
  return isRenderedNode(field.fieldAppendix) && field.appendixPlacement === "below-control";
}

// Only a bare Input without label extras draws its own row; everything else stays stacked.
// The "changed" marker is no extra: the row shows it beside the name, so editing a line never changes its form.
function shapeOf(field: ShapeInputs): FieldShape | undefined {
  const hasExtras =
    isRenderedNode(field.labelAppendix) ||
    (isRenderedNode(field.fieldAppendix) && !hasNoteBelow(field)) ||
    field.status !== undefined ||
    field.hideLabel === true;
  if (hasExtras) return undefined;
  const control = findControl(field.children);
  if (!isValidElement<ControlProps>(control)) return undefined;
  if (control.type === ReferenceInput) return "choice";
  if (control.type === MultiSelectCheckboxes) return "group";
  if (control.type === MultiSelectGrouped) return "group";
  const { kind, display, field: queried } = control.props;
  if (control.type === QueryOptionsMultiSelect) {
    return display === "grouped" || display === "checkboxes" ? "group" : undefined;
  }
  if (control.type === QueryOptionsSelect) {
    return queried?.display === "radio" ? "cards" : "choice";
  }
  if (kind === "select" && display === "radio") return "cards";
  return typeof kind === "string" ? SHAPE_BY_KIND[kind] : undefined;
}

/** Under a group of rows: every row's errors first, then every row's hint, each as its own paragraph. */
function GroupNotes({
  run,
  hintsInRows,
}: {
  readonly run: readonly GroupEntry[];
  readonly hintsInRows: boolean;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  return (
    <>
      {run
        .filter((entry) => entry.errors.length > 0)
        .map((entry) => (
          <FieldErrors key={entry.id} id={entry.id} testId={entry.testId} texts={entry.errors} />
        ))}
      {run.map((entry) =>
        entry.hint === undefined || hintsInRows ? null : (
          <Text key={entry.id} style={styles.description}>
            {entry.hint}
          </Text>
        ),
      )}
    </>
  );
}

// Where the text of a row starts, so a rule between rows lines up with it.
const ROW_TEXT_INSET = 16;
const ERROR_SEPARATOR = "\u0000";

const ROW_SHAPES: readonly (FieldShape | undefined)[] = ["line", "choice", "switch"];

// A hint that is not plain text cannot move under the group, so that field keeps its own card.
function plainHintOf(description: FieldProps["description"]): string | undefined | null {
  if (!isRenderedNode(description)) return undefined;
  return typeof description === "string" ? description : null;
}

const POSITION_STYLE: Readonly<
  Record<GroupPosition, "groupFirst" | "groupMiddle" | "groupLast" | undefined>
> = {
  alone: undefined,
  first: "groupFirst",
  middle: "groupMiddle",
  last: "groupLast",
};

function partTestId(field: Pick<FieldProps, "testId">, part: string): string | undefined {
  return field.testId === undefined ? undefined : `${field.testId}-${part}`;
}

function ChangedMarker({
  field,
  outlined = false,
}: {
  readonly field: FieldProps;
  readonly outlined?: boolean;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const t = useTranslation();
  if (field.changed !== true) return null;
  return (
    <Text
      testID={partTestId(field, "changed")}
      style={[styles.changed, outlined && styles.changedOutlined]}
    >
      {t("kumiko.form.changed")}
    </Text>
  );
}

function FieldLabelRow({
  field,
  shape,
  hasError,
  onLabelPress,
}: {
  readonly field: FieldProps;
  readonly shape: FieldShape | undefined;
  readonly hasError: boolean;
  readonly onLabelPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const theme = useNativeTheme();
  const { status } = field;
  const statusLook = status && toneColors(theme, status.tone);
  return (
    <View style={styles.labelRow}>
      <Text
        nativeID={`${field.id}-label`}
        onPress={onLabelPress}
        role={shape === "cards" ? "heading" : undefined}
        style={[
          styles.label,
          shape === "area" && styles.labelSecondary,
          shape === "cards" && styles.labelCards,
          shape === "group" && styles.labelHeading,
          shape === "group" && Platform.OS === "android" && styles.labelHeadingAndroid,
          hasError && styles.labelError,
        ]}
      >
        {field.label}
      </Text>
      {/* A multi-line input says "Required" itself, as its placeholder. */}
      {field.required === true && shape !== "area" && <Text style={styles.required}>*</Text>}
      <ChangedMarker field={field} />
      {field.labelAppendix}
      {status !== undefined && (
        <View
          testID={status.testId ?? partTestId(field, "status")}
          style={[styles.statusPill, { backgroundColor: statusLook?.surface }]}
        >
          <Text style={[styles.statusText, { color: statusLook?.text }]}>{status.label}</Text>
        </View>
      )}
    </View>
  );
}

function chromeOf(
  shape: FieldShape | undefined,
  field: FieldProps,
  state: { readonly hasError: boolean; readonly outlined: boolean },
): FieldChrome | undefined {
  if (shape === undefined || shape === "group" || shape === "cards") return undefined;
  return {
    shape,
    label: field.label,
    labelId: `${field.id}-label`,
    required: field.required === true,
    hasError: state.hasError,
    ...(state.outlined && { outlined: true }),
    ...(field.changed === true && { changed: { testId: partTestId(field, "changed") } }),
  };
}

/** Tells the card around a run of rows about this row, for as long as the row belongs to it. */
function useReportedRow(
  joins: boolean,
  {
    id,
    testId,
    hint,
    errorsKey,
  }: Pick<GroupEntry, "id" | "testId" | "hint"> & {
    readonly errorsKey: string;
  },
): void {
  const cell = useContext(FieldGroupCellContext);
  const report = cell?.report;
  const forget = cell?.forget;
  const cellIndex = cell?.cellIndex;
  useLayoutEffect(() => {
    if (!joins || report === undefined || forget === undefined || cellIndex === undefined) {
      return undefined;
    }
    const errors = errorsKey === "" ? [] : errorsKey.split(ERROR_SEPARATOR);
    report({ id, testId, cellIndex, errors, hint });
    return () => forget(id);
  }, [joins, report, forget, cellIndex, id, testId, errorsKey, hint]);
}

function useGroupMembership(
  { id, testId, description, issues }: FieldProps,
  canJoin: boolean,
): {
  readonly position: GroupPosition;
  readonly run: readonly GroupEntry[];
  readonly errorTexts: readonly string[];
  /** The hint to draw as the row's subtitle inside the shared card; undefined when it stands under the card. */
  readonly rowHint: string | undefined;
} {
  const cell = useContext(FieldGroupCellContext);
  const t = useTranslation();
  const plainHint = plainHintOf(description);
  const hint = plainHint ?? undefined;
  const errorTexts = fieldIssueTexts(t, issues ?? []);
  const joins = cell !== undefined && canJoin && plainHint !== null;
  useReportedRow(joins, { id, testId, hint, errorsKey: errorTexts.join(ERROR_SEPARATOR) });
  if (!joins) return { position: "alone", run: [], errorTexts, rowHint: undefined };
  return {
    position: cell.position,
    run: cell.run,
    errorTexts,
    rowHint: cell.hintsInRows ? hint : undefined,
  };
}

function countedValuesOf(children: ShapeInputs["children"]): readonly string[] | undefined {
  if (Platform.OS !== "ios") return undefined;
  for (const node of flattenChildren(children)) {
    if (
      isValidElement<{ readonly value: readonly string[] }>(node) &&
      node.type === MultiSelectCount
    ) {
      return node.props.value;
    }
  }
  return undefined;
}

function FieldBody({
  field,
  shape,
  outlined,
  labelElement,
}: {
  readonly field: FieldProps;
  readonly shape: FieldShape | undefined;
  readonly outlined: boolean;
  readonly labelElement: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const t = useTranslation();
  if (shape !== undefined) {
    // A multi-line input has no name row: its small name sits above the text, with the changed marker.
    return (
      <>
        {shape === "area" && !outlined && labelElement !== null && (
          <View style={styles.areaLabel}>{labelElement}</View>
        )}
        {outlined
          ? field.children
          : Children.map(field.children, (node) =>
              isValidElement(node) && node.type === NativeText ? (
                // The control draws its own padding, a text beside it (the length counter) has none.
                <View style={styles.textInRow}>{node}</View>
              ) : (
                node
              ),
            )}
      </>
    );
  }
  const counted = countedValuesOf(field.children);
  // The keys mount the control anew when it changes between the two layouts.
  if (counted !== undefined || field.layout === "inline") {
    return (
      <View key="inline" style={[styles.stacked, styles.inlineRow]}>
        <View style={styles.inlineText}>{labelElement}</View>
        {counted === undefined ? (
          field.children
        ) : (
          <Text testID={`${field.id}-count`} style={styles.inlineValue}>
            {t("kumiko.form.selection-count", { count: counted.length })}
          </Text>
        )}
      </View>
    );
  }
  const appendixBelow = field.appendixPlacement === "below-control";
  return (
    <View key="stacked" style={styles.stacked}>
      {labelElement}
      {appendixBelow ? null : field.fieldAppendix}
      {field.children}
      {appendixBelow ? field.fieldAppendix : null}
    </View>
  );
}

function NotesBelow({
  field,
  hasError,
  noteBelow,
  appendixIsDefaultNote,
  outlined,
  membership,
}: {
  readonly field: FieldProps;
  readonly hasError: boolean;
  readonly noteBelow: boolean;
  readonly appendixIsDefaultNote: boolean;
  readonly outlined: boolean;
  readonly membership: ReturnType<typeof useGroupMembership>;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  if (membership.position === "last") {
    return <GroupNotes run={membership.run} hintsInRows={membership.rowHint !== undefined} />;
  }
  if (membership.position !== "alone") return null;
  const errors = hasError && (
    <FieldErrors id={field.id} testId={field.testId} texts={membership.errorTexts} />
  );
  const description =
    isRenderedNode(field.description) && asText(field.description, styles.description);
  const note = noteBelow && <View style={styles.noteBelow}>{field.fieldAppendix}</View>;
  if (!outlined) {
    return (
      <>
        {description}
        {errors}
        {note}
      </>
    );
  }
  // M3 supporting text: an error replaces description and default hint, the changed marker stays on the right.
  // Any other appendix (an own config override with its reset) must survive the error.
  const supporting = (
    <>
      {hasError ? errors : description}
      {hasError && appendixIsDefaultNote ? null : note}
    </>
  );
  if (field.changed !== true) return supporting;
  return (
    <View style={styles.supportingRow}>
      <View style={styles.supportingText}>{supporting}</View>
      <ChangedMarker field={field} outlined />
    </View>
  );
}

/** The card around a row; rows of one group share it, so each draws only its own part of the frame. */
function RowCard({
  position,
  accent = false,
  frameless = false,
  children,
}: {
  readonly position: GroupPosition;
  readonly accent?: boolean;
  /** An outlined field has its own frame. */
  readonly frameless?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const positionStyle = POSITION_STYLE[position];
  const cardStyle = [
    styles.group,
    accent && styles.accent,
    positionStyle !== undefined && styles[positionStyle],
  ];
  return (
    <View style={frameless ? undefined : cardStyle}>
      {(position === "middle" || position === "last") && <HairlineRule inset={ROW_TEXT_INSET} />}
      {children}
    </View>
  );
}

/** A row that is no field (a group's "select all") but sits in the card of the field rows around it. */
function GroupMemberRow({ children }: { readonly children: ReactNode }): ReactNode {
  const position = useContext(FieldGroupCellContext)?.position ?? "alone";
  useReportedRow(true, { id: useId(), testId: undefined, hint: undefined, errorsKey: "" });
  return <RowCard position={position}>{children}</RowCard>;
}

export function NativeField(fieldProps: FieldProps): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const defaultNote = useInheritedDefaultNote(fieldProps.fieldAppendix);
  const props: FieldProps =
    defaultNote === undefined
      ? fieldProps
      : {
          ...fieldProps,
          fieldAppendix: (
            <Text
              testID="config-cascade-default"
              style={
                isOutlinedOnAndroid(shapeOf(fieldProps), fieldProps.children)
                  ? styles.defaultNoteOutlined
                  : styles.defaultNote
              }
            >
              {defaultNote}
            </Text>
          ),
        };
  const { id, label, issues, testId } = props;
  const hasError = issues !== undefined && issues.length > 0;
  const shape = shapeOf(props);
  const outlined = isOutlinedOnAndroid(shape, props.children);
  const groupRef = useErrorRegistration(id, hasError);
  const controlFocus = useRef<(() => void) | null>(null);
  const noteBelow = shape !== undefined && hasNoteBelow(props);
  // An outlined field stands alone: no shared card, no rule between neighbours.
  const canJoinGroup = !outlined && ROW_SHAPES.includes(shape) && !noteBelow;
  const membership = useGroupMembership(props, canJoinGroup);
  // A multi-line input has no name row, so the group is named directly.
  const namedByLabel = props.hideLabel !== true && shape !== "area";
  const groupProps = {
    testID: testId,
    role: "group",
    ...(namedByLabel ? { "aria-labelledby": `${id}-label` } : { "aria-label": label }),
  } as const;
  const labelElement =
    props.hideLabel === true ? null : (
      <FieldLabelRow
        field={props}
        shape={shape}
        hasError={hasError}
        onLabelPress={() => controlFocus.current?.()}
      />
    );
  const notes = (
    <NotesBelow
      field={props}
      hasError={hasError}
      noteBelow={noteBelow}
      appendixIsDefaultNote={defaultNote !== undefined}
      outlined={outlined}
      membership={membership}
    />
  );

  // Both draw their own frame, so the field adds only the heading above and the notes below.
  if (shape === "cards" || shape === "group") {
    return (
      <FieldLabelContext value={label}>
        {/* The key mounts the control anew when the shape changes. */}
        <View key={shape} ref={groupRef} {...groupProps} style={styles.field}>
          {labelElement === null ? null : (
            // Material aligns the heading with the outlined fields around it.
            <View style={Platform.OS === "android" ? undefined : styles.groupHeader}>
              {labelElement}
            </View>
          )}
          {shape === "cards" ? (
            props.children
          ) : (
            <ToggleInsideListContext value>
              <GroupToggleLookContext value={GroupMemberRow}>
                {props.children}
              </GroupToggleLookContext>
            </ToggleInsideListContext>
          )}
          {notes}
        </View>
      </FieldLabelContext>
    );
  }

  return (
    <FieldLabelContext value={label}>
      <FieldFocusRefContext value={controlFocus}>
        <FieldChromeContext value={chromeOf(shape, props, { hasError, outlined })}>
          <View
            ref={groupRef}
            {...groupProps}
            style={[styles.field, outlined && styles.fieldOutlined]}
          >
            <RowCard
              position={membership.position}
              accent={props.layout === "row" && props.accent === true}
              frameless={outlined}
            >
              <FieldBody
                field={props}
                shape={shape}
                outlined={outlined}
                labelElement={labelElement}
              />
              {membership.rowHint !== undefined && (
                <Text testID={partTestId(props, "subtitle")} style={styles.rowSubtitle}>
                  {membership.rowHint}
                </Text>
              )}
            </RowCard>
            {notes}
          </View>
        </FieldChromeContext>
      </FieldFocusRefContext>
    </FieldLabelContext>
  );
}
