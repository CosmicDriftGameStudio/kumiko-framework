// The Field primitive around an input: label, description, issues; plus badge, hint and renderer
// that a screen definition puts on a field.

import { describe, expect, test } from "bun:test";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import type { ComponentProps, ReactElement } from "react";
import {
  type ColumnRendererProps,
  ColumnRenderersProvider,
  DispatcherProvider,
  kumikoDefaultTranslations,
  RenderEdit,
} from "../../index.ts";
import { DefaultRecordSummary } from "../primitives/record-summary.tsx";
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
import { Field, Input } from "./_primitives-helpers.tsx";
import { editScreen, entityWith } from "./_render-edit-stage.tsx";
import {
  createMockDispatcher,
  inputOf,
  mountScreen,
  precedes,
  render,
  screen,
  within,
} from "./test-utils.tsx";

type FieldProps = Partial<ComponentProps<typeof Field>>;

const textInput = (id: string) => (
  <Input id={id} name={id} kind="text" value="" onChange={() => {}} />
);
const noteField = (props: FieldProps) => (
  <Field id="note" label="Note" {...props}>
    {textInput("note")}
  </Field>
);
const describedBy = (label: string) =>
  screen.getByLabelText(label).getAttribute("aria-describedby");

describe("Field description", () => {
  test.each<[string, FieldProps]>([
    ["below the control", {}],
    ["with the label before the control in a row", { layout: "row" }],
  ])("sits %s and describes it", (_name, props) => {
    render(noteField({ description: "What changed", ...props }));
    const hint = screen.getByText("What changed");
    expect(describedBy("Note")).toBe(hint.id);
    expect(hint.id).not.toBe("");
    expect(precedes(hint, screen.getByLabelText("Note"))).toBe(props.layout === "row");
  });

  test("without one the control has no aria-describedby, not even from an outer Field", () => {
    render(
      <Field id="outer" label="Outer" description="Outer help">
        {noteField({})}
      </Field>,
    );
    expect(describedBy("Note")).toBeNull();
  });
});

describe("Field issues", () => {
  const issue = (code: string, params?: Record<string, unknown>) => ({
    path: "note",
    code,
    i18nKey: `errors.validation.${code}`,
    ...(params && { params }),
  });

  test.each([
    ["invalid_format", undefined, "Invalid format."],
    ["invalid_format", { format: "email" }, "name@example.com"],
    ["invalid_format", { format: "regex" }, "Invalid format."],
    ["too_small", { minimum: 3 }, "minimum: 3"],
    ["custom", undefined, "Invalid value."],
  ])("%s %p shows %p, linked to the control", (code, params, shown) => {
    render(noteField({ issues: [issue(code, params)] }));
    const error = document.getElementById(describedBy("Note") ?? "");
    expect(error?.textContent).toContain(shown);
    expect(document.body.textContent).not.toMatch(/errors\.validation|\{minimum\}/);
  });

  test.each([
    ["en", kumikoDefaultTranslations["en"]],
    ["de", localeDeBundle],
  ])("the %s bundle translates every server and Zod code", (_locale, bundle) => {
    const codes = [
      "invalid_type",
      "too_small",
      "too_big",
      "invalid_format",
      "not_multiple_of",
      "unrecognized_keys",
      "invalid_union",
      "invalid_key",
      "invalid_element",
      "invalid_value",
      "custom",
      "unexpected_field",
      "out_of_bounds",
      "invalid_option",
      "failed",
    ];
    const missing = codes.filter((code) => !bundle?.[`errors.validation.${code}`]);
    expect(missing).toEqual([]);
  });
});

describe("Field hideLabel", () => {
  const LABEL = "Maps to";
  const common = { id: "f1", name: "f1", label: LABEL, onChange: () => {}, hideLabel: true };
  const isLabelHidden = () =>
    screen.getByText(LABEL).closest("label")?.classList.contains("sr-only");

  // Every widget hands hideLabel to its Field by hand; one that forgets shows a visible label
  // without a compile error.
  test.each<[string, ReactElement]>([
    [
      "Field",
      <Field {...common} key="field">
        {textInput("f1")}
      </Field>,
    ],
    [
      "Field inline",
      <Field {...common} key="inline" layout="inline">
        {textInput("f1")}
      </Field>,
    ],
    ["NumberField", <NumberField {...common} key="number" value={1} />],
    ["TextField", <TextField {...common} key="text" value="hallo" />],
    ["SelectField", <SelectField {...common} key="select" value="a" options={["a", "b"]} />],
    ["DateField", <DateField {...common} key="date" value="2026-01-01" />],
    ["BooleanField", <BooleanField {...common} key="boolean" value={false} />],
    ["TextareaField", <TextareaField {...common} key="textarea" value="hallo" />],
    ["RangeField", <RangeField {...common} key="range" value={5} min={0} max={10} />],
    ["FileField", <FileField {...common} key="file" value={null} />],
    ["AiTextField", <AiTextField {...common} key="ai" value="" actions={[]} completion={false} />],
  ])("%s collapses its label to sr-only and keeps it linked", (_name, element) => {
    render(<DispatcherProvider dispatcher={createMockDispatcher()}>{element}</DispatcherProvider>);
    expect(isLabelHidden()).toBe(true);
    expect(screen.queryAllByLabelText(LABEL)).toHaveLength(1);
  });

  test("without hideLabel the label is visible", () => {
    render(
      <Field id="f1" label={LABEL}>
        {textInput("f1")}
      </Field>,
    );
    expect(isLabelHidden()).toBe(false);
  });
});

describe("field badge and hint on a record page", () => {
  const showMileage = async (field: object, record: object = {}) => {
    mountScreen(
      {
        id: "file",
        type: "projectionDetail",
        query: "shop:query:file",
        valueDisplay: "text",
        layout: { sections: [{ title: "Data", fields: [{ field: "mileage", ...field }] }] },
      },
      {
        entityId: "r1",
        data: { id: "r1", mileage: "", badge: "Missing", source: "From chat", ...record },
      },
    );
    await screen.findByText("Data");
    return within(screen.getByTestId("field-mileage"));
  };
  const badge = { field: "badge", tone: "warn" };

  test("a badge fed by a value field shows its text next to the label", async () => {
    const field = await showMileage({ badge });
    expect(field.getByTestId("field-badge-mileage").textContent).toContain("Missing");
  });

  test("an empty badge text draws no pill", async () => {
    const field = await showMileage({ badge }, { badge: "" });
    expect(field.queryByTestId("field-badge-mileage")).toBeNull();
  });

  test("hintField shows the text under the field", async () => {
    await showMileage({ hintField: "source" });
    expect(screen.queryByText("From chat")).not.toBeNull();
  });
});

const StatusBadge = ({ value, row, column }: ColumnRendererProps) => (
  <b data-testid="badge">{`${column.field}: ${value} (${row["title"]})`}</b>
);

describe("field renderer", () => {
  function showStatus(status: string, spec: object): void {
    render(
      <ColumnRenderersProvider value={{ StatusBadge }}>
        <RenderEdit
          screen={editScreen({ sections: [{ fields: ["title", { field: "status", ...spec }] }] })}
          entity={entityWith({ title: { type: "text" }, status: { type: "text" } })}
          featureName="invoices"
          initial={{ title: "Alpha", status }}
          customSubmit={async () => ({
            isSuccess: true,
            validationBlocked: false,
            data: undefined,
          })}
        />
      </ColumnRenderersProvider>,
    );
  }
  const currency = { format: "currency", currency: "EUR", locale: "de-DE" };

  test("a format on a readOnly field shows the formatted value instead of an input", () => {
    showStatus("4200", { readOnly: true, renderer: currency });
    expect(screen.getByTestId("field-value-status").textContent).toBe("42,00\u00a0€");
    expect(screen.getByTestId("field-status").querySelector("input")).toBeNull();
  });

  test("a component on a readOnly field gets value, row and column", () => {
    showStatus("shipped", {
      readOnly: true,
      renderer: { react: { __component: "StatusBadge" } },
    });
    expect(screen.getByTestId("badge").textContent).toBe("status: shipped (Alpha)");
  });

  // A renderer is no widget: applied to an editable field it would make it un-editable.
  test("on an editable field the renderer is ignored, the input stays", () => {
    showStatus("42", { renderer: currency });
    expect(inputOf("status").value).toBe("42");
  });
});

test("a record summary with an icon draws the sentence without the bordered box", () => {
  render(<DefaultRecordSummary text="AI says so" icon="sparkles" testId="summary" />);
  const summary = screen.getByTestId("summary");
  expect(summary.textContent).toBe("AI says so");
  expect(document.querySelector("svg")).not.toBeNull();
  expect(summary.className).not.toContain("border");
});
