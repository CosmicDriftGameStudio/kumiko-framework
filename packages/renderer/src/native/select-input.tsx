import { type ReactNode, useContext, useState } from "react";
import { Platform } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { AndroidPage } from "./android-page.tsx";
import { ChoiceField } from "./choice-field.tsx";
import { ChoiceList, toChoiceOptions } from "./choice-list.tsx";
import { FieldLabelContext } from "./field-context.ts";
import { ActionSheetPresenterContext, choiceSheetOptions } from "./row-action-sheet.ts";
import { NativeSheet } from "./sheet.tsx";
import { useSystemControls } from "./system-controls.ts";

// Beyond this the system sheet gets long to scan and the list sheet takes over.
const SYSTEM_SHEET_MAX_OPTIONS = 8;

type SelectProps = Extract<InputProps, { kind: "select" }>;

export function NativeSelectInput(props: SelectProps): ReactNode {
  const t = useTranslation();
  const fieldLabel = useContext(FieldLabelContext);
  const presentSheet = useContext(ActionSheetPresenterContext);
  const { Menu } = useSystemControls();
  const [open, setOpen] = useState(false);
  const options = toChoiceOptions(props.options);
  const current = options.find((option) => option.value === props.value);
  const opensMenu =
    Platform.OS !== "android" && Menu !== undefined && options.length <= SYSTEM_SHEET_MAX_OPTIONS;
  const field = (
    <ChoiceField
      opensMenu={opensMenu}
      id={props.id}
      text={current?.label ?? t("kumiko.field.none")}
      showsPlaceholder={current === undefined}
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
  const choices = (
    <ChoiceList
      options={options}
      marker={Platform.OS === "android" ? "radio" : "check"}
      isSelected={(option) => option.value === props.value}
      onPick={(option) => {
        props.onChange(option.value);
        setOpen(false);
      }}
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
      {Platform.OS === "android" ? (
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
