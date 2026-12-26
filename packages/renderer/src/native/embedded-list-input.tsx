import { type ReactNode, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { formatTotalValue } from "../embedded-list-format.ts";
import type { EmbeddedListInputProps } from "../embedded-list-types.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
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
import { fontFamilyStyle } from "./palette.ts";
import { NativeSheet } from "./sheet.tsx";
import { isSystemLook } from "./system-look.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

// The field around the list already draws the card and its inset.
const styles = StyleSheet.create({
  root: { gap: 8 },
  fields: { gap: 12 },
  actions: { gap: 4, marginTop: 8 },
});

const emptyStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    empty: {
      fontSize: 15,
      color: colors.mutedForeground,
      paddingVertical: 8,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

const DEFAULT_CURRENCY = "EUR";
const DEFAULT_LOCALE = "en";

/** A row without a value yet is named after what goes into its first column. */
function fallbackTitle(
  props: EmbeddedListInputProps,
  row: EmbeddedListInputProps["rows"][number],
  rowIndex: number,
): string {
  return visibleColumnsOf(props.columns, row)[0]?.label ?? String(rowIndex + 1);
}

function ListIssues({
  issues,
}: {
  readonly issues: EmbeddedListInputProps["listIssues"];
}): ReactNode {
  return <RowIssueText issues={issues} />;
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
  const t = useTranslation();
  const rowCount = props.rows.length;
  const hasSiblings = rowCount > 1;
  const canRemove = rowCount > (props.minItems ?? 0);
  const canDuplicate = props.maxItems === undefined || rowCount < props.maxItems;
  const move = (to: number): void => {
    props.onMoveRow(rowIndex, to);
    select(to);
  };
  return (
    <View style={styles.actions}>
      {hasSiblings && canDuplicate && (
        <NativeButton
          variant="secondary"
          width="full"
          onClick={() => props.onDuplicateRow(rowIndex)}
          testId={props.testId === undefined ? undefined : `${props.testId}-duplicate`}
        >
          {props.duplicateLabel}
        </NativeButton>
      )}
      {rowIndex > 0 && (
        <NativeButton
          variant="secondary"
          width="full"
          onClick={() => move(rowIndex - 1)}
          testId={props.testId === undefined ? undefined : `${props.testId}-move-up`}
        >
          {props.moveUpLabel}
        </NativeButton>
      )}
      {rowIndex < rowCount - 1 && (
        <NativeButton
          variant="secondary"
          width="full"
          onClick={() => move(rowIndex + 1)}
          testId={props.testId === undefined ? undefined : `${props.testId}-move-down`}
        >
          {props.moveDownLabel}
        </NativeButton>
      )}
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
        {t("kumiko.native.embedded-list.remove")}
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
  const t = useTranslation();
  const system = isSystemLook(useNativeTheme());
  const row = props.rows[rowIndex];
  if (row === undefined) return null;
  const { title } = rowSummary(props.columns, row, currency, locale, system);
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
      title={title === "" ? fallbackTitle(props, row, rowIndex) : title}
      closeLabel={t("kumiko.actions.done")}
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
  const t = useTranslation();
  const system = isSystemLook(useNativeTheme());
  const canRemove = showControls && props.rows.length > (props.minItems ?? 0);
  return (
    <RuledRows>
      {props.rows.map((row, rowIndex) => {
        const { title, subtitle } = rowSummary(props.columns, row, currency, locale, system);
        return (
          <SwipeToRemove
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no caller-guaranteed stable id; fields are controlled and the swipe row closes before it removes, so no row state survives on a shifted index.
            key={rowIndex}
            label={t("kumiko.native.embedded-list.remove")}
            enabled={canRemove}
            onRemove={() => props.onRemoveRow(rowIndex)}
          >
            <ListRowButton
              title={title === "" ? fallbackTitle(props, row, rowIndex) : title}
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
  const t = useTranslation();
  const emptyText = useThemedStyles(emptyStyles).empty;
  const locale = useOptionalLocale() ?? DEFAULT_LOCALE;
  const currency = props.currency ?? DEFAULT_CURRENCY;
  const [editing, setEditing] = useState<number | undefined>(undefined);
  const showControls = props.disabled !== true && props.fixedRows !== true;
  const canAdd = props.maxItems === undefined || props.rows.length < props.maxItems;
  const column = props.columns[0]?.label;
  const addLabel =
    column === undefined ? props.addLabel : t("kumiko.native.embedded-list.add", { column });
  const addRow = (): void => {
    const newIndex = props.rows.length;
    props.onAddRow();
    setEditing(newIndex);
  };
  const addId = props.testId === undefined ? undefined : `${props.testId}-add`;
  return (
    <View testID={props.testId} style={styles.root}>
      <View>
        <RowList
          props={props}
          showControls={showControls}
          currency={currency}
          locale={locale}
          open={setEditing}
        />
        {/* Without the add button an empty list would be a blank field. */}
        {!showControls && props.rows.length === 0 ? (
          <Text style={emptyText}>{props.emptyLabel}</Text>
        ) : null}
        {showControls && (
          <AddRowButton label={addLabel} disabled={!canAdd} onPress={addRow} testId={addId} />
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
