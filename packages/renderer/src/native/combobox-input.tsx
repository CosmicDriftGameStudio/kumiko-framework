import { type ReactNode, useContext, useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  REFERENCE_COMBOBOX_LIMIT,
  REFERENCE_SEARCH_DEBOUNCE_MS,
} from "../hooks/reference-limits.ts";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { AndroidPage, AndroidSearchBar } from "./android-page.tsx";
import { ChoiceField } from "./choice-field.tsx";
import {
  ChoiceList,
  type ChoiceOption,
  choiceListStyles,
  toChoiceOptions,
} from "./choice-list.tsx";
import { FieldLabelContext } from "./field-context.ts";
import { searchHintOf } from "./header-bridge.ts";
import { fontFamilyStyle } from "./palette.ts";
import { NativeSheet, type SheetProps, SheetTextInput } from "./sheet.tsx";
import { SheetChromeContext } from "./sheet-chrome-context.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const SEARCH_MAX_PLAIN_OPTIONS = 8;

/** A search field only helps with many options, while a search is running, or when more pages load behind it. */
export function showsSearchField(args: {
  readonly optionCount: number;
  readonly query: string;
  readonly loadsMore: boolean;
}): boolean {
  return args.loadsMore || args.query !== "" || args.optionCount > SEARCH_MAX_PLAIN_OPTIONS;
}

type ComboboxProps = Extract<InputProps, { kind: "combobox" }>;

const comboboxStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    note: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
    noteText: { fontSize: 15, color: colors.mutedForeground, ...font },
    createRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    createLabel: { fontSize: 16, fontWeight: "500", color: colors.primary, ...font },
  });
});

function selectedValuesOf(props: ComboboxProps): readonly string[] {
  if (props.multiple === true) return props.value;
  return props.value === "" ? [] : [props.value];
}

// Selected values the options no longer list (an outdated search result) are kept at the end.
function toggledValues(
  options: readonly ChoiceOption[],
  selected: readonly string[],
  toggled: string,
): readonly string[] {
  const next = new Set(selected);
  if (next.has(toggled)) next.delete(toggled);
  else next.add(toggled);
  const listed = options.filter((option) => next.has(option.value)).map((option) => option.value);
  const unlisted = selected.filter(
    (value) => next.has(value) && !options.some((option) => option.value === value),
  );
  return [...listed, ...unlisted];
}

// Like the web trigger: an unknown single value shows the placeholder, unknown multi values show raw.
function fieldText(
  props: ComboboxProps,
  options: readonly ChoiceOption[],
  placeholder: string,
): { readonly text: string; readonly showsPlaceholder: boolean } {
  const labelOf = (value: string): string | undefined =>
    options.find((option) => option.value === value)?.label;
  if (props.multiple === true) {
    const text = props.value.map((value) => labelOf(value) ?? value).join(", ");
    return text === ""
      ? { text: placeholder, showsPlaceholder: true }
      : { text, showsPlaceholder: false };
  }
  const label = labelOf(props.value);
  return label === undefined || label === ""
    ? { text: placeholder, showsPlaceholder: true }
    : { text: label, showsPlaceholder: false };
}

function useDebouncedSearch(query: string, onSearchChange: ComboboxProps["onSearchChange"]): void {
  useEffect(() => {
    if (onSearchChange === undefined) return undefined;
    const timer = setTimeout(() => onSearchChange(query), REFERENCE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, onSearchChange]);
}

function visibleOptions(
  options: readonly ChoiceOption[],
  query: string,
  isRemote: boolean,
): readonly ChoiceOption[] {
  if (isRemote || query === "") return options;
  const needle = query.toLowerCase();
  return options.filter((option) => option.label.toLowerCase().includes(needle));
}

function ListNote({
  loading,
  empty,
  emptyText,
}: {
  readonly loading: boolean;
  readonly empty: boolean;
  readonly emptyText: string;
}): ReactNode {
  const styles = useThemedStyles(comboboxStyles);
  const colors = useNativeTheme();
  const t = useTranslation();
  if (!loading && !empty) return null;
  return (
    <View style={styles.note}>
      {loading ? <ActivityIndicator size="small" color={colors.mutedForeground} /> : null}
      <Text style={styles.noteText}>{loading ? t("kumiko.combobox.loading") : emptyText}</Text>
    </View>
  );
}

function CreateRow({
  onCreate,
  label,
}: {
  readonly onCreate: () => void;
  readonly label: string;
}): ReactNode {
  const styles = useThemedStyles(comboboxStyles);
  const list = useThemedStyles(choiceListStyles);
  const theme = useNativeTheme();
  return (
    <View style={list.group}>
      <Pressable
        role="button"
        accessibilityLabel={label}
        onPress={onCreate}
        style={[list.row, styles.createRow]}
      >
        <ControlSymbol name="plus" size={18} color={theme.primary} />
        <Text style={styles.createLabel}>{label}</Text>
      </Pressable>
    </View>
  );
}

// The system sheet offers creating as a plus in its bar; the drawn sheet keeps a row under the list.
function useCreateOffer(
  props: ComboboxProps,
  close: () => void,
): { readonly addAction: SheetProps["addAction"]; readonly createRow: ReactNode } {
  const t = useTranslation();
  const inSystemSheet = useContext(SheetChromeContext) !== undefined;
  const { onCreate } = props;
  if (onCreate === undefined) return { addAction: undefined, createRow: null };
  const label = props.createLabel ?? t("kumiko.actions.create");
  const createAndClose = (): void => {
    close();
    onCreate();
  };
  return inSystemSheet
    ? { addAction: { label, onPress: createAndClose }, createRow: null }
    : { addAction: undefined, createRow: <CreateRow label={label} onCreate={createAndClose} /> };
}

type PickerProps = {
  readonly combobox: ComboboxProps;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly showsSearch: boolean;
  readonly shown: readonly ChoiceOption[];
  readonly selected: readonly string[];
  readonly onPick: (option: ChoiceOption) => void;
  readonly createRow: ReactNode;
  readonly addAction: SheetProps["addAction"];
};

function ComboboxList(picker: PickerProps): ReactNode {
  const t = useTranslation();
  const onAndroid = Platform.OS === "android";
  return (
    <>
      <ListNote
        loading={picker.combobox.loading === true}
        empty={picker.shown.length === 0}
        emptyText={picker.combobox.emptyText ?? t("kumiko.combobox.empty")}
      />
      <ChoiceList
        options={picker.shown}
        marker={onAndroid && picker.combobox.multiple === true ? "checkbox" : "check"}
        highlight={onAndroid ? picker.query : ""}
        isSelected={(option) => picker.selected.includes(option.value)}
        onPick={picker.onPick}
      />
      {picker.createRow}
    </>
  );
}

function AndroidComboboxPicker(picker: PickerProps): ReactNode {
  const t = useTranslation();
  const fieldLabel = useContext(FieldLabelContext);
  const searchPlaceholder =
    picker.combobox.searchPlaceholder ?? t("kumiko.combobox.search-placeholder");
  return (
    <AndroidPage
      visible={picker.open}
      onClose={picker.onClose}
      title={picker.showsSearch ? undefined : (fieldLabel ?? "")}
      bar={
        picker.showsSearch ? (
          <AndroidSearchBar
            value={picker.query}
            onChangeText={picker.onQueryChange}
            placeholder={searchPlaceholder}
          />
        ) : undefined
      }
    >
      <ComboboxList {...picker} />
    </AndroidPage>
  );
}

function SheetComboboxPicker(picker: PickerProps): ReactNode {
  const t = useTranslation();
  const fieldLabel = useContext(FieldLabelContext);
  const searchPlaceholder =
    picker.combobox.searchPlaceholder ?? t("kumiko.combobox.search-placeholder");
  // The iPhone sheet has the system search field in its bar; the drawn one keeps a field in the content.
  const systemSearch = Platform.OS === "ios";
  return (
    <NativeSheet
      visible={picker.open}
      title={fieldLabel ?? ""}
      onClose={picker.onClose}
      dismiss="back"
      addAction={picker.addAction}
      search={
        picker.showsSearch && systemSearch
          ? { placeholder: searchHintOf(searchPlaceholder), onChangeText: picker.onQueryChange }
          : undefined
      }
    >
      {picker.showsSearch && !systemSearch && (
        <SheetTextInput
          value={picker.query}
          onChangeText={picker.onQueryChange}
          placeholder={searchPlaceholder}
          accessibilityLabel={searchPlaceholder}
        />
      )}
      <ComboboxList {...picker} />
    </NativeSheet>
  );
}

function ComboboxPicker(picker: PickerProps): ReactNode {
  return Platform.OS === "android" ? (
    <AndroidComboboxPicker {...picker} />
  ) : (
    <SheetComboboxPicker {...picker} />
  );
}

export function NativeComboboxInput(props: ComboboxProps): ReactNode {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const isRemote = props.onSearchChange !== undefined;
  useDebouncedSearch(query, props.onSearchChange);
  const options = toChoiceOptions(props.options);
  const shown = visibleOptions(options, query, isRemote);
  const selected = selectedValuesOf(props);
  const { text, showsPlaceholder } = fieldText(
    props,
    options,
    props.placeholder ?? t("kumiko.field.none"),
  );

  const close = (): void => {
    setOpen(false);
    setQuery("");
  };
  const { addAction, createRow } = useCreateOffer(props, close);
  const pick = (option: ChoiceOption): void => {
    if (props.multiple === true) {
      props.onChange(toggledValues(options, props.value, option.value));
      return;
    }
    props.onChange(option.value);
    close();
  };
  // A remote list shorter than the lookup limit is complete, so searching it would find nothing new.
  const mayHaveMore = isRemote && options.length >= REFERENCE_COMBOBOX_LIMIT;
  const showsSearch = showsSearchField({
    optionCount: options.length,
    query,
    loadsMore: mayHaveMore,
  });
  return (
    <>
      <ChoiceField
        id={props.id}
        text={text}
        showsPlaceholder={showsPlaceholder}
        disabled={props.disabled}
        hasError={props.hasError}
        open={open}
        onPress={() => setOpen(true)}
      />
      <ComboboxPicker
        combobox={props}
        open={open}
        onClose={close}
        query={query}
        onQueryChange={setQuery}
        showsSearch={showsSearch}
        shown={shown}
        selected={selected}
        onPick={pick}
        createRow={createRow}
        addAction={addAction}
      />
    </>
  );
}
