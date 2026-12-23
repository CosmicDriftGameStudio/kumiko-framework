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
import { searchHintOf } from "./header-spec.ts";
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
  const text =
    props.multiple === true
      ? props.value.map((value) => labelOf(value) ?? value).join(", ")
      : (labelOf(props.value) ?? "");
  return text === ""
    ? { text: placeholder, showsPlaceholder: true }
    : { text, showsPlaceholder: false };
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

function ComboboxSurface({
  open,
  onClose,
  title,
  query,
  onQueryChange,
  showsSearch,
  searchPlaceholder,
  addAction,
  children,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly showsSearch: boolean;
  readonly searchPlaceholder: string;
  readonly addAction: SheetProps["addAction"];
  readonly children: ReactNode;
}): ReactNode {
  const searchField = { value: query, onChangeText: onQueryChange, placeholder: searchPlaceholder };
  if (Platform.OS === "android") {
    return (
      <AndroidPage
        visible={open}
        onClose={onClose}
        title={showsSearch ? undefined : title}
        bar={showsSearch ? <AndroidSearchBar {...searchField} /> : undefined}
      >
        {children}
      </AndroidPage>
    );
  }
  // The iPhone sheet has the system search field in its bar; the drawn one keeps a field in the content.
  const systemSearch = Platform.OS === "ios";
  return (
    <NativeSheet
      visible={open}
      title={title}
      onClose={onClose}
      dismiss="back"
      addAction={addAction}
      search={
        showsSearch && systemSearch
          ? { placeholder: searchHintOf(searchPlaceholder), onChangeText: onQueryChange }
          : undefined
      }
    >
      {showsSearch && !systemSearch && (
        <SheetTextInput {...searchField} accessibilityLabel={searchPlaceholder} />
      )}
      {children}
    </NativeSheet>
  );
}

export function NativeComboboxInput(props: ComboboxProps): ReactNode {
  const styles = useThemedStyles(comboboxStyles);
  const colors = useNativeTheme();
  const t = useTranslation();
  const fieldLabel = useContext(FieldLabelContext) ?? "";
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
  const showsSearch = showsSearchField({
    optionCount: options.length,
    query,
    loadsMore: isRemote && options.length >= REFERENCE_COMBOBOX_LIMIT,
  });
  const onAndroid = Platform.OS === "android";
  const loading = props.loading === true;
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
      <ComboboxSurface
        open={open}
        onClose={close}
        title={fieldLabel}
        query={query}
        onQueryChange={setQuery}
        showsSearch={showsSearch}
        searchPlaceholder={props.searchPlaceholder ?? t("kumiko.combobox.search-placeholder")}
        addAction={addAction}
      >
        {loading || shown.length === 0 ? (
          <View style={styles.note}>
            {loading ? <ActivityIndicator size="small" color={colors.mutedForeground} /> : null}
            <Text style={styles.noteText}>
              {loading
                ? t("kumiko.combobox.loading")
                : (props.emptyText ?? t("kumiko.combobox.empty"))}
            </Text>
          </View>
        ) : null}
        <ChoiceList
          options={shown}
          marker={onAndroid && props.multiple === true ? "checkbox" : "check"}
          highlight={onAndroid ? query : ""}
          isSelected={(option) => selected.includes(option.value)}
          onPick={pick}
        />
        {createRow}
      </ComboboxSurface>
    </>
  );
}
