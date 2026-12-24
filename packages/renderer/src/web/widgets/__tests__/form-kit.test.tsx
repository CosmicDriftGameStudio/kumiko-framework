// Form widgets: useDraft, the labeled fields, FileField, ChoiceCards and Composer.
import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps, ReactElement } from "react";
import { classesOf } from "../../__tests__/_primitives-helpers.tsx";
import { act, fireEvent, render, renderHook, screen } from "../../__tests__/test-utils.tsx";
import { ChoiceCards } from "../choice-cards.tsx";
import { Composer } from "../composer.tsx";
import {
  BooleanField,
  DateField,
  FileField,
  MoneyField,
  NumberField,
  PercentField,
  RangeField,
  SelectField,
  TextareaField,
  TextField,
} from "../form-fields.tsx";
import { useDraft } from "../use-draft.ts";
import { pick, stubsRestoredAfterEach } from "./_widget-stage.tsx";

describe("useDraft", () => {
  test("field() provides wired props, onChange patches the draft", () => {
    const { result } = renderHook(() => useDraft<{ sum: number | undefined }>({ sum: 100 }));
    expect(result.current.field("sum")).toMatchObject({ id: "sum", name: "sum", value: 100 });
    act(() => result.current.field("sum").onChange(250));
    expect(result.current.draft.sum).toBe(250);
  });

  test("reset restores the defaults", () => {
    const { result } = renderHook(() => useDraft<{ a: number | undefined }>({ a: 1 }));
    act(() => result.current.patch({ a: 9 }));
    expect(result.current.draft.a).toBe(9);
    act(() => result.current.reset());
    expect(result.current.draft.a).toBe(1);
  });

  test("idPrefix prevents duplicate DOM ids across forms with the same field name", () => {
    const a = renderHook(() =>
      useDraft<{ sum: number | undefined }>({ sum: 1 }, { idPrefix: "a" }),
    );
    const b = renderHook(() =>
      useDraft<{ sum: number | undefined }>({ sum: 2 }, { idPrefix: "b" }),
    );
    expect(a.result.current.field("sum").id).toBe("a-sum");
    expect(b.result.current.field("sum").id).toBe("b-sum");
    // `name` remains the raw key; only the DOM id gets prefixed.
    expect(a.result.current.field("sum").name).toBe("sum");
  });

  type D = { sum: number | undefined };
  type HookProps = { key: string | null; values: D | undefined };
  const hook = (props: HookProps) => useDraft<D>({ sum: 0 }, { initialFrom: props });

  test("initialFrom fills the draft once the values for the key arrive", () => {
    const initialProps: HookProps = { key: "a", values: undefined };
    const { result, rerender } = renderHook(hook, { initialProps });
    expect(result.current.draft.sum).toBe(0);
    expect(result.current.loadedKey).toBeNull();
    rerender({ key: "a", values: { sum: 5 } });
    expect(result.current.draft.sum).toBe(5);
    expect(result.current.loadedKey).toBe("a");
  });

  test("a refetch for the same key keeps the edited draft", () => {
    const initialProps: HookProps = { key: "a", values: { sum: 5 } };
    const { result, rerender } = renderHook(hook, { initialProps });
    expect(result.current.draft.sum).toBe(5);
    act(() => result.current.patch({ sum: 9 }));
    rerender({ key: "a", values: { sum: 7 } });
    expect(result.current.draft.sum).toBe(9);
  });

  test("a new key loads its values and a null key resets to the defaults", () => {
    const initialProps: HookProps = { key: "a", values: { sum: 5 } };
    const { result, rerender } = renderHook(hook, { initialProps });
    rerender({ key: "b", values: { sum: 3 } });
    expect(result.current.draft.sum).toBe(3);
    expect(result.current.loadedKey).toBe("b");
    rerender({ key: null, values: undefined });
    expect(result.current.draft.sum).toBe(0);
    expect(result.current.loadedKey).toBeNull();
  });

  test("without initialFrom loadedKey stays null", () => {
    const { result } = renderHook(() => useDraft<D>({ sum: 1 }));
    expect(result.current.loadedKey).toBeNull();
    expect(result.current.draft.sum).toBe(1);
  });
});

type Report = (value: unknown) => void;
type FieldCase = [
  name: string,
  role: "textbox" | "slider",
  field: (onChange: Report) => ReactElement,
  typed: string,
  reported: unknown,
];

describe("labeled fields", () => {
  const wiring = { label: "Feld", id: "f", name: "f" };
  const noop = (): void => {};

  test.each<FieldCase>([
    [
      "NumberField reports a number",
      "textbox",
      (onChange) => <NumberField {...wiring} value={300} onChange={onChange} />,
      "42",
      42,
    ],
    [
      "an emptied NumberField reports undefined",
      "textbox",
      (onChange) => <NumberField {...wiring} value={5} onChange={onChange} />,
      "",
      undefined,
    ],
    [
      "TextField reports the text",
      "textbox",
      (onChange) => <TextField {...wiring} value="A" onChange={onChange} />,
      "Neu",
      "Neu",
    ],
    [
      "TextareaField reports the text",
      "textbox",
      (onChange) => <TextareaField {...wiring} value="" onChange={onChange} rows={3} />,
      "Text",
      "Text",
    ],
    [
      "RangeField reports the slider value as a number",
      "slider",
      (onChange) => (
        <RangeField {...wiring} value={20} min={0} max={100} step={5} onChange={onChange} />
      ),
      "45",
      45,
    ],
  ])("%s", (_case, role, field, typed, reported) => {
    const onChange = mock((_value: unknown) => {});
    render(field(onChange));
    screen.getByText("Feld");
    fireEvent.change(screen.getByRole(role), { target: { value: typed } });
    expect(onChange).toHaveBeenCalledWith(reported);
  });

  test("BooleanField reports the toggle", () => {
    const onChange = mock((_value: boolean) => {});
    render(<BooleanField {...wiring} value={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  test("MoneyField/PercentField carry the unit in the label, not in a badge", () => {
    const { rerender } = render(
      <MoneyField {...wiring} label="Betrag (€)" value={1} onChange={noop} />,
    );
    screen.getByText("Betrag (€)");
    screen.getByRole("textbox");
    expect(screen.queryByText("€")).toBeNull();
    rerender(<PercentField {...wiring} label="Zins (%)" value={1} onChange={noop} />);
    expect(screen.queryByText("%")).toBeNull();
  });

  test("NumberField groups thousands unless grouping is false, as for a year", () => {
    const { rerender } = render(<NumberField {...wiring} value={2021} onChange={noop} />);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).not.toBe("2021");
    rerender(<NumberField {...wiring} value={2021} onChange={noop} grouping={false} />);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("2021");
  });

  test("SelectField renders the label and the currently selected value", () => {
    const options = [
      { value: "NW", label: "Nordrhein-Westfalen" },
      { value: "BY", label: "Bayern" },
    ];
    render(<SelectField {...wiring} value="NW" onChange={noop} options={options} />);
    screen.getByText("Feld");
    screen.getByText("Nordrhein-Westfalen");
  });

  test("DateField renders with a value", () => {
    render(<DateField {...wiring} value="2026-07-10" onChange={noop} max="2030-01-01" />);
    screen.getByText("Feld");
  });

  test("TextareaField passes the placeholder through", () => {
    render(<TextareaField {...wiring} value="" onChange={noop} placeholder="Hint" />);
    screen.getByPlaceholderText("Hint");
  });
});

describe("FileField", () => {
  const stubProperty = stubsRestoredAfterEach();
  const fileId = "11111111-2222-4333-8444-555555555555";
  const fileField = (props: Partial<ComponentProps<typeof FileField>>) => (
    <FileField label="Bild" id="f" name="f" value={null} onChange={() => {}} {...props} />
  );

  test("renders the label", () => {
    render(fileField({ variant: "image" }));
    screen.getByText("Bild");
  });

  test("a stored image shows its preview and a Remove button that reports null", () => {
    const onChange = mock((_fileId: string | null) => {});
    const { container } = render(fileField({ variant: "image", value: fileId, onChange }));
    expect(container.querySelector("img")?.src).toContain(`/api/files/${fileId}`);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  test("entityType/fieldName are forwarded to the /api/files upload request", async () => {
    const fetchSpy = mock(
      async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ id: "file-1" })),
    );
    stubProperty(globalThis, "fetch", { writable: true, value: fetchSpy });
    render(fileField({ entityType: "property", fieldName: "brochure" }));
    const input = document.getElementById("f") as HTMLInputElement;
    await act(async () => {
      pick(input, new File(["x"], "brochure.pdf", { type: "application/pdf" }));
    });
    expect(fetchSpy).toHaveBeenCalled();
    const body = fetchSpy.mock.calls[0]?.[1]?.body as FormData;
    expect(body.get("entityType")).toBe("property");
    expect(body.get("fieldName")).toBe("brochure");
  });
});

describe("ChoiceCards", () => {
  const cards = (props: Partial<ComponentProps<typeof ChoiceCards<string>>> = {}) => (
    <ChoiceCards<string>
      value="a"
      options={[
        { value: "a", title: "Anbieter A", description: "Rechnung von A", aside: "9,00 €" },
        { value: "b", title: "Anbieter B" },
        { value: "c", title: "Anbieter C", disabled: true },
      ]}
      onChange={() => {}}
      testId="cards"
      {...props}
    />
  );

  test("checks the selected radio and shares one group name", () => {
    render(cards({ value: "b", ariaLabel: "Wahl" }));
    screen.getByRole("radiogroup", { name: "Wahl" });
    const a = screen.getByRole("radio", { name: /Anbieter A/ }) as HTMLInputElement;
    const b = screen.getByRole("radio", { name: /Anbieter B/ }) as HTMLInputElement;
    expect(a.checked).toBe(false);
    expect(b.checked).toBe(true);
    expect(a.name).toBe(b.name);
    screen.getByText("Rechnung von A");
    screen.getByText("9,00 €");
  });

  test("selecting another card fires onChange with its value", () => {
    const onChange = mock((_value: string) => {});
    render(cards({ onChange }));
    fireEvent.click(screen.getByRole("radio", { name: /Anbieter B/ }));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  test("a disabled option cannot be selected", () => {
    const onChange = mock((_value: string) => {});
    render(cards({ onChange }));
    const c = screen.getByRole("radio", { name: /Anbieter C/ }) as HTMLInputElement;
    expect(c.disabled).toBe(true);
    fireEvent.click(c);
    expect(onChange).not.toHaveBeenCalled();
  });

  test("the selected card carries the primary border", () => {
    render(cards());
    expect(screen.getByTestId("cards-a").className).toContain("border-primary");
    expect(screen.getByTestId("cards-b").className).not.toContain("border-primary");
  });

  test("default keeps two columns and the check indicator", () => {
    render(cards());
    expect(classesOf("cards")).toContain("sm:grid-cols-2");
    expect(screen.getByTestId("cards-a").querySelector("svg")).not.toBeNull();
  });

  test("columns sets the grid, the radio variant puts a dot before the title", () => {
    render(cards({ columns: 3, variant: "radio" }));
    expect(classesOf("cards")).toContain("sm:grid-cols-3");
    expect(screen.getByTestId("cards-a").querySelector("svg")).toBeNull();
    const indicator = screen.getByText("Anbieter A").previousElementSibling;
    expect(indicator?.getAttribute("aria-hidden")).toBe("true");
    expect(indicator?.querySelector(".bg-primary")).not.toBeNull();
    expect(screen.getByTestId("cards-b").querySelector(".bg-primary")).toBeNull();
  });

  test("label renders in the field-label style and names the group", () => {
    render(cards({ label: "Start with" }));
    const label = screen.getByText("Start with");
    expect(classesOf(label)).toContain("text-[13px]");
    expect(classesOf(label)).not.toContain("uppercase");
    screen.getByRole("radiogroup", { name: "Start with" });
  });
});

describe("Composer", () => {
  const composer = (props: Partial<ComponentProps<typeof Composer>> = {}) => (
    <Composer
      value="Hi"
      onChange={() => {}}
      onSubmit={() => {}}
      submitLabel="Send"
      testId="c"
      {...props}
    />
  );
  const sendButton = () => screen.getByRole("button", { name: "Send" });

  test("submits through the send button and is disabled while empty", () => {
    const onSubmit = mock(() => {});
    const { rerender } = render(composer({ value: "", onSubmit }));
    expect(sendButton().hasAttribute("disabled")).toBe(true);
    rerender(composer({ onSubmit }));
    fireEvent.click(sendButton());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test("renders a text send button on a normal background without a strip", () => {
    render(composer());
    expect(sendButton().textContent).toBe("Send");
    expect(sendButton().querySelector("svg")).toBeNull();
    expect(classesOf("c")).not.toContain("bg-background");
    expect(classesOf("c")).not.toContain("sticky");
    expect(screen.getByRole("textbox").closest(".bg-card")).not.toBeNull();
  });

  test("docked sticks to the bottom of a flex-column parent", () => {
    render(composer({ value: "", docked: true }));
    const docking = ["sticky", "mt-auto", "-bottom-6", "pb-6", "-mb-6", "bg-card"];
    expect(classesOf("c")).toEqual(expect.arrayContaining(docking));
  });
});
