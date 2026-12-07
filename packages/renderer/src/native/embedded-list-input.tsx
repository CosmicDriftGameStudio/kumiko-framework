import { type ReactNode, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { formatTotalValue } from "../embedded-list-format.ts";
import type { EmbeddedListInputProps } from "../embedded-list-types.ts";
import { useOptionalLocale } from "../i18n.tsx";
import { NativeButton } from "./button.tsx";
import {
  AddRowButton,
  CellEditor,
  ListRowButton,
  RowIssueText,
  rowSummary,
  SwipeToRemove,
  visibleColumnsOf,
} from "./embedded-list-row.tsx";
import { NativeKeyValueList } from "./key-value-list.tsx";
import { RuledRows } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { NativeSheet } from "./sheet.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const listStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { gap: 8 },
    group: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).lg + 4,
      overflow: "hidden",
    },
    empty: { fontSize: 15, color: colors.mutedForeground, padding: 16, ...font },
    issues: { paddingHorizontal: 16 },
    fields: { gap: 12 },
    actions: { gap: 4, marginTop: 8 },
  });
});

const DEFAULT_CURRENCY = "EUR";
const DEFAULT_LOCALE = "en";

function UnsupportedPropGaps({ props }: { readonly props: EmbeddedListInputProps }): ReactNode {
  return props.onPasteCells === undefined ? null : (
    <ReportGap name="EmbeddedListInput onPasteCells" />
  );
}

function ListIssues({
  issues,
}: {
  readonly issues: EmbeddedListInputProps["listIssues"];
}): ReactNode {
  const styles = useThemedStyles(listStyles);
  return (
    <View style={styles.issues}>
      <RowIssueText issues={issues} />
    </View>
  );
}

function RowSheetActions({
  props,
  rowIndex,
  close,
  select,
}: {
  readonly props: EmbeddedListInputProps;
  readonly rowIndex: number;
  readonly close: () => void;
  readonly select: (index: number) => void;
}): ReactNode {
  const styles = useThemedStyles(listStyles);
  const rowCount = props.rows.length;
  const canRemove = rowCount > (props.minItems ?? 0);
  const canDuplicate = props.maxItems === undefined || rowCount < props.maxItems;
  const move = (to: number): void => {
    props.onMoveRow(rowIndex, to);
    select(to);
  };
  return (
    <View style={styles.actions}>
      <NativeButton
        variant="secondary"
        width="full"
        disabled={!canDuplicate}
        onClick={() => props.onDuplicateRow(rowIndex)}
        testId={props.testId === undefined ? undefined : `${props.testId}-duplicate`}
      >
        {props.duplicateLabel}
      </NativeButton>
      <NativeButton
        variant="secondary"
        width="full"
        disabled={rowIndex === 0}
        onClick={() => move(rowIndex - 1)}
        testId={props.testId === undefined ? undefined : `${props.testId}-move-up`}
      >
        {props.moveUpLabel}
      </NativeButton>
      <NativeButton
        variant="secondary"
        width="full"
        disabled={rowIndex === rowCount - 1}
        onClick={() => move(rowIndex + 1)}
        testId={props.testId === undefined ? undefined : `${props.testId}-move-down`}
      >
        {props.moveDownLabel}
      </NativeButton>
      <NativeButton
        variant="danger-ghost"
        width="full"
        disabled={!canRemove}
        onClick={() => {
          close();
          props.onRemoveRow(rowIndex);
        }}
        testId={props.testId === undefined ? undefined : `${props.testId}-remove`}
      >
        {props.removeLabel}
      </NativeButton>
    </View>
  );
}

function RowSheet({
  props,
  rowIndex,
  showControls,
  currency,
  locale,
  close,
  select,
}: {
  readonly props: EmbeddedListInputProps;
  readonly rowIndex: number;
  readonly showControls: boolean;
  readonly currency: string;
  readonly locale: string;
  readonly close: () => void;
  readonly select: (index: number) => void;
}): ReactNode {
  const styles = useThemedStyles(listStyles);
  const row = props.rows[rowIndex];
  if (row === undefined) return null;
  const { title } = rowSummary(props.columns, row, currency, locale);
  const cell = {
    listId: props.id,
    rowIndex,
    currency,
    locale,
    disabled: props.disabled === true,
  };
  return (
    <NativeSheet
      visible
      title={title === "" ? String(rowIndex + 1) : title}
      onClose={close}
      testID={props.testId === undefined ? undefined : `${props.testId}-sheet`}
    >
      <View style={styles.fields}>
        {visibleColumnsOf(props.columns, row).map((column) => (
          <CellEditor
            key={column.field}
            column={column}
            row={row}
            cell={cell}
            issues={props.cellIssues?.[`${rowIndex}.${column.field}`]}
            onChange={(field, value) => props.onCellChange(rowIndex, field, value)}
          />
        ))}
      </View>
      {showControls ? (
        <RowSheetActions props={props} rowIndex={rowIndex} close={close} select={select} />
      ) : null}
    </NativeSheet>
  );
}

function RowList({
  props,
  showControls,
  currency,
  locale,
  open,
}: {
  readonly props: EmbeddedListInputProps;
  readonly showControls: boolean;
  readonly currency: string;
  readonly locale: string;
  readonly open: (index: number) => void;
}): ReactNode {
  const canRemove = showControls && props.rows.length > (props.minItems ?? 0);
  return (
    <RuledRows>
      {props.rows.map((row, rowIndex) => {
        const { title, subtitle } = rowSummary(props.columns, row, currency, locale);
        return (
          <SwipeToRemove
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no caller-guaranteed stable id; fields are controlled and the swipe row closes before it removes, so no row state survives on a shifted index.
            key={rowIndex}
            label={props.removeLabel}
            enabled={canRemove}
            onRemove={() => props.onRemoveRow(rowIndex)}
          >
            <ListRowButton
              title={title === "" ? String(rowIndex + 1) : title}
              subtitle={subtitle}
              issues={props.rowIssues?.[rowIndex]}
              onPress={() => open(rowIndex)}
              testId={props.testId === undefined ? undefined : `${props.testId}-row-${rowIndex}`}
            />
          </SwipeToRemove>
        );
      })}
    </RuledRows>
  );
}

export function NativeEmbeddedListInput(props: EmbeddedListInputProps): ReactNode {
  const styles = useThemedStyles(listStyles);
  const locale = useOptionalLocale() ?? DEFAULT_LOCALE;
  const currency = props.currency ?? DEFAULT_CURRENCY;
  const [editing, setEditing] = useState<number | undefined>(undefined);
  const showControls = props.disabled !== true && props.fixedRows !== true;
  const canAdd = props.maxItems === undefined || props.rows.length < props.maxItems;
  const isEmpty = props.rows.length === 0;
  const addRow = (): void => {
    const newIndex = props.rows.length;
    props.onAddRow();
    setEditing(newIndex);
  };
  const addId = props.testId === undefined ? undefined : `${props.testId}-add`;
  return (
    <View testID={props.testId} style={styles.root}>
      <UnsupportedPropGaps props={props} />
      <View style={styles.group}>
        {isEmpty ? <Text style={styles.empty}>{props.emptyLabel}</Text> : null}
        <RowList
          props={props}
          showControls={showControls}
          currency={currency}
          locale={locale}
          open={setEditing}
        />
        {showControls && (
          <AddRowButton
            label={isEmpty ? props.emptyCtaLabel : props.addLabel}
            disabled={!canAdd}
            onPress={addRow}
            testId={addId}
          />
        )}
      </View>
      {props.totals === undefined || props.totals.length === 0 ? null : (
        <NativeKeyValueList
          rows={props.totals.map((total) => ({
            key: total.field,
            label: total.label,
            value: formatTotalValue(total, props.columns, currency, locale),
          }))}
        />
      )}
      <ListIssues issues={props.listIssues} />
      {editing === undefined ? null : (
        <RowSheet
          props={props}
          rowIndex={editing}
          showControls={showControls}
          currency={currency}
          locale={locale}
          close={() => setEditing(undefined)}
          select={setEditing}
        />
      )}
    </View>
  );
}
