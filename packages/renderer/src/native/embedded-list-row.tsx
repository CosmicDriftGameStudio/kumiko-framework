import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { readOnlyCellText } from "../embedded-list-format.ts";
import type { EmbeddedListColumn } from "../embedded-list-types.ts";
import { fieldIssueText } from "../field-issue-text.ts";
import { fileIdsOf } from "../file-ids-of.ts";
import type { FieldIssue } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { NativeField } from "./field.tsx";
import { NativeInput } from "./input.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { useSystemControls } from "./system-controls.ts";
import { DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

type Row = Readonly<Record<string, unknown>>;

const rowStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 44,
      paddingVertical: 10,
      paddingHorizontal: 16,
    },
    body: { flex: 1, gap: 2 },
    title: { fontSize: 17, color: colors.foreground, ...font },
    subtitle: { fontSize: 14, color: colors.mutedForeground, ...font },
    issue: { fontSize: 13, color: colors.destructive, ...font },
    addText: { fontSize: 17, color: colors.primary, ...font },
    addDisabled: { color: colors.mutedForeground },
    note: { fontSize: 14, color: colors.mutedForeground, ...font },
  });
});

export function visibleColumnsOf(
  columns: readonly EmbeddedListColumn[],
  row: Row,
): readonly EmbeddedListColumn[] {
  return columns.filter((column) => column.isHiddenInRow?.(row) !== true);
}

export function rowSummary(
  columns: readonly EmbeddedListColumn[],
  row: Row,
  currency: string,
  locale: string,
  systemLook: boolean,
): { readonly title: string; readonly subtitle: string } {
  const shown = visibleColumnsOf(columns, row)
    .map((column) => ({
      column,
      text: readOnlyCellText(column, row[column.field], currency, locale),
    }))
    .filter((entry) => entry.text !== "");
  const [first, ...rest] = shown;
  return {
    title: first?.text ?? "",
    // The system apps list bare values; the label is for the other platforms, which have no other cue.
    subtitle: rest
      .map((entry) => (systemLook ? entry.text : `${entry.column.label}: ${entry.text}`))
      .join(" · "),
  };
}

export function RowIssueText({
  issues,
}: {
  readonly issues: readonly FieldIssue[] | undefined;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const t = useTranslation();
  if (issues === undefined || issues.length === 0) return null;
  return (
    <View role="alert">
      {issues.map((issue) => (
        <Text key={`${issue.path}:${issue.code}`} style={styles.issue}>
          {fieldIssueText(t, issue)}
        </Text>
      ))}
    </View>
  );
}

export function ListRowButton({
  title,
  subtitle,
  issues,
  onPress,
  testId,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly issues: readonly FieldIssue[] | undefined;
  readonly onPress: () => void;
  readonly testId: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  return (
    <Pressable role="button" testID={testId} style={styles.row} onPress={onPress}>
      <View style={styles.body}>
        <Text numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        {subtitle === "" ? null : (
          <Text numberOfLines={2} style={styles.subtitle}>
            {subtitle}
          </Text>
        )}
        <RowIssueText issues={issues} />
      </View>
      {Platform.OS === "android" ? null : <DisclosureChevron />}
    </Pressable>
  );
}

export function AddRowButton({
  label,
  disabled,
  onPress,
  testId,
}: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly testId: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  return (
    <Pressable
      role="button"
      testID={testId}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={styles.row}
      onPress={onPress}
    >
      <Text style={[styles.addText, disabled && styles.addDisabled]}>{`+ ${label}`}</Text>
    </Pressable>
  );
}

/** Swiping the row reveals a destructive remove capsule; without a binding swipe row the row stays as is. */
export function SwipeToRemove({
  label,
  enabled,
  onRemove,
  children,
}: {
  readonly label: string;
  readonly enabled: boolean;
  readonly onRemove: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const { SwipeRow } = useSystemControls();
  const theme = useNativeTheme();
  if (SwipeRow === undefined || !enabled) return children;
  return (
    <SwipeRow
      fill={{ rest: theme.card, swiped: theme.borderStrong }}
      actions={[
        {
          id: "remove",
          label,
          fill: theme.destructive,
          text: theme.destructiveForeground,
          run: onRemove,
        },
      ]}
    >
      {children}
    </SwipeRow>
  );
}

type CellContext = {
  readonly listId: string;
  readonly rowIndex: number;
  readonly currency: string;
  readonly locale: string;
  readonly disabled: boolean;
  readonly hasError: boolean;
  readonly required: boolean;
};

type InputBase = {
  readonly id: string;
  readonly name: string;
  readonly disabled: boolean;
  readonly required: boolean;
  readonly hasError: boolean;
};

type InputSource = {
  readonly base: InputBase;
  readonly value: unknown;
  readonly cell: CellContext;
  readonly emit: (next: unknown) => void;
};

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
const amountOf = (value: unknown): number | "" => (typeof value === "number" ? value : "");

function textInput(column: EmbeddedListColumn, src: InputSource): InputProps {
  return {
    kind: "text",
    ...src.base,
    readOnly: column.readOnly === true,
    value: textOf(src.value),
    onChange: src.emit,
  };
}

function numberInput(src: InputSource): InputProps {
  return { kind: "number", ...src.base, value: amountOf(src.value), onChange: src.emit };
}

function moneyInput(src: InputSource): InputProps {
  return {
    kind: "money",
    ...src.base,
    currency: src.cell.currency,
    locale: src.cell.locale,
    value: amountOf(src.value),
    onChange: src.emit,
  };
}

function temporalInput(kind: "date" | "timestamp", src: InputSource): InputProps {
  return {
    kind,
    ...src.base,
    locale: src.cell.locale,
    value: textOf(src.value),
    onChange: src.emit,
  };
}

function selectInput(column: EmbeddedListColumn, src: InputSource): InputProps {
  return {
    kind: "select",
    ...src.base,
    value: textOf(src.value),
    onChange: src.emit,
    options: (column.options ?? []).map((option) => ({
      value: option,
      label: column.optionLabels?.[option] ?? option,
    })),
    ...(column.display !== undefined && { display: column.display }),
    ...(column.optionTones !== undefined && { optionTones: column.optionTones }),
  };
}

function referenceInput(column: EmbeddedListColumn, src: InputSource): InputProps {
  return {
    kind: "combobox",
    ...src.base,
    value: textOf(src.value),
    onChange: src.emit,
    options: column.referenceOptions ?? [],
    ...(column.referenceLoading !== undefined && { loading: column.referenceLoading }),
  };
}

function inputPropsFor(
  column: EmbeddedListColumn,
  value: unknown,
  cell: CellContext,
  derived: boolean,
  emit: (next: unknown) => void,
): InputProps | undefined {
  const id = `${cell.listId}-${cell.rowIndex}-${column.field}`;
  const src: InputSource = {
    base: {
      id,
      name: id,
      disabled: cell.disabled || derived,
      required: cell.required,
      hasError: cell.hasError,
    },
    value,
    cell,
    emit,
  };
  switch (column.type) {
    case "text":
      return textInput(column, src);
    case "number":
    case "decimal":
      return numberInput(src);
    case "money":
      return moneyInput(src);
    case "boolean":
      return { kind: "boolean", ...src.base, value: value === true, onChange: emit };
    case "date":
    case "timestamp":
      return temporalInput(column.type, src);
    case "select":
      return selectInput(column, src);
    case "reference":
      return referenceInput(column, src);
    case "images":
    case "files":
      return undefined;
    default: {
      const exhaustiveCheck: never = column.type;
      return exhaustiveCheck;
    }
  }
}

export function CellEditor({
  column,
  row,
  cell,
  issues,
  onChange,
}: {
  readonly column: EmbeddedListColumn;
  readonly row: Row;
  readonly cell: Omit<CellContext, "hasError" | "required">;
  readonly issues: readonly FieldIssue[] | undefined;
  readonly onChange: (field: string, value: unknown) => void;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const derived = column.isDerivedInRow?.(row) ?? column.derived;
  const required = column.isRequiredInRow?.(row) ?? column.required;
  const value = row[column.field];
  const input = inputPropsFor(
    column,
    value,
    { ...cell, hasError: (issues?.length ?? 0) > 0, required },
    derived || column.readOnly === true,
    (next) => onChange(column.field, next),
  );
  if (input === undefined) {
    return (
      <View>
        <ReportGap name={`EmbeddedListInput ${column.type}`} />
        <Text style={styles.note}>{`${column.label}: ${fileIdsOf(value).length}`}</Text>
      </View>
    );
  }
  return (
    <NativeField
      id={input.id}
      label={column.label}
      required={required}
      {...(issues !== undefined && { issues })}
    >
      <NativeInput {...input} />
    </NativeField>
  );
}
