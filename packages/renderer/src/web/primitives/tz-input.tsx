// TzInput (kind:"tz") — standalone IANA-zone picker for `tz`-typed fields
// Same searchable-combobox UX as the zone half of
// LocatedTimestampInput, shared TZ_OPTIONS source.

import type { ReactNode } from "react";
import { TZ_OPTIONS } from "../../headless/format/tz-options.ts";
import { useTranslation } from "../../index.ts";
import { ComboboxInput } from "./combobox.tsx";

export type TzInputProps = {
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly onChange: (v: string | undefined) => void;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly hasError?: boolean;
};

export function TzInput({
  id,
  name,
  value,
  onChange,
  disabled,
  required,
  hasError,
}: TzInputProps): ReactNode {
  const t = useTranslation();
  return (
    <ComboboxInput
      id={id}
      name={name}
      options={TZ_OPTIONS}
      value={value}
      onChange={(v) => onChange(v === "" ? undefined : v)}
      placeholder={t("kumiko.field.timezone")}
      {...(disabled !== undefined && { disabled })}
      {...(required !== undefined && { required })}
      {...(hasError !== undefined && { hasError })}
    />
  );
}
