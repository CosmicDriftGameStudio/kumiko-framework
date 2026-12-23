import { describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import { DispatcherProvider } from "../../index.ts";
import { defaultPrimitives } from "../primitives/index.tsx";
import { AiTextField } from "../widgets/ai-text-field.tsx";
import {
  BooleanField,
  DateField,
  FileField,
  NumberField,
  RangeField,
  SelectField,
  TextareaField,
  TextField,
} from "../widgets/form-fields.tsx";
import { createMockDispatcher, render } from "./test-utils.tsx";

const { Field } = defaultPrimitives;

const LABEL = "Maps to";

function renderField(props: { readonly hideLabel?: boolean; readonly inline?: boolean } = {}) {
  const { hideLabel, inline } = props;
  return render(
    <Field
      id="f1"
      label={LABEL}
      {...(inline && { layout: "inline" as const })}
      {...(hideLabel && { hideLabel })}
      testId="field"
    >
      <input id="f1" {...(inline && { type: "checkbox" })} />
    </Field>,
  );
}

const labelClass = (view: ReturnType<typeof render>) =>
  view.getByText(LABEL).closest("label")?.className;

describe("DefaultField hideLabel", () => {
  test("hideLabel visually collapses the label to sr-only", () => {
    expect(labelClass(renderField({ hideLabel: true }))).toContain("sr-only");
  });

  test("Label remains linked to the control via htmlFor, even when hidden", () => {
    renderField({ hideLabel: true }).getByLabelText(LABEL);
  });

  test("without hideLabel, the label remains visible (not sr-only)", () => {
    expect(labelClass(renderField())).not.toContain("sr-only");
  });

  test("hideLabel also works with layout=inline (BooleanField path)", () => {
    const view = renderField({ hideLabel: true, inline: true });
    expect(labelClass(view)).toContain("sr-only");
    view.getByLabelText(LABEL);
  });
});

const common = {
  id: "f1",
  name: "f1",
  label: LABEL,
  onChange: () => {},
  hideLabel: true,
  testId: "field",
};

// Every *Field widget in form-fields.tsx wires hideLabel through to the
// underlying Field primitive by hand — a widget that forgets
// the pass-through renders a visible label with no compile error, so this
// has to be caught per-widget rather than assumed from the Field test above.
// AiTextField builds its own <Field> instead of going through form-fields.tsx.
const FIELD_WIDGETS: ReadonlyArray<readonly [string, ReactElement]> = [
  ["NumberField", <NumberField key="NumberField" {...common} value={1} />],
  ["TextField", <TextField key="TextField" {...common} value="hallo" />],
  ["SelectField", <SelectField key="SelectField" {...common} value="a" options={["a", "b"]} />],
  ["DateField", <DateField key="DateField" {...common} value="2026-01-01" />],
  ["BooleanField", <BooleanField key="BooleanField" {...common} value={false} />],
  ["TextareaField", <TextareaField key="TextareaField" {...common} value="hallo" />],
  ["RangeField", <RangeField key="RangeField" {...common} value={5} min={0} max={10} />],
  ["FileField", <FileField key="FileField" {...common} value={null} />],
  [
    "AiTextField",
    <DispatcherProvider key="AiTextField" dispatcher={createMockDispatcher({})}>
      <AiTextField {...common} value="hallo" actions={[]} completion={false} />
    </DispatcherProvider>,
  ],
];

describe("form-fields.tsx hideLabel pass-through", () => {
  test.each(FIELD_WIDGETS)(
    "%s collapses its label to sr-only and keeps it htmlFor-linked",
    (_name, element) => {
      const view = render(element);
      expect(labelClass(view)).toContain("sr-only");
      view.getByLabelText(LABEL);
    },
  );
});
