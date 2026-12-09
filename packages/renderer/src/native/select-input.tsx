import { type ReactNode, useContext, useState } from "react";
import { Platform } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { AndroidChoiceDialog } from "./android-dialog.tsx";
import { AndroidPage } from "./android-page.tsx";
import { ChoiceField } from "./choice-field.tsx";
import { ChoiceList, type ChoiceOption, toChoiceOptions } from "./choice-list.tsx";
import { FieldLabelContext } from "./field-context.ts";
import { ActionSheetPresenterContext, choiceSheetOptions } from "./row-action-sheet.ts";
import { NativeSheet } from "./sheet.tsx";
import { useSystemControls } from "./system-controls.ts";

// Beyond this the system sheet gets long to scan and the list sheet takes over.
const SYSTEM_SHEET_MAX_OPTIONS = 8;

// Up to this many options a dialog with radio rows fits; more open a page.
const ANDROID_DIALOG_MAX_OPTIONS = 5;

type SelectProps = Extract<InputProps, { kind: "select" }>;

function withEmptyChoice(
  options: readonly ChoiceOption[],
  emptyLabel: string | undefined,
  required: boolean | undefined,
): readonly ChoiceOption[] {
  if (emptyLabel === undefined || required === true) return options;
  if (options.some((option) => option.value === "")) return options;
  return [{ value: "", label: emptyLabel }, ...options];
}

export function NativeSelectInput(props: SelectProps): ReactNode {
  const t = useTranslation();
  const fieldLabel = useContext(FieldLabelContext);
  const presentSheet = useContext(ActionSheetPresenterContext);
  const { Menu } = useSystemControls();
  const [open, setOpen] = useState(false);
  const options = withEmptyChoice(toChoiceOptions(props.options), props.emptyLabel, props.required);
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
      onPress={(row) => {
        if (Platform.OS !== "ios" || options.length > SYSTEM_SHEET_MAX_OPTIONS) {
          setOpen(true);
          return;
        }
        const labels = options.map((option) => option.label);
        presentSheet(
          choiceSheetOptions(fieldLabel ?? "", labels, t("kumiko.actions.cancel")),
          (index) => {
            const picked = options[index];
            if (picked !== undefined) props.onChange(picked.value);
          },
          row,
        );
      }}
    />
  );
  const pick = (option: ChoiceOption): void => {
    props.onChange(option.value);
    setOpen(false);
  };
  const choices = (
    <ChoiceList
      options={options}
      marker={Platform.OS === "android" ? "radio" : "check"}
      isSelected={(option) => option.value === props.value}
      onPick={pick}
    />
  );
  return (
    <>
      {Menu !== undefined && opensMenu ? (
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
      {Platform.OS === "android" && options.length <= ANDROID_DIALOG_MAX_OPTIONS ? (
        <AndroidChoiceDialog
          visible={open}
          title={fieldLabel ?? ""}
          options={options}
          isSelected={(option) => option.value === props.value}
          onPick={pick}
          onClose={() => setOpen(false)}
        />
      ) : Platform.OS === "android" ? (
        <AndroidPage visible={open} title={fieldLabel ?? ""} onClose={() => setOpen(false)}>
          {choices}
        </AndroidPage>
      ) : (
        /* ponytail: the picker is a second sheet, not a page pushed inside the same sheet; rebuild once sheets get their own stack */
        <NativeSheet
          visible={open}
          title={fieldLabel ?? ""}
          onClose={() => setOpen(false)}
          dismiss="back"
        >
          {choices}
        </NativeSheet>
      )}
    </>
  );
}
