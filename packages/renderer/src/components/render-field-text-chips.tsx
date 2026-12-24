import type { FieldTextChip } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { EditFieldViewModel } from "../headless/index.ts";
import { usePrimitives } from "../primitives.tsx";
import { choiceChipClass } from "./choice-chip-class.ts";
import { stringValue } from "./render-field-values.ts";

function withPrefixedText(current: string, text: string): string {
  if (current.trim() === "") return text;
  // A second tap must not stack the same sentence.
  return current.startsWith(text) ? current : `${text}\n${current}`;
}

export function TextChips({
  field,
  chips,
  onChange,
}: {
  readonly field: EditFieldViewModel;
  readonly chips: readonly FieldTextChip[];
  readonly onChange: (value: unknown) => void;
}): ReactNode {
  const { Button, FillContainer } = usePrimitives();
  return (
    <FillContainer className="ml-auto flex-row flex-wrap justify-end gap-1.5">
      {chips.map((chip) => (
        <Button
          key={chip.label}
          variant="secondary"
          size="sm"
          className={choiceChipClass(false)}
          testId={`field-text-chip-${field.field}-${chip.label}`}
          onClick={() => onChange(withPrefixedText(stringValue(field.value), chip.text))}
        >
          {chip.label}
        </Button>
      ))}
    </FillContainer>
  );
}
