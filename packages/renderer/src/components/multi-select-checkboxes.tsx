import { createContext, type ReactNode, useContext } from "react";
import type { EditFieldViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";

export type MultiSelectCheckboxOption = {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly disabled?: boolean;
};

/** A platform that draws the options as one card of rows puts "select all" as the last row of that list; the web keeps it above. */
export const ToggleInsideListContext = createContext(false);

export type MultiSelectCheckboxesProps = {
  readonly field: EditFieldViewModel;
  readonly id: string;
  readonly options: readonly MultiSelectCheckboxOption[];
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
};

// A handful of boxes is ticked one by one; the toggle only pays off on a long list.
const SHORTEST_LIST_WITH_TOGGLE = 7;

// Renders MultiSelectFieldDef's `display: "checkboxes"` mode — every option
// as a visible checkbox, long lists with a select-all toggle, built purely from the
// platform-neutral Primitives contract (Grid/GridCell/Field/Input kind
// "boolean", the same primitive `case "boolean"` uses in render-field.tsx).
// No renderer/web import here — this file must stay usable from Expo too.
export function MultiSelectCheckboxes({
  field,
  id,
  options,
  value,
  onChange,
}: MultiSelectCheckboxesProps): ReactNode {
  const { Grid, GridCell, Field, Input, Button } = usePrimitives();
  const toggleInsideList = useContext(ToggleInsideListContext);
  const t = useTranslation();
  const disabled = field.readOnly;
  const selected = new Set(value);
  const offersToggle = options.length >= SHORTEST_LIST_WITH_TOGGLE;
  const allSelected = options.length > 0 && options.every((opt) => selected.has(opt.value));

  // Always emits in `field.options` order (MultiSelectFieldDef's documented
  // ordering guarantee), never in click/selection order.
  // Disabled options are pinned: they keep their current state whatever is toggled.
  const emitOrdered = (next: ReadonlySet<string>): void => {
    onChange(
      options
        .filter((opt) => (opt.disabled === true ? selected.has(opt.value) : next.has(opt.value)))
        .map((opt) => opt.value),
    );
  };

  const toggleOption = (optionValue: string, checked: boolean): void => {
    const next = new Set(selected);
    if (checked) {
      next.add(optionValue);
    } else {
      next.delete(optionValue);
    }
    emitOrdered(next);
  };

  const toggleAll = (): void => {
    emitOrdered(allSelected ? new Set() : new Set(options.map((opt) => opt.value)));
  };

  const toggle = (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={disabled}
      onClick={toggleAll}
      testId={`${id}-select-all`}
    >
      {allSelected
        ? t("kumiko.field.multiSelect.deselect-all")
        : t("kumiko.field.multiSelect.select-all")}
    </Button>
  );

  return (
    <>
      {/* The auto grid keeps the button at its own width instead of stretching it across the field. */}
      {toggleInsideList || !offersToggle ? null : <Grid columns="auto">{toggle}</Grid>}
      <Grid
        columns={field.columns ?? 2}
        testId={`${id}-checkboxes`}
        // Field's label targets `id`, which no checkbox carries here; point the
        // group at Field's `${id}-label` element instead.
        ariaLabelledBy={`${id}-label`}
        {...(field.maxRows !== undefined && { maxRows: field.maxRows })}
      >
        {options.map((opt) => (
          <GridCell key={opt.value}>
            <Field
              id={`${id}-${opt.value}`}
              label={opt.label}
              layout="inline"
              {...(opt.description !== undefined && { description: opt.description })}
            >
              <Input
                kind="boolean"
                id={`${id}-${opt.value}`}
                name={`${id}-${opt.value}`}
                value={selected.has(opt.value)}
                onChange={(checked) => toggleOption(opt.value, checked)}
                disabled={disabled || opt.disabled === true}
              />
            </Field>
          </GridCell>
        ))}
        {toggleInsideList && offersToggle ? <GridCell>{toggle}</GridCell> : null}
      </Grid>
    </>
  );
}
