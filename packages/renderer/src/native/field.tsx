import {
  isValidElement,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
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
import { NativeInput } from "./input.tsx";
import { asText, flattenChildren, isRenderedNode } from "./layout-helpers.tsx";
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
    accent: { borderLeftWidth: 2, borderLeftColor: colors.primary },
    stacked: { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
    inlineRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    inlineText: { flex: 1, gap: 4 },
    labelRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
    label: { fontSize: 13, color: colors.foreground, ...font },
    labelError: { color: colors.destructive },
    required: { fontSize: 13, color: colors.destructive, ...font },
    changed: { fontSize: 12, color: colors.statusActive, ...font },
    description: { fontSize: 13, color: colors.mutedForeground, paddingHorizontal: 16, ...font },
    error: { fontSize: 13, color: colors.destructive, ...font },
    errors: { gap: 2, paddingHorizontal: 16 },
    statusPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, marginLeft: "auto" },
    statusText: { fontSize: 12, fontWeight: "500", ...font },
  });
});

const SHAPE_BY_KIND: Readonly<Record<string, FieldShape>> = {
  text: "line",
  email: "line",
  password: "line",
  number: "line",
  code: "line",
  textarea: "area",
  select: "choice",
  combobox: "choice",
  boolean: "switch",
};

type ShapeInputs = Pick<
  FieldProps,
  "children" | "labelAppendix" | "fieldAppendix" | "status" | "changed" | "hideLabel"
>;

// Only a bare Input without label extras draws its own row; everything else stays stacked.
function shapeOf({
  children,
  labelAppendix,
  fieldAppendix,
  status,
  changed,
  hideLabel,
}: ShapeInputs): FieldShape | undefined {
  const hasExtras =
    isRenderedNode(labelAppendix) ||
    isRenderedNode(fieldAppendix) ||
    status !== undefined ||
    changed === true ||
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
  }: Pick<FieldProps, "id" | "label" | "required"> & {
    readonly hasError: boolean;
  },
): FieldChrome | undefined {
  if (shape === undefined) return undefined;
  return { shape, label, labelId: `${id}-label`, required: required === true, hasError };
}

export function NativeField(props: FieldProps): ReactNode {
  const { id, label, required, issues, description, children, layout = "stacked", testId } = props;
  const styles = useThemedStyles(fieldStyles);
  const hasError = issues !== undefined && issues.length > 0;
  const shape = shapeOf(props);
  const chrome = chromeOf(shape, { id, label, required, hasError });
  const groupRef = useErrorRegistration(id, hasError);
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

  let body: ReactNode;
  if (shape !== undefined) {
    body = children;
  } else if (layout === "inline") {
    body = <InlineBody labelElement={labelElement}>{children}</InlineBody>;
  } else {
    body = (
      <StackedBody
        labelElement={labelElement}
        fieldAppendix={props.fieldAppendix}
        appendixPlacement={props.appendixPlacement}
      >
        {children}
      </StackedBody>
    );
  }
  // ponytail: neighbouring fields without a hint are not joined into one group
  return (
    <FieldLabelContext value={label}>
      <FieldChromeContext value={chrome}>
        <View ref={groupRef} testID={testId} role="group" {...labelProps} style={styles.field}>
          <View
            style={[
              styles.group,
              layout === "row" && props.accent === true && styles.accent,
              hasError && styles.groupError,
            ]}
          >
            {body}
          </View>
          {isRenderedNode(description) && asText(description, styles.description)}
          {hasError && <FieldErrors id={id} testId={testId} issues={issues} />}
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
