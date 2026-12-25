// Default primitives of the web renderer: the contract RenderEdit, RenderList and KumikoScreen rely
// on. Accessibility, the value type each Input kind reports instead of a raw event, and the testIds
// the E2E tests depend on. Containers (Form, Card, PageSection) are in primitives-containers.
import { describe, expect, mock, test } from "bun:test";
import type { FieldIconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { DefaultBanner } from "../primitives/banner.tsx";
import { DefaultJsonView } from "../primitives/json-view.tsx";
import {
  Banner,
  Button,
  classesOf,
  Dialog,
  Field,
  Heading,
  Input,
  Text,
} from "./_primitives-helpers.tsx";
import { click, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

type ButtonProps = Partial<ComponentProps<typeof Button>>;
type BannerProps = Partial<ComponentProps<typeof Banner>>;

const el = (testId = "x") => screen.getByTestId(testId);

describe("Button", () => {
  const showButton = (props: ButtonProps = {}) =>
    render(
      <Button testId="x" {...props}>
        Save
      </Button>,
    );

  test.each<[ButtonProps, attribute: string, string | null]>([
    [{ expanded: true }, "aria-expanded", "true"],
    [{ expanded: false }, "aria-expanded", "false"],
    [{}, "aria-expanded", null],
    [{ pressed: true }, "aria-pressed", "true"],
    [{ pressed: false }, "aria-pressed", "false"],
  ])("%o sets %s to %p", (props, attribute, value) => {
    showButton(props);
    expect(el().getAttribute(attribute)).toBe(value);
  });

  test.each<[ButtonProps, className: string, boolean]>([
    [{ pressed: true, variant: "secondary" }, "bg-primary/10", true],
    [{ pressed: false, variant: "secondary" }, "bg-primary/10", false],
    [{ variant: "danger-ghost" }, "text-destructive", true],
    [{ variant: "ghost" }, "text-destructive", false],
    [{ disabled: true }, "disabled:pointer-events-none", true],
    [{ disabled: true }, "disabled:opacity-50", true],
  ])("%o has the class %s: %p", (props, className, present) => {
    showButton(props);
    expect(classesOf("x").includes(className)).toBe(present);
  });

  test("onClick fires on click, not while disabled", () => {
    const onClick = mock();
    const { unmount } = showButton({ onClick });
    fireEvent.click(el());
    expect(onClick).toHaveBeenCalledTimes(1);
    unmount();
    showButton({ onClick, disabled: true });
    fireEvent.click(el());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("loading disables and shows a spinner, the label stays (no width jump)", () => {
    showButton({ loading: true });
    expect(el().hasAttribute("disabled")).toBe(true);
    expect(el().dataset["loading"]).toBe("true");
    expect(el().textContent).toContain("Save");
    expect(el().querySelector("svg")).not.toBeNull();
  });

  test.each<[string, ButtonProps, string[]]>([
    ["icon goes before the label", { icon: "trash" }, ["svg", "#text"]],
    ["iconEnd goes after the label", { iconEnd: "arrow-right" }, ["#text", "svg"]],
    ["without either there is no svg", {}, ["#text"]],
  ])("%s", (_name, props, nodes) => {
    showButton(props);
    expect([...el().childNodes].map((node) => node.nodeName.toLowerCase())).toEqual(nodes);
    expect(el().textContent).toBe("Save");
  });
});

describe("Banner", () => {
  const showBanner = (props: BannerProps = {}) =>
    render(
      <Banner testId="x" {...props}>
        Hi
      </Banner>,
    );
  const actionsSlot = () => el().querySelector('[data-slot="actions"]');

  test.each<[BannerProps["variant"], role: string | null, classes: string[]]>([
    ["error", "alert", []],
    ["assist", null, ["bg-secondary"]],
    ["info", null, []],
    ["ok", null, []],
    ["primary", null, ["border-l-primary", "bg-card"]],
  ])("variant %s has role %p", (variant, role, classes) => {
    showBanner({ variant });
    expect(el().getAttribute("role")).toBe(role);
    expect(el().getAttribute("data-variant")).toBe(variant ?? null);
    expect(classesOf("x")).toEqual(expect.arrayContaining(classes));
  });

  test("title renders bold above the text with its own testId, actions in their slot", () => {
    showBanner({ title: "Settings changed", titleTestId: "title", actions: <span>undo</span> });
    expect(el("title").textContent).toBe("Settings changed");
    expect(classesOf("title")).toContain("font-semibold");
    expect(actionsSlot()?.textContent).toBe("undo");
    expect(el().textContent).toBe("Settings changedHiundo");
    expect(el().getAttribute("data-density")).toBe("default");
    expect(el().querySelector("strong")).toBeNull();
  });

  test("the primary variant has the title and actions as well", () => {
    showBanner({ variant: "primary", title: "3 posts have no text", actions: <span>Go</span> });
    expect(el().textContent).toStartWith("3 posts have no text");
    expect(actionsSlot()?.textContent).toBe("Go");
    expect(classesOf("x")).toContain("sm:flex-row");
  });

  test("without title and actions there is only the text", () => {
    showBanner({ variant: "info" });
    expect(classesOf("x")).not.toContain("border-l-primary");
    expect(el().innerHTML).toBe('<div class="min-w-0 flex-1">Hi</div>');
  });

  test("compact renders icon and title inline before the text", () => {
    showBanner({ variant: "hint", density: "compact", icon: "check", title: "Done." });
    expect(el().getAttribute("data-density")).toBe("compact");
    expect(el().querySelector("strong")?.textContent).toBe("Done.");
    expect(el().textContent).toContain("Done. Hi");
    expect(el().querySelector("svg")).not.toBeNull();
  });

  // A banner is no form control, so a label's htmlFor cannot point at it.
  test("as the control of a Field it is a group named by the field's label", () => {
    render(
      <Field id="unsupported" label="Raw data">
        <Banner id="unsupported" variant="info" testId="x">
          No editor for this field type
        </Banner>
      </Field>,
    );
    expect(screen.getByRole("group", { name: "Raw data" })).toBe(el());
  });

  test("padded wraps it in a p-6 container for page states, otherwise it is bare", () => {
    const { container, unmount } = showBanner({ padded: true });
    expect(container.firstElementChild?.className).toContain("p-6");
    expect(container.firstElementChild?.firstElementChild).toBe(el());
    unmount();
    expect(showBanner().container.firstElementChild).toBe(el());
  });
});

// Beside a control the banner is inline: on a phone the text keeps the first line.
describe("inline Banner", () => {
  const showInline = (actions?: ReactNode) =>
    render(
      <DefaultBanner variant="info" inline title="Dealer view" testId="x" actions={actions}>
        What dealers see
      </DefaultBanner>,
    );
  const textColumn = () => screen.getByText("What dealers see").parentElement;

  test("with actions the row wraps and the actions take a line of their own", () => {
    showInline(<span>One</span>);
    expect(classesOf("x")).toContain("max-sm:flex-wrap");
    expect(textColumn()?.className).toContain("max-sm:basis-0");
    expect(textColumn()?.className).toContain("grow");
    const actions = textColumn()?.nextElementSibling;
    expect(actions?.getAttribute("data-slot")).toBe("actions");
    expect(actions?.classList.contains("max-sm:w-full")).toBe(true);
    expect(actions?.classList.contains("max-sm:flex-wrap")).toBe(true);
  });

  test("without actions it stays a plain row, the title a muted label above the text", () => {
    showInline();
    expect(classesOf("x")).not.toContain("max-sm:flex-wrap");
    const label = screen.getByText("Dealer view");
    expect(label.className).toContain("text-muted-foreground");
    expect(label.nextElementSibling?.textContent).toContain("What dealers see");
  });
});

describe("Field", () => {
  const showField = (props: Partial<ComponentProps<typeof Field>> = {}) =>
    render(
      <Field id="f" label="Name" testId="x" {...props}>
        <input id="f" />
      </Field>,
    );

  test("required appends a star to the label", () => {
    showField({ required: true });
    expect(el().querySelector("label")?.textContent).toContain("*");
  });

  test("issues render inside role=alert; without issues there is none", () => {
    const { unmount } = showField({
      issues: [{ path: "email", code: "invalid", i18nKey: "Email invalid" }],
    });
    expect(el("x-errors").getAttribute("role")).toBe("alert");
    expect(el("x-errors").textContent).toContain("Email invalid");
    unmount();
    showField();
    expect(screen.queryByTestId("x-errors")).toBeNull();
  });

  test("layout=row puts label and control side by side from a 384px container", () => {
    showField({ layout: "row" });
    expect(classesOf("x")).toContain("@sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]");
    expect(el().className).not.toContain("@md:");
  });
});

const ignoreChange = () => {};
const inputProps = { id: "i", name: "i", onChange: ignoreChange };

describe("Input", () => {
  const textbox = () => screen.getByRole<HTMLInputElement>("textbox");
  const icon = () => document.querySelector("svg[aria-hidden='true']");

  test("onChange gets a string from text and a number or undefined from number", () => {
    const onChange = mock();
    const { unmount } = render(<Input {...inputProps} kind="text" value="" onChange={onChange} />);
    fireEvent.change(textbox(), { target: { value: "hello" } });
    unmount();
    render(<Input {...inputProps} kind="number" value={0} unit="km" onChange={onChange} />);
    fireEvent.change(textbox(), { target: { value: "42" } });
    fireEvent.change(textbox(), { target: { value: "" } });
    expect(onChange.mock.calls).toEqual([["hello"], [42], [undefined]]);
  });

  test("a date is a typeable text input in the locale's format, no native date input", () => {
    render(<Input {...inputProps} kind="date" value="2026-04-23" locale="de-DE" />);
    expect(document.querySelector('input[type="date"]')).toBeNull();
    expect(textbox().value).toBe("23.04.2026");
  });

  test("hasError sets aria-invalid", () => {
    render(<Input {...inputProps} kind="text" value="" hasError />);
    expect(textbox().getAttribute("aria-invalid")).toBe("true");
  });

  // "constructor" exists on the icon table's prototype chain, not in the table.
  test.each([
    ["mail", true],
    ["not-a-real-key", false],
    ["constructor", false],
  ])("text with icon %s: prefix icon and padding %p", (key, shown) => {
    render(<Input {...inputProps} kind="text" value="" icon={key as FieldIconKey} />);
    expect(icon() !== null).toBe(shown);
    expect(textbox().classList.contains("pl-8")).toBe(shown);
  });

  test("a number keeps its value left-aligned; icon and unit share one box with it", () => {
    render(<Input {...inputProps} kind="number" value={58} icon="hash" unit="km" />);
    const classes = [...textbox().classList];
    expect(classes).toEqual(expect.arrayContaining(["pl-8", "pr-8", "text-left", "tabular-nums"]));
    expect(classes).not.toContain("text-right");
    expect(textbox().value).toBe("58");

    const box = textbox().parentElement;
    expect(box?.getAttribute("data-slot")).toBe("number-field");
    expect([...(box?.children ?? [])]).toEqual(
      expect.arrayContaining([icon(), screen.getByText("km")]),
    );
    // Read out as the input's description.
    expect(screen.getByText("km").hasAttribute("aria-hidden")).toBe(false);
    expect(screen.getByText("km").id).toBe("i-unit");
    expect(textbox().getAttribute("aria-describedby")).toBe("i-unit");
  });

  test("a number without unit and icon has no padding for them", () => {
    render(<Input {...inputProps} kind="number" value={58} />);
    expect(classesOf(textbox())).not.toContain("pr-8");
    expect(classesOf(textbox())).not.toContain("pl-8");
    expect(icon()).toBeNull();
  });
});

describe("Input kind=boolean", () => {
  const showToggle = (value: boolean, props: { onChange?: () => void; disabled?: boolean } = {}) =>
    render(<Input {...inputProps} {...props} kind="boolean" value={value} />);
  const toggle = () => screen.getByRole<HTMLButtonElement>("switch");

  // Inline fields (MultiSelectCheckboxes, the BooleanField widget) keep the checkbox.
  test.each([
    ["stacked", ["switch"]],
    ["inline", ["checkbox"]],
    ["row", ["radio", "radio"]],
  ] as const)("in a %s Field it renders as %p", (layout, roles) => {
    render(
      <Field id="i" label="Active" layout={layout} testId="x">
        <Input {...inputProps} kind="boolean" value={false} />
      </Field>,
    );
    const controls = el().querySelectorAll("[role=switch], [role=checkbox], [role=radio]");
    expect([...controls].map((control) => control.getAttribute("role"))).toEqual([...roles]);
  });

  test("in a row the On segment is unchecked and reports true", () => {
    const onChange = mock();
    render(
      <Field id="notify" label="Notify" layout="row">
        <Input id="notify" name="notify" kind="boolean" value={false} onChange={onChange} />
      </Field>,
    );
    expect(el("segmented-notify-on").getAttribute("aria-checked")).toBe("false");
    fireEvent.click(el("segmented-notify-on"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  test.each([true, false])(
    "the switch shows %p and reports the inverse, by click or key",
    async (value) => {
      const onChange = mock();
      showToggle(value, { onChange });
      expect(toggle().getAttribute("aria-checked")).toBe(String(value));
      await click(toggle());
      toggle().blur();
      await userEvent.tab();
      expect(document.activeElement).toBe(toggle());
      await userEvent.keyboard(" ");
      expect(onChange.mock.calls).toEqual([[!value], [!value]]);
    },
  );

  test("disabled prevents toggling", () => {
    const onChange = mock();
    showToggle(false, { onChange, disabled: true });
    expect(toggle().disabled).toBe(true);
    fireEvent.click(toggle());
    expect(onChange).not.toHaveBeenCalled();
  });

  test.each([
    ["boolean", "[role=switch]"],
    ["text", "input"],
  ] as const)("the label row of a %s field sits above its control", (kind, control) => {
    render(
      <Field id="i" label="Active" testId="x">
        {kind === "text" ? (
          <Input {...inputProps} kind="text" value="" />
        ) : (
          <Input {...inputProps} kind="boolean" value={false} />
        )}
      </Field>,
    );
    const rowOf = (selector: string) =>
      [...el().children].findIndex((row) => row.matches(selector) || row.querySelector(selector));
    expect([rowOf("label"), rowOf(control)]).toEqual([0, 1]);
  });
});

test.each([
  ["page", "H1", false],
  ["section", "H2", true],
] as const)("Heading variant=%s renders <%s>, uppercase %p", (variant, tag, uppercase) => {
  render(
    <Heading variant={variant} testId="x">
      Items
    </Heading>,
  );
  expect(el().tagName).toBe(tag);
  expect(classesOf("x").includes("uppercase")).toBe(uppercase);
});

test.each([
  ["code", "CODE", false],
  ["small", "SMALL", false],
  ["required-mark", "SPAN", true],
] as const)("Text variant=%s renders <%s>, data-required %p", (variant, tag, required) => {
  render(
    <Text variant={variant} testId="x">
      *
    </Text>,
  );
  expect(el().tagName).toBe(tag);
  expect(el().hasAttribute("data-required")).toBe(required);
});

describe("Dialog", () => {
  function showDialog(props: Partial<ComponentProps<typeof Dialog>> = {}) {
    const calls = { onConfirm: mock(), onOpenChange: mock() };
    render(<Dialog open title="Really delete?" testId="x" {...calls} {...props} />);
    return calls;
  }

  test("open shows the title with Confirm and Cancel, closed nothing", () => {
    showDialog();
    expect(screen.queryByText("Really delete?")).not.toBeNull();
    expect(screen.queryByTestId("x-cancel")).not.toBeNull();
    showDialog({ open: false, testId: "closed" });
    expect(screen.queryByTestId("closed")).toBeNull();
  });

  test("Confirm fires onConfirm and closes the dialog", async () => {
    const { onConfirm, onOpenChange } = showDialog();
    await click(el("x-confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test("without children focus starts on Confirm, so Enter confirms", async () => {
    const { onConfirm } = showDialog();
    await waitFor(() => expect(document.activeElement).toBe(el("x-confirm")));
    await userEvent.keyboard("{Enter}");
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test("with a text entry in its content focus starts there", async () => {
    showDialog({ children: <input type="text" aria-label="note" /> });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("note")));
  });

  test("with only buttons in its content the dialog itself takes the focus", async () => {
    showDialog({ children: <button type="button">Tomorrow</button> });
    await waitFor(() => expect(document.activeElement).toBe(el("x")));
  });
});

describe("JsonView", () => {
  const showJson = (value: unknown, indent?: number) => {
    render(<DefaultJsonView testId="x" value={value} {...(indent && { indent })} />);
    return el().textContent;
  };

  test("keys, strings, numbers, booleans and null each get a class of their own", () => {
    showJson({ name: "job-1", attempts: 3, ok: true, error: null });
    const tokens = [...el().querySelectorAll("span")];
    expect(tokens).toHaveLength(8);
    expect(new Set(tokens.map((token) => token.className)).size).toBe(5);
  });

  const nested = { a: { b: 1 } };
  test.each([
    ["two spaces by default", undefined, JSON.stringify(nested, null, 2)],
    ["the indent prop", 4, JSON.stringify(nested, null, 4)],
  ])("prints multiline with %s", (_name, indent, printed) => {
    expect(showJson(nested, indent)).toBe(printed);
    expect(classesOf("x")).toEqual(expect.arrayContaining(["whitespace-pre-wrap", "break-words"]));
  });

  // Each of these makes JSON.stringify throw or return undefined, which would take the page down.
  const circular: Record<string, unknown> = { name: "job-1" };
  circular["self"] = circular;
  test.each([
    ["a circular value", circular, '{\n  "name": "job-1",\n  "self": "[Circular]"\n}'],
    ["a BigInt", { amount: 9007199254740993n }, '{\n  "amount": "9007199254740993n"\n}'],
    ["undefined", undefined, "undefined"],
  ])("%s does not throw", (_name, value, printed) => {
    expect(showJson(value)).toBe(printed);
  });
});
