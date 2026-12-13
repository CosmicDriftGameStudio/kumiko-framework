import { type ReactNode, useContext, useState } from "react";
import { Platform } from "react-native";
import { withEmptyOption } from "../headless/with-empty-option.ts";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { AndroidChoiceDialog } from "./android-dialog.tsx";
import { AndroidPage } from "./android-page.tsx";
import { ChoiceCards } from "./choice-cards.tsx";
import { ChoiceField } from "./choice-field.tsx";
import { ChoiceList, type ChoiceOption, toChoiceOptions } from "./choice-list.tsx";
import { FieldLabelContext } from "./field-context.ts";
import { ActionSheetPresenterContext, choiceSheetOptions } from "./row-action-sheet.ts";
import { NativeSheet } from "./sheet.tsx";
import { useSystemControls } from "./system-controls.ts";

// Beyond this the system sheet gets long to scan and the list sheet takes over.
export const SYSTEM_SHEET_MAX_OPTIONS = 8;

// Up to this many options a dialog with radio rows fits; more open a page.
const ANDROID_DIALOG_MAX_OPTIONS = 5;

const noop = (): void => {};

type SelectProps = Extract<InputProps, { kind: "select" }>;

type ChoicePickerSurfaceProps = {
  readonly open: boolean;
  readonly title: string;
  readonly options: readonly ChoiceOption[];
  readonly isSelected: (option: ChoiceOption) => boolean;
  readonly onPick: (option: ChoiceOption) => void;
  readonly onClose: () => void;
};

export function ChoicePickerSurface({
  open,
  title,
  options,
  isSelected,
  onPick,
  onClose,
}: ChoicePickerSurfaceProps): ReactNode {
  if (Platform.OS === "android" && options.length <= ANDROID_DIALOG_MAX_OPTIONS) {
    return (
      <AndroidChoiceDialog
        visible={open}
        title={title}
        options={options}
        isSelected={isSelected}
        onPick={onPick}
        onClose={onClose}
      />
    );
  }
  const choices = (
    <ChoiceList
      options={options}
      marker={Platform.OS === "android" ? "radio" : "check"}
      isSelected={isSelected}
      onPick={onPick}
    />
  );
  if (Platform.OS === "android") {
    return (
      <AndroidPage visible={open} title={title} onClose={onClose}>
        {choices}
      </AndroidPage>
    );
  }
  return (
    /* ponytail: the picker is a second sheet, not a page pushed inside the same sheet; rebuild once sheets get their own stack */
    <NativeSheet visible={open} title={title} onClose={onClose} dismiss="back">
      {choices}
    </NativeSheet>
  );
}

export function NativeSelectInput(props: SelectProps): ReactNode {
  const t = useTranslation();
  const fieldLabel = useContext(FieldLabelContext);
  const presentSheet = useContext(ActionSheetPresenterContext);
  const { Menu } = useSystemControls();
  const [open, setOpen] = useState(false);
  const options: readonly ChoiceOption[] = withEmptyOption(
    toChoiceOptions(props.options),
    props.emptyLabel,
    props.required,
  );
  if (props.display === "radio" && props.radioVariant === "card") {
    return (
      <ChoiceCards
        id={props.id}
        options={options}
        value={props.value}
        tones={props.optionTones}
        disabled={props.disabled}
        onPick={(option) => props.onChange(option.value)}
      />
    );
  }
  const current = options.find((option) => option.value === props.value);
  const showsEmpty =
    current === undefined || (current.value === "" && props.emptyLabel !== undefined);
  const opensMenu =
    Platform.OS !== "android" && Menu !== undefined && options.length <= SYSTEM_SHEET_MAX_OPTIONS;
  const field = (
    <ChoiceField
      opensMenu={opensMenu}
      id={props.id}
      text={showsEmpty ? (props.emptyLabel ?? t("kumiko.field.none")) : current.label}
      showsPlaceholder={showsEmpty}
      disabled={props.disabled}
      hasError={props.hasError}
      open={open}
      onPress={
        // The system menu opens by itself; a second sheet from the same tap would cover it.
        opensMenu
          ? noop
          : (row) => {
              if (Platform.OS !== "ios" || options.length > SYSTEM_SHEET_MAX_OPTIONS) {
                setOpen(true);
                return;
              }
              presentSheet(
                choiceSheetOptions(fieldLabel ?? "", options, t("kumiko.actions.cancel")),
                (index) => {
                  const picked = options[index];
                  if (picked !== undefined && picked.disabled !== true)
                    props.onChange(picked.value);
                },
                row,
              );
            }
      }
    />
  );
  const pick = (option: ChoiceOption): void => {
    props.onChange(option.value);
    setOpen(false);
  };
  return (
    <>
      {Menu !== undefined && opensMenu && props.disabled !== true ? (
        <Menu
          actions={options.map((option) => ({
            id: option.value,
            title: option.label,
            checked: option.value === props.value,
            disabled: option.disabled === true,
          }))}
          onPick={props.onChange}
        >
          {field}
        </Menu>
      ) : (
        field
      )}
      <ChoicePickerSurface
        open={open}
        title={fieldLabel ?? ""}
        options={options}
        isSelected={(option) => option.value === props.value}
        onPick={pick}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
