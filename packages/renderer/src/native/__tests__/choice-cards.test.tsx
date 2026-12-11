import { afterEach, describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { InputProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");

afterEach(cleanup);

type SelectProps = Extract<InputProps, { kind: "select" }>;

const OPTIONS: SelectProps["options"] = [
  { value: "early", label: "Am Anfang", description: "Noch nichts geplant" },
  { value: "done", label: "Fertig" },
];

function Cards(props: Partial<SelectProps> & { readonly initial?: string }) {
  const [value, setValue] = useState(props.initial ?? "");
  const { initial: _initial, ...rest } = props;
  return (
    <NativeField id="stage" label="Stand">
      <NativeInput
        kind="select"
        id="stage"
        name="stage"
        display="radio"
        radioVariant="card"
        options={OPTIONS}
        {...rest}
        value={value}
        onChange={setValue}
      />
    </NativeField>
  );
}

describe("Native choice cards", () => {
  test("draw one radio row per option with label and description", () => {
    render(<Cards />);
    const group = screen.getByRole("radiogroup");
    const rows = within(group).getAllByRole("radio");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toBe("Am AnfangNoch nichts geplant");
    expect(within(rows[1] as HTMLElement).queryByText("Noch nichts geplant")).toBeNull();
  });

  test("the chosen row is checked and tapping another moves the choice", async () => {
    render(<Cards initial="early" />);
    const [early, done] = screen.getAllByRole("radio");
    expect(early?.getAttribute("aria-checked")).toBe("true");
    expect(done?.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(done as HTMLElement);
    const [earlyAfter, doneAfter] = screen.getAllByRole("radio");
    expect(earlyAfter?.getAttribute("aria-checked")).toBe("false");
    expect(doneAfter?.getAttribute("aria-checked")).toBe("true");
  });

  test("an option with a tone gets a dot, one without gets none", () => {
    render(<Cards optionTones={{ early: "warn" }} />);
    const [early, done] = screen.getAllByRole("radio");
    expect(within(early as HTMLElement).getAllByTestId("choice-card-tone")).toHaveLength(1);
    expect(within(done as HTMLElement).queryByTestId("choice-card-tone")).toBeNull();
  });

  test("the empty label is the first row, without a dot, and picking it clears the value", async () => {
    render(<Cards initial="done" emptyLabel="Noch offen" optionTones={{ done: "ok" }} />);
    const rows = screen.getAllByRole("radio");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toBe("Noch offen");
    expect(within(rows[0] as HTMLElement).queryByTestId("choice-card-tone")).toBeNull();
    expect(rows[2]?.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(rows[0] as HTMLElement);
    expect(screen.getAllByRole("radio")[0]?.getAttribute("aria-checked")).toBe("true");
  });

  test("the chosen row takes the surface of its tone, one without a tone keeps the plain selection", () => {
    render(<Cards initial="early" optionTones={{ early: "warn" }} />);
    const toned = getComputedStyle(screen.getAllByRole("radio")[0] as HTMLElement).backgroundColor;
    cleanup();
    render(<Cards initial="early" />);
    const plain = getComputedStyle(screen.getAllByRole("radio")[0] as HTMLElement).backgroundColor;
    expect(toned).not.toBe("");
    expect(toned).not.toBe(plain);
  });

  test("the field name is a heading above the cards, drawn once and outside them", () => {
    render(<Cards />);
    const heading = screen.getByRole("heading", { name: "Stand" });
    const group = screen.getByRole("radiogroup");
    expect(group.contains(heading)).toBe(false);
    expect(heading.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText("Stand")).toHaveLength(1);
  });
});
