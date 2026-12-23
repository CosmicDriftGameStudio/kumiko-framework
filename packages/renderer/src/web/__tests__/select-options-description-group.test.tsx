import { describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { act, type ComponentProps } from "react";
import { groupOptions } from "../../headless/option-groups.ts";
import { ComboboxInput } from "../primitives/combobox.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen, within } from "./test-utils.tsx";

const { Input } = defaultPrimitives;
type SelectProps = Extract<ComponentProps<typeof Input>, { kind: "select" }>;

const OPTIONS = [
  { value: "solo", label: "Solo", description: "Ungrouped choice" },
  { value: "a", label: "Alpha", description: "First of the cloud", group: "Cloud" },
  { value: "b", label: "Beta", description: "Runs on your hardware", group: "Local" },
  { value: "c", label: "Gamma", group: "Cloud" },
] as const;

const Y = { value: "y", label: "Y" };
const DESCRIBED = [{ value: "x", label: "X", description: "Explains X" }, Y];

function renderSelect(props: Pick<SelectProps, "options" | "display" | "radioVariant" | "value">) {
  render(<Input kind="select" id="s" name="s" onChange={() => {}} {...props} />);
}

function renderCombobox(value: string): void {
  render(
    <ComboboxInput
      id="combo"
      name="combo"
      value={value}
      onChange={() => {}}
      options={OPTIONS}
      defaultOpen
    />,
  );
}

describe("groupOptions", () => {
  test("ungrouped options come first, groups follow in order of first occurrence", () => {
    const sections = groupOptions([
      { value: "1", group: "B" },
      { value: "2" },
      { value: "3", group: "A" },
      { value: "4", group: "B" },
      { value: "5", group: "" },
    ]);
    expect(sections.map((s) => [s.heading, s.options.map((o) => o.value)])).toEqual([
      [undefined, ["2", "5"]],
      ["B", ["1", "4"]],
      ["A", ["3"]],
    ]);
  });
});

describe("ComboboxInput description and group", () => {
  test("renders group headings and the description line; trigger shows the label only", async () => {
    renderCombobox("a");
    await screen.findByText("Cloud");
    screen.getByText("Local");
    screen.getByText("Runs on your hardware");
    expect(screen.getByTestId("combobox-combo").textContent).toBe("Alpha");
  });

  test("local search also matches the description", async () => {
    renderCombobox("");
    const searchInput = await screen.findByRole("combobox");
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: "hardware" } });
    });
    screen.getByText("Beta");
    expect(screen.queryByText("Alpha")).toBeNull();
    expect(screen.queryByText("Gamma")).toBeNull();
  });

  test("multi-mode keeps working with grouped options", async () => {
    const picked: (readonly string[])[] = [];
    render(
      <ComboboxInput
        id="combo"
        name="combo"
        multiple
        value={["a"]}
        onChange={(v) => picked.push(v)}
        options={OPTIONS}
        defaultOpen
      />,
    );
    await act(async () => {
      fireEvent.click(await screen.findByText("Gamma"));
    });
    expect(picked).toEqual([["a", "c"]]);
  });
});

describe("select Input presentation with description or group", () => {
  test("without description or group two short options stay segmented", () => {
    renderSelect({ value: "x", options: [{ value: "x", label: "X" }, Y] });
    screen.getByTestId("segmented-s");
  });

  test("display radio with a description renders the radio list, not the segmented control", () => {
    renderSelect({ value: "x", display: "radio", options: DESCRIBED });
    expect(screen.queryByTestId("segmented-s")).toBeNull();
    screen.getByTestId("radio-list-s");
  });

  test("the heuristic also switches to the radio list when an option has a group", () => {
    renderSelect({ value: "x", options: [{ value: "x", label: "X", group: "G" }, Y] });
    expect(screen.queryByTestId("segmented-s")).toBeNull();
    screen.getByTestId("radio-list-s");
  });

  test("display dropdown stays a dropdown despite descriptions", () => {
    renderSelect({ value: "x", display: "dropdown", options: DESCRIBED });
    screen.getByTestId("combobox-s");
    expect(screen.queryByTestId("radio-list-s")).toBeNull();
  });

  test("radio list: description linked by aria-describedby, groups as headings in one group", () => {
    renderSelect({ value: "a", display: "radio", options: OPTIONS });
    const radios = within(screen.getByRole("radiogroup")).getAllByRole("radio");
    expect(radios).toHaveLength(4);
    const describedByOf = (value: string) =>
      screen.getByTestId(`radio-list-s-${value}`).getAttribute("aria-describedby");
    const describedBy = describedByOf("a");
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe("First of the cloud");
    expect(describedByOf("b")).not.toBeNull();
    expect(describedByOf("c")).toBeNull();
    screen.getByTestId("radio-list-s-group-Cloud");
    screen.getByTestId("radio-list-s-group-Local");
    // Ungrouped first, then Cloud, then Local — the DOM order drives native arrow navigation.
    expect(radios.map((r) => r.getAttribute("value"))).toEqual(["solo", "a", "c", "b"]);
  });

  test("radio list card variant shows the description too", () => {
    renderSelect({ value: "a", radioVariant: "card", options: OPTIONS });
    screen.getByText("Runs on your hardware");
  });
});
