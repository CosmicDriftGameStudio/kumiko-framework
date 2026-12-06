import { type ReactNode, useContext, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { REFERENCE_SEARCH_DEBOUNCE_MS } from "../hooks/reference-limits.ts";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { NativeButton } from "./button.tsx";
import { ChoiceField } from "./choice-field.tsx";
import { ChoiceList, type ChoiceOption, toChoiceOptions } from "./choice-list.tsx";
import { FieldLabelContext } from "./field-context.ts";
import { fontFamilyStyle } from "./palette.ts";
import { NativeSheet, SheetTextInput } from "./sheet.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

type ComboboxProps = Extract<InputProps, { kind: "combobox" }>;

const comboboxStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    note: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
    noteText: { fontSize: 15, color: colors.mutedForeground, ...font },
    create: { minHeight: 44, justifyContent: "center" },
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

function SheetFooter({
  onCreate,
  createLabel,
  onDone,
}: {
  readonly onCreate: (() => void) | undefined;
  readonly createLabel: string;
  readonly onDone: (() => void) | undefined;
}): ReactNode {
  const styles = useThemedStyles(comboboxStyles);
  const t = useTranslation();
  return (
    <>
      {onCreate === undefined ? null : (
        <Pressable role="button" onPress={onCreate} style={styles.create}>
          <Text style={styles.createLabel}>{`+ ${createLabel}`}</Text>
        </Pressable>
      )}
      {onDone === undefined ? null : (
        <NativeButton variant="primary" onClick={onDone}>
          {t("kumiko.dialog.close")}
        </NativeButton>
      )}
    </>
  );
}

export function NativeComboboxInput(props: ComboboxProps): ReactNode {
  const t = useTranslation();
  const fieldLabel = useContext(FieldLabelContext);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const multiple = props.multiple === true;
  const isRemote = props.onSearchChange !== undefined;
  useDebouncedSearch(query, props.onSearchChange);
  const options = toChoiceOptions(props.options);
  const shown = visibleOptions(options, query, isRemote);
  const selected = selectedValuesOf(props);
  const { text, showsPlaceholder } = fieldText(
    props,
    options,
    props.placeholder ?? t("kumiko.combobox.placeholder"),
  );

  const close = (): void => {
    setOpen(false);
    setQuery("");
  };
  const pick = (option: ChoiceOption): void => {
    if (props.multiple === true) {
      props.onChange(toggledValues(options, props.value, option.value));
      return;
    }
    props.onChange(option.value);
    close();
  };
  const create = props.onCreate;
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
      <NativeSheet
        visible={open}
        title={fieldLabel ?? ""}
        onClose={close}
        footer={
          create === undefined && !multiple ? undefined : (
            <SheetFooter
              onCreate={
                create === undefined
                  ? undefined
                  : () => {
                      close();
                      create();
                    }
              }
              createLabel={props.createLabel ?? t("kumiko.actions.create")}
              onDone={multiple ? close : undefined}
            />
          )
        }
      >
        <SheetTextInput
          value={query}
          onChangeText={setQuery}
          placeholder={props.searchPlaceholder ?? t("kumiko.combobox.search-placeholder")}
          accessibilityLabel={props.searchPlaceholder ?? t("kumiko.combobox.search-placeholder")}
        />
        <ListNote
          loading={props.loading === true}
          empty={shown.length === 0}
          emptyText={props.emptyText ?? t("kumiko.combobox.empty")}
        />
        <ChoiceList
          options={shown}
          isSelected={(option) => selected.includes(option.value)}
          onPick={pick}
        />
      </NativeSheet>
    </>
  );
}
