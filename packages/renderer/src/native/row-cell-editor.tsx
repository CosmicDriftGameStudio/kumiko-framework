import { type ReactNode, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { DataTableCellEditor } from "../data-table-view-types.ts";
import { isEmptyCellValue } from "../headless/cell-text.ts";
import type { ListRowViewModel } from "../headless/index.ts";
import type { DataTableProps } from "../primitives.tsx";
import type { ChoiceOption } from "./choice-list.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ChoicePickerSurface, SYSTEM_SHEET_MAX_OPTIONS } from "./select-input.tsx";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const MIN_TAP_SIZE = 44;
const CHEVRON_SIZE = 16;
const EDGE_INSET = 12;

const editorStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    stack: {
      flexShrink: 1,
      maxWidth: "45%",
      alignItems: "flex-end",
      justifyContent: "center",
      paddingRight: EDGE_INSET,
    },
    value: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 4,
      minHeight: MIN_TAP_SIZE,
      minWidth: MIN_TAP_SIZE,
      maxWidth: "100%",
    },
    text: { flexShrink: 1, fontSize: 15, color: colors.mutedForeground, ...font },
    textInvalid: { color: colors.destructive },
    dim: { opacity: 0.4 },
  });
});

export type RowCellEditor = { readonly field: string; readonly editor: DataTableCellEditor };

/** The editable columns of one row, in column order. */
export function cellEditorsOf(
  props: Pick<DataTableProps, "columns" | "cellEditor">,
  row: ListRowViewModel,
): readonly RowCellEditor[] {
  const { cellEditor } = props;
  if (cellEditor === undefined) return [];
  return props.columns.flatMap((col) => {
    const editor = cellEditor(row, col.field);
    return editor === undefined ? [] : [{ field: col.field, editor }];
  });
}

// An empty cell offers its placeholder as a choice unless a value is required, like the web select.
function choicesOf(editor: DataTableCellEditor, empty: boolean): readonly ChoiceOption[] {
  const options: readonly ChoiceOption[] = editor.options;
  return empty
    ? [{ value: "", label: editor.placeholder, disabled: editor.required }, ...options]
    : options;
}

function shownTextOf(editor: DataTableCellEditor, empty: boolean): string {
  if (empty) return editor.placeholder;
  const known = editor.options.find((option) => option.value === editor.value);
  return known?.label ?? editor.value ?? "";
}

const noop = (): void => {};

function CellEditorPicker({
  editor,
  testId,
  locked,
}: {
  readonly editor: DataTableCellEditor;
  readonly testId: string;
  readonly locked: boolean;
}): ReactNode {
  const styles = useThemedStyles(editorStyles);
  const { Menu } = useSystemControls();
  const [open, setOpen] = useState(false);
  const empty = isEmptyCellValue(editor.value);
  const blocked = locked || editor.disabled === true;
  const choices = choicesOf(editor, empty);
  const text = shownTextOf(editor, empty);
  const invalid = empty && editor.required;
  const opensMenu =
    Platform.OS !== "android" && Menu !== undefined && choices.length <= SYSTEM_SHEET_MAX_OPTIONS;
  const pick = (value: string): void => {
    if (value !== (editor.value ?? "")) editor.onChange(value);
  };
  const trigger = (
    <Pressable
      role="button"
      testID={testId}
      accessibilityLabel={editor.ariaLabel}
      accessibilityValue={{ text }}
      accessibilityState={{ disabled: blocked, expanded: open }}
      disabled={blocked}
      onPress={opensMenu ? noop : () => setOpen(true)}
      style={[styles.value, blocked && styles.dim]}
    >
      <Text numberOfLines={1} style={[styles.text, invalid && styles.textInvalid]}>
        {text}
      </Text>
      <ControlSymbol name="chevron-up-down" size={CHEVRON_SIZE} />
    </Pressable>
  );
  return (
    <>
      {Menu !== undefined && opensMenu && !blocked ? (
        <Menu
          actions={choices.map((option) => ({
            id: option.value,
            title: option.label,
            checked: option.value === (editor.value ?? ""),
            disabled: option.disabled === true,
          }))}
          onPick={pick}
        >
          {trigger}
        </Menu>
      ) : (
        trigger
      )}
      {open && !opensMenu && !blocked ? (
        <ChoicePickerSurface
          open
          title={editor.ariaLabel}
          options={choices}
          isSelected={(option) => option.value === (editor.value ?? "")}
          onPick={(option) => {
            setOpen(false);
            pick(option.value);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The values of a row's editable columns at its right edge; a tap opens the choice, never the row. */
export function RowCellEditors({
  editors,
  locked,
  rowTestId,
}: {
  readonly editors: readonly RowCellEditor[];
  /** While the list selects rows the values stay readable but cannot be changed. */
  readonly locked: boolean;
  readonly rowTestId: string;
}): ReactNode {
  const styles = useThemedStyles(editorStyles);
  if (editors.length === 0) return null;
  return (
    <View style={styles.stack}>
      {editors.map(({ field, editor }) => (
        <CellEditorPicker
          key={field}
          editor={editor}
          locked={locked}
          testId={`${rowTestId}-edit-${field}`}
        />
      ))}
    </View>
  );
}
