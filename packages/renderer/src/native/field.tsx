import {
  isValidElement,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { type HostInstance, Platform, StyleSheet, Text, View } from "react-native";
import {
  MultiSelectCheckboxes,
  ToggleInsideListContext,
} from "../components/multi-select-checkboxes.tsx";
import { MultiSelectCount } from "../components/multi-select-count.tsx";
import { ReferenceInput } from "../components/render-field-reference.tsx";
import { fieldIssueTexts } from "../field-issue-text.ts";
import { useTranslation } from "../i18n.tsx";
import type { FieldProps } from "../primitives.tsx";
import { useInheritedDefaultNote } from "./cascade-placeholder.ts";
import { FIELD_FONT_SIZE, fieldCardShape } from "./field-box-styles.ts";
import {
  ErrorFieldRegistryContext,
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
import { androidSectionHeading, iosSectionHeading } from "./section-heading.ts";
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

// A reference input is a combobox behind its own component, with its create dialog beside it.
function findControl(children: ShapeInputs["children"]): ReactNode {
  return flattenChildren(children).find(
    (node) =>
      isValidElement(node) &&
      (node.type === NativeInput ||
        node.type === ReferenceInput ||
        node.type === MultiSelectCheckboxes),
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
  if (!isValidElement<{ readonly kind?: unknown }>(control)) return false;
  return !KINDS_WITHOUT_OUTLINE.has(control.props.kind);
}

// An appendix placed below the control reads as a note under the row, so the row keeps its shape.
function hasNoteBelow({
  fieldAppendix,
  appendixPlacement,
}: Pick<FieldProps, "fieldAppendix" | "appendixPlacement">): boolean {
  return isRenderedNode(fieldAppendix) && appendixPlacement === "below-control";
}

// Only a bare Input without label extras draws its own row; everything else stays stacked.
// The "changed" marker is no extra: the row shows it beside the name, so editing a line never changes its form.
function shapeOf({
  children,
  labelAppendix,
  fieldAppendix,
  appendixPlacement,
  status,
  hideLabel,
}: ShapeInputs): FieldShape | undefined {
  const hasExtras =
    isRenderedNode(labelAppendix) ||
    (isRenderedNode(fieldAppendix) && !hasNoteBelow({ fieldAppendix, appendixPlacement })) ||
    status !== undefined ||
    hideLabel === true;
  if (hasExtras) return undefined;
  const control = findControl(children);
  if (
    !isValidElement<{
      readonly kind?: unknown;
      readonly display?: unknown;
      readonly radioVariant?: unknown;
    }>(control)
  ) {
    return undefined;
  }
  if (control.type === ReferenceInput) return "choice";
  if (control.type === MultiSelectCheckboxes) return "group";
  const { kind, display, radioVariant } = control.props;
  if (kind === "select" && display === "radio" && radioVariant === "card") return "cards";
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

const LABEL_LOOK_STYLE = {
  plain: undefined,
  secondary: "labelSecondary",
  heading: "labelHeading",
  cards: "labelCards",
} as const;

function FieldLabelRow({
  id,
  label,
  required,
  hasError,
  labelAppendix,
  status,
  changed,
  testId,
  look,
  starRequired,
  onLabelPress,
}: Pick<FieldProps, "id" | "label" | "required" | "labelAppendix" | "status" | "changed"> & {
  readonly hasError: boolean;
  /** False where the control itself says "Required" as its placeholder. */
  readonly starRequired: boolean;
  readonly onLabelPress: () => void;
  readonly testId: string | undefined;
  readonly look: "plain" | "secondary" | "heading" | "cards";
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const t = useTranslation();
  const lookStyle = LABEL_LOOK_STYLE[look];
  return (
    <View style={styles.labelRow}>
      <Text
        nativeID={`${id}-label`}
        onPress={onLabelPress}
        role={look === "cards" ? "heading" : undefined}
        style={[
          styles.label,
          lookStyle !== undefined && styles[lookStyle],
          look === "heading" && Platform.OS === "android" && styles.labelHeadingAndroid,
          hasError && styles.labelError,
        ]}
      >
        {label}
      </Text>
      {required === true && starRequired && <Text style={styles.required}>*</Text>}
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

function StackedBody({
  labelElement,
  fieldAppendix,
  appendixPlacement,
  children,
}: Pick<FieldProps, "fieldAppendix" | "appendixPlacement" | "children"> & {
  readonly labelElement: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const above = appendixPlacement === "below-control" ? null : fieldAppendix;
  const below = appendixPlacement === "below-control" ? fieldAppendix : null;
  return (
    <View style={styles.stacked}>
      {labelElement}
      {above}
      {children}
      {below}
    </View>
  );
}

function InlineBody({
  labelElement,
  children,
}: Pick<FieldProps, "children"> & { readonly labelElement: ReactNode }): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  return (
    <View style={[styles.stacked, styles.inlineRow]}>
      <View style={styles.inlineText}>{labelElement}</View>
      {children}
    </View>
  );
}

function chromeOf(
  shape: FieldShape | undefined,
  {
    id,
    label,
    required,
    hasError,
    changed,
    testId,
    outlined,
  }: Pick<FieldProps, "id" | "label" | "required" | "changed" | "testId"> & {
    readonly hasError: boolean;
    readonly outlined: boolean;
  },
): FieldChrome | undefined {
  if (shape === undefined || shape === "group" || shape === "cards") return undefined;
  return {
    shape,
    label,
    labelId: `${id}-label`,
    required: required === true,
    hasError,
    ...(outlined && { outlined }),
    ...(changed === true && {
      changed: { testId: testId !== undefined ? `${testId}-changed` : undefined },
    }),
  };
}

function useGroupMembership({
  id,
  testId,
  shape,
  description,
  issues,
  hasNote,
}: Pick<FieldProps, "id" | "testId" | "description" | "issues"> & {
  readonly shape: FieldShape | undefined;
  readonly hasNote: boolean;
}): {
  readonly position: GroupPosition;
  readonly run: readonly GroupEntry[];
  readonly errorTexts: readonly string[];
  /** The hint to draw as the row's subtitle inside the shared card; undefined when it stands under the card. */
  readonly rowHint: string | undefined;
} {
  const cell = useContext(FieldGroupCellContext);
  const t = useTranslation();
  const hint = plainHintOf(description);
  const errorTexts = fieldIssueTexts(t, issues ?? []);
  const errorsKey = errorTexts.join(ERROR_SEPARATOR);
  const joins = cell !== undefined && ROW_SHAPES.includes(shape) && hint !== null && !hasNote;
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

function CountValue({ id, count }: { readonly id: string; readonly count: number }): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const t = useTranslation();
  return (
    <Text testID={`${id}-count`} style={styles.inlineValue}>
      {t("kumiko.form.selection-count", { count })}
    </Text>
  );
}

function FieldBody(props: {
  readonly field: FieldProps;
  readonly drawnByInput: boolean;
  readonly areaLabel: boolean;
  readonly labelElement: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const { field, labelElement } = props;
  if (props.drawnByInput) {
    // A multi-line input has no name row: its small name sits above the text, with the changed marker.
    return (
      <>
        {props.areaLabel && labelElement !== null && (
          <View style={styles.areaLabel}>{labelElement}</View>
        )}
        {field.children}
      </>
    );
  }
  const counted = countedValuesOf(field.children);
  if (counted !== undefined) {
    return (
      <InlineBody labelElement={labelElement}>
        <CountValue id={field.id} count={counted.length} />
      </InlineBody>
    );
  }
  if (field.layout === "inline") {
    return <InlineBody labelElement={labelElement}>{field.children}</InlineBody>;
  }
  return (
    <StackedBody
      labelElement={labelElement}
      fieldAppendix={field.fieldAppendix}
      appendixPlacement={field.appendixPlacement}
    >
      {field.children}
    </StackedBody>
  );
}

function NotesBelow(props: {
  readonly field: FieldProps;
  readonly hasError: boolean;
  readonly noteBelow: boolean;
  readonly appendixIsDefaultNote: boolean;
  readonly outlined: boolean;
  readonly membership: ReturnType<typeof useGroupMembership>;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const t = useTranslation();
  const { field, membership } = props;
  if (membership.position === "last") {
    return <GroupNotes run={membership.run} hintsInRows={membership.rowHint !== undefined} />;
  }
  if (membership.position !== "alone") return null;
  const errors = props.hasError && (
    <FieldErrors id={field.id} testId={field.testId} texts={membership.errorTexts} />
  );
  if (props.outlined) {
    // M3 supporting text: an error replaces description and default hint, the changed marker stays on the right.
    // Any other appendix (an own config override with its reset) must survive the error.
    const supporting = props.hasError ? (
      <>
        {errors}
        {props.noteBelow && !props.appendixIsDefaultNote && (
          <View style={styles.noteBelow}>{field.fieldAppendix}</View>
        )}
      </>
    ) : (
      <>
        {isRenderedNode(field.description) && asText(field.description, styles.description)}
        {props.noteBelow && <View style={styles.noteBelow}>{field.fieldAppendix}</View>}
      </>
    );
    if (field.changed !== true) return supporting;
    return (
      <View style={styles.supportingRow}>
        <View style={styles.supportingText}>{supporting}</View>
        <Text
          testID={field.testId !== undefined ? `${field.testId}-changed` : undefined}
          style={[styles.changed, styles.changedOutlined]}
        >
          {t("kumiko.form.changed")}
        </Text>
      </View>
    );
  }
  return (
    <>
      {isRenderedNode(field.description) && asText(field.description, styles.description)}
      {errors}
      {props.noteBelow && <View style={styles.noteBelow}>{field.fieldAppendix}</View>}
    </>
  );
}

/** A row that is no field (a group's "select all") but sits in the card of the field rows around it. */
function GroupMemberRow({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const cell = useContext(FieldGroupCellContext);
  const id = useId();
  const report = cell?.report;
  const forget = cell?.forget;
  const cellIndex = cell?.cellIndex;
  useLayoutEffect(() => {
    if (report === undefined || forget === undefined || cellIndex === undefined) return undefined;
    report({ id, testId: undefined, cellIndex, errors: [], hint: undefined });
    return () => forget(id);
  }, [report, forget, cellIndex, id]);
  const position = cell?.position ?? "alone";
  const positionStyle = POSITION_STYLE[position];
  return (
    <View style={[styles.group, positionStyle !== undefined && styles[positionStyle]]}>
      {(position === "middle" || position === "last") && <HairlineRule inset={ROW_TEXT_INSET} />}
      {children}
    </View>
  );
}

function labelLookOf(shape: FieldShape | undefined): "plain" | "secondary" | "heading" | "cards" {
  if (shape === "area") return "secondary";
  if (shape === "cards") return "cards";
  return shape === "group" ? "heading" : "plain";
}

function FieldCard({
  field,
  outlined,
  position,
  subtitle,
  children,
}: {
  readonly field: FieldProps;
  readonly outlined: boolean;
  readonly position: GroupPosition;
  readonly subtitle?: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const positionStyle = POSITION_STYLE[position];
  const cardStyle = [
    styles.group,
    field.layout === "row" && field.accent === true && styles.accent,
    positionStyle !== undefined && styles[positionStyle],
  ];
  return (
    <View style={outlined ? undefined : cardStyle}>
      {(position === "middle" || position === "last") && <HairlineRule inset={ROW_TEXT_INSET} />}
      {children}
      {subtitle !== undefined && (
        <Text
          testID={field.testId !== undefined ? `${field.testId}-subtitle` : undefined}
          style={styles.rowSubtitle}
        >
          {subtitle}
        </Text>
      )}
    </View>
  );
}

// A card list draws its own frame, so the field adds only the heading above and the notes below.
function CardsFieldFrame({
  groupRef,
  testId,
  labelProps,
  labelElement,
  notes,
  children,
}: {
  readonly groupRef: RefObject<HostInstance | null>;
  readonly testId: string | undefined;
  readonly labelProps: { readonly "aria-labelledby": string } | { readonly "aria-label": string };
  readonly labelElement: ReactNode;
  readonly notes: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  return (
    <View ref={groupRef} testID={testId} role="group" {...labelProps} style={styles.field}>
      {labelElement === null ? null : <View style={styles.groupHeader}>{labelElement}</View>}
      {children}
      {notes}
    </View>
  );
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
  const { id, label, required, issues, description, testId } = props;
  const hasError = issues !== undefined && issues.length > 0;
  const shape = shapeOf(props);
  const outlined = isOutlinedOnAndroid(shape, props.children);
  const chrome = chromeOf(shape, {
    id,
    label,
    required,
    hasError,
    changed: props.changed,
    testId,
    outlined,
  });
  const groupRef = useErrorRegistration(id, hasError);
  const controlFocus = useRef<(() => void) | null>(null);
  const noteBelow = shape !== undefined && hasNoteBelow(props);
  const membership = useGroupMembership({
    id,
    testId,
    // An outlined field stands alone: no shared card, no rule between neighbours.
    shape: outlined ? undefined : shape,
    description,
    issues,
    hasNote: noteBelow,
  });
  const { position } = membership;
  // A multi-line input has no name row, so the group is named directly.
  const namedByLabel = props.hideLabel !== true && shape !== "area";
  const labelProps = namedByLabel
    ? ({ "aria-labelledby": `${id}-label` } as const)
    : ({ "aria-label": label } as const);
  const labelElement =
    props.hideLabel === true ? null : (
      <FieldLabelRow
        id={id}
        label={label}
        required={required}
        hasError={hasError}
        labelAppendix={props.labelAppendix}
        status={props.status}
        changed={props.changed}
        testId={testId}
        look={labelLookOf(shape)}
        starRequired={shape !== "area"}
        onLabelPress={() => controlFocus.current?.()}
      />
    );

  if (shape === "cards") {
    return (
      <FieldLabelContext value={label}>
        <CardsFieldFrame
          groupRef={groupRef}
          testId={testId}
          labelProps={labelProps}
          labelElement={labelElement}
          notes={
            <NotesBelow
              field={props}
              hasError={hasError}
              noteBelow={noteBelow}
              appendixIsDefaultNote={defaultNote !== undefined}
              outlined={false}
              membership={membership}
            />
          }
        >
          {props.children}
        </CardsFieldFrame>
      </FieldLabelContext>
    );
  }

  if (shape === "group") {
    return (
      <FieldLabelContext value={label}>
        <View ref={groupRef} testID={testId} role="group" {...labelProps} style={styles.field}>
          {labelElement === null ? null : <View style={styles.groupHeader}>{labelElement}</View>}
          <ToggleInsideListContext value>
            <GroupToggleLookContext value={GroupMemberRow}>{props.children}</GroupToggleLookContext>
          </ToggleInsideListContext>
          <NotesBelow
            field={props}
            hasError={hasError}
            noteBelow={noteBelow}
            appendixIsDefaultNote={defaultNote !== undefined}
            outlined={false}
            membership={membership}
          />
        </View>
      </FieldLabelContext>
    );
  }

  return (
    <FieldLabelContext value={label}>
      <FieldFocusRefContext value={controlFocus}>
        <FieldChromeContext value={chrome}>
          <View
            ref={groupRef}
            testID={testId}
            role="group"
            {...labelProps}
            style={[styles.field, outlined && styles.fieldOutlined]}
          >
            <FieldCard
              field={props}
              outlined={outlined}
              position={position}
              subtitle={membership.rowHint}
            >
              <FieldBody
                field={props}
                drawnByInput={shape !== undefined}
                areaLabel={shape === "area" && !outlined}
                labelElement={labelElement}
              />
            </FieldCard>
            <NotesBelow
              field={props}
              hasError={hasError}
              noteBelow={noteBelow}
              appendixIsDefaultNote={defaultNote !== undefined}
              outlined={outlined}
              membership={membership}
            />
          </View>
        </FieldChromeContext>
      </FieldFocusRefContext>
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
