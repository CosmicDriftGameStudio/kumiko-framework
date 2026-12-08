import {
  isValidElement,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { type HostInstance, StyleSheet, Text, View } from "react-native";
import { ReferenceInput } from "../components/render-field-reference.tsx";
import { fieldIssueText } from "../field-issue-text.ts";
import { useTranslation } from "../i18n.tsx";
import type { FieldProps } from "../primitives.tsx";
import {
  ErrorFieldRegistryContext,
  type FieldChrome,
  FieldChromeContext,
  FieldLabelContext,
  type FieldShape,
} from "./field-context.ts";
import { FieldErrors } from "./field-errors.tsx";
import { FieldGroupCellContext, type GroupEntry, type GroupPosition } from "./field-group.tsx";
import { NativeInput } from "./input.tsx";
import { asText, flattenChildren, HairlineRule, isRenderedNode } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

const fieldStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    field: { gap: 6 },
    group: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      borderWidth: 1,
      borderColor: colors.borderRow,
      overflow: "hidden",
    },
    groupError: { borderColor: colors.destructive },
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
    labelRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
    label: { fontSize: 13, color: colors.foreground, ...font },
    labelError: { color: colors.destructive },
    required: { fontSize: 13, color: colors.destructive, ...font },
    changed: { fontSize: 12, color: colors.statusActive, ...font },
    areaChanged: { paddingHorizontal: 16, paddingTop: 10 },
    description: { fontSize: 13, color: colors.mutedForeground, paddingHorizontal: 16, ...font },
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
  "children" | "labelAppendix" | "fieldAppendix" | "status" | "hideLabel"
>;

// Only a bare Input without label extras draws its own row; everything else stays stacked.
// The "changed" marker is no extra: the row shows it beside the name, so editing a line never changes its form.
function shapeOf({
  children,
  labelAppendix,
  fieldAppendix,
  status,
  hideLabel,
}: ShapeInputs): FieldShape | undefined {
  const hasExtras =
    isRenderedNode(labelAppendix) ||
    isRenderedNode(fieldAppendix) ||
    status !== undefined ||
    hideLabel === true;
  if (hasExtras) return undefined;
  // A reference input is a combobox behind its own component, with its create dialog beside it.
  const control = flattenChildren(children).find(
    (node) => isValidElement(node) && (node.type === NativeInput || node.type === ReferenceInput),
  );
  if (!isValidElement<{ readonly kind?: unknown }>(control)) return undefined;
  if (control.type === ReferenceInput) return "choice";
  const { kind } = control.props;
  return typeof kind === "string" ? SHAPE_BY_KIND[kind] : undefined;
}

/** Under a group of rows: every row's errors first, then every row's hint, each as its own paragraph. */
function GroupNotes({ run }: { readonly run: readonly GroupEntry[] }): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  return (
    <>
      {run
        .filter((entry) => entry.errors.length > 0)
        .map((entry) => (
          <FieldErrors key={entry.id} id={entry.id} testId={entry.testId} texts={entry.errors} />
        ))}
      {run.map((entry) =>
        entry.hint === undefined ? null : (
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
  }: Pick<FieldProps, "id" | "label" | "required" | "changed" | "testId"> & {
    readonly hasError: boolean;
  },
): FieldChrome | undefined {
  if (shape === undefined) return undefined;
  return {
    shape,
    label,
    labelId: `${id}-label`,
    required: required === true,
    hasError,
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
}: Pick<FieldProps, "id" | "testId" | "description" | "issues"> & {
  readonly shape: FieldShape | undefined;
}): {
  readonly position: GroupPosition;
  readonly run: readonly GroupEntry[];
  readonly errorTexts: readonly string[];
} {
  const cell = useContext(FieldGroupCellContext);
  const t = useTranslation();
  const hint = plainHintOf(description);
  const errorTexts = (issues ?? []).map((issue) => fieldIssueText(t, issue));
  const errorsKey = errorTexts.join(ERROR_SEPARATOR);
  const joins = cell !== undefined && ROW_SHAPES.includes(shape) && hint !== null;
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
  if (!joins) return { position: "alone", run: [], errorTexts };
  return { position: cell.position, run: cell.run, errorTexts };
}

function ChangedMarker({ testId }: { readonly testId: string | undefined }): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const t = useTranslation();
  return (
    <Text
      testID={testId !== undefined ? `${testId}-changed` : undefined}
      style={[styles.changed, styles.areaChanged]}
    >
      {t("kumiko.form.changed")}
    </Text>
  );
}

function FieldBody(props: {
  readonly field: FieldProps;
  readonly drawnByInput: boolean;
  readonly areaChanged: boolean;
  readonly labelElement: ReactNode;
}): ReactNode {
  const { field, labelElement } = props;
  if (props.drawnByInput) {
    // A multi-line input has no name row to carry the marker, so it sits above the input.
    return (
      <>
        {props.areaChanged && <ChangedMarker testId={field.testId} />}
        {field.children}
      </>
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
  readonly membership: ReturnType<typeof useGroupMembership>;
}): ReactNode {
  const styles = useThemedStyles(fieldStyles);
  const { field, membership } = props;
  if (membership.position === "last") return <GroupNotes run={membership.run} />;
  if (membership.position !== "alone") return null;
  return (
    <>
      {isRenderedNode(field.description) && asText(field.description, styles.description)}
      {props.hasError && (
        <FieldErrors id={field.id} testId={field.testId} texts={membership.errorTexts} />
      )}
    </>
  );
}

export function NativeField(props: FieldProps): ReactNode {
  const { id, label, required, issues, description, testId } = props;
  const styles = useThemedStyles(fieldStyles);
  const hasError = issues !== undefined && issues.length > 0;
  const shape = shapeOf(props);
  const chrome = chromeOf(shape, {
    id,
    label,
    required,
    hasError,
    changed: props.changed,
    testId,
  });
  const groupRef = useErrorRegistration(id, hasError);
  const membership = useGroupMembership({ id, testId, shape, description, issues });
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
      />
    );

  const positionStyle = POSITION_STYLE[position];
  return (
    <FieldLabelContext value={label}>
      <FieldChromeContext value={chrome}>
        <View ref={groupRef} testID={testId} role="group" {...labelProps} style={styles.field}>
          <View
            style={[
              styles.group,
              props.layout === "row" && props.accent === true && styles.accent,
              hasError && styles.groupError,
              positionStyle !== undefined && styles[positionStyle],
            ]}
          >
            {(position === "middle" || position === "last") && (
              <HairlineRule inset={ROW_TEXT_INSET} />
            )}
            <FieldBody
              field={props}
              drawnByInput={shape !== undefined}
              areaChanged={shape === "area" && props.changed === true}
              labelElement={labelElement}
            />
          </View>
          <NotesBelow field={props} hasError={hasError} membership={membership} />
        </View>
      </FieldChromeContext>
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
