import { type ReactNode, useContext, useState } from "react";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { ChoiceField } from "./choice-field.tsx";
import { ChoiceList, toChoiceOptions } from "./choice-list.tsx";
import { FieldLabelContext } from "./field-context.ts";
import { NativeSheet } from "./sheet.tsx";

type SelectProps = Extract<InputProps, { kind: "select" }>;

export function NativeSelectInput(props: SelectProps): ReactNode {
  const t = useTranslation();
  const fieldLabel = useContext(FieldLabelContext);
  const [open, setOpen] = useState(false);
  const options = toChoiceOptions(props.options);
  const current = options.find((option) => option.value === props.value);
  return (
    <>
      <ChoiceField
        id={props.id}
        text={current?.label ?? t("kumiko.field.none")}
        showsPlaceholder={current === undefined}
        disabled={props.disabled}
        hasError={props.hasError}
        open={open}
        onPress={() => setOpen(true)}
      />
      {/* ponytail: the picker is a second sheet, not a page pushed inside the same sheet; rebuild once sheets get their own stack */}
      <NativeSheet
        visible={open}
        title={fieldLabel ?? ""}
        onClose={() => setOpen(false)}
        dismiss="back"
      >
        <ChoiceList
          options={options}
          isSelected={(option) => option.value === props.value}
          onPick={(option) => {
            props.onChange(option.value);
            setOpen(false);
          }}
        />
      </NativeSheet>
    </>
  );
}
