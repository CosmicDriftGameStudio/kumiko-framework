// The select input in its presentations (segmented, radio list, cards, dropdown) and the options a
// select field offers and shows on a screen.

import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { groupOptions } from "../../headless/option-groups.ts";
import { Field, Input } from "./_primitives-helpers.tsx";
import { editScreen, entityWith, mount, section } from "./_render-edit-stage.tsx";
import { cellOf, mountList } from "./_render-list-stage.tsx";
import { click, fireEvent, render, screen, within } from "./test-utils.tsx";

type SelectProps = Extract<ComponentProps<typeof Input>, { kind: "select" }>;

const FREE = { value: "free", label: "Free" };
const PRO = { value: "pro", label: "Pro" };
const PLANS = [
  FREE,
  { ...PRO, description: "ab Starter", disabled: true },
  { value: "max", label: "Max", description: "ab Business", disabled: true },
];
const GROUPED = [
  { value: "solo", label: "Solo", description: "Ungrouped choice" },
  { value: "a", label: "Alpha", description: "First of the cloud", group: "Cloud" },
  { value: "b", label: "Beta", description: "Runs on your hardware", group: "Local" },
  { value: "c", label: "Gamma", group: "Cloud" },
];

const input = (props: Partial<SelectProps>) => (
  <Input
    kind="select"
    id="plan"
    name="plan"
    value="free"
    options={[FREE, PRO]}
    onChange={() => {}}
    {...props}
  />
);

/** Mounts a select whose first option is chosen; `picked` lists what it reported. */
function showSelect(props: Partial<SelectProps> = {}) {
  const picked: string[] = [];
  const view = render(input({ onChange: (value) => picked.push(value), ...props }));
  return { picked, change: (next: Partial<SelectProps>) => view.rerender(input(next)) };
}
const segment = (value: string) => screen.getByTestId<HTMLButtonElement>(`segmented-plan-${value}`);
const radio = (value: string) => screen.getByTestId<HTMLInputElement>(`radio-list-plan-${value}`);

describe("select presentation", () => {
  const described = [{ ...FREE, description: "Explains Free" }, PRO];

  test.each<[string, Partial<SelectProps>, string]>([
    ["two short options are segmented", {}, "segmented"],
    ["display radio with a description", { display: "radio", options: described }, "radio-list"],
    ["an option with a group", { options: [{ ...FREE, group: "G" }, PRO] }, "radio-list"],
    ["display dropdown despite one", { display: "dropdown", options: described }, "combobox"],
  ])("%s", (_name, props, expected) => {
    showSelect(props);
    const presentations = ["segmented", "radio-list", "combobox"];
    expect(presentations.filter((kind) => screen.queryByTestId(`${kind}-plan`) !== null)).toEqual([
      expected,
    ]);
  });

  test("radio list: description linked by aria-describedby, groups as headings", () => {
    showSelect({ value: "a", display: "radio", options: GROUPED });
    const descriptionOf = (value: string) => {
      const id = radio(value).getAttribute("aria-describedby");
      return id === null ? null : document.getElementById(id)?.textContent;
    };
    expect(["a", "b", "c"].map(descriptionOf)).toStrictEqual([
      "First of the cloud",
      "Runs on your hardware",
      null,
    ]);
    expect(screen.getAllByTestId(/^radio-list-plan-group-/).map((g) => g.textContent)).toEqual([
      expect.stringContaining("Cloud"),
      expect.stringContaining("Local"),
    ]);
    // Ungrouped first, then Cloud, then Local: the DOM order drives native arrow navigation.
    const radios = within(screen.getByRole("radiogroup")).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("value"))).toEqual(["solo", "a", "c", "b"]);
  });

  test("cards show description and aside; the list variant ignores the aside", () => {
    const options = [{ ...FREE, aside: "0 €", description: "For a start" }, PRO];
    const { change } = showSelect({ options, radioVariant: "card" });
    expect(radio("free").closest("label")?.textContent).toBe("FreeFor a start0 €");
    change({ options, display: "radio" });
    expect(radio("free").closest("label")?.textContent).toBe("FreeFor a start");
  });

  test("groupOptions: ungrouped first, groups follow in order of first occurrence", () => {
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

describe("select with an empty label", () => {
  const optional = { value: "pro", display: "dropdown", emptyLabel: "Kein Plan" } as const;

  test("offers it as the option that clears", async () => {
    const { picked } = showSelect(optional);
    await click(screen.getByTestId("combobox-plan"));
    await click(screen.getByText("Kein Plan"));
    expect(picked).toEqual([""]);
  });

  test("a required select does not offer the clearing row", async () => {
    showSelect({ ...optional, required: true });
    await click(screen.getByTestId("combobox-plan"));
    expect(screen.queryByText("Kein Plan")).toBeNull();
  });
});

describe("search field of a dropdown", () => {
  const numbered = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ value: `v${i}`, label: `Choice ${i}` }));

  test.each([
    [5, true],
    [6, false],
  ])("%i fixed options: field read-only is %p", async (count, readOnly) => {
    showSelect({ value: "v0", options: numbered(count), display: "dropdown" });
    await click(screen.getByTestId("combobox-plan"));
    const search = document.querySelector<HTMLInputElement>("[cmdk-input]");
    expect(search?.readOnly).toBe(readOnly);
  });
});

describe("select with disabled options", () => {
  test("dropdown appends the hint to the label and does not pick a disabled option", async () => {
    const { picked } = showSelect({ options: PLANS, display: "dropdown" });
    await click(screen.getByTestId("combobox-plan"));
    const pro = await screen.findByTestId("combobox-plan-option-pro");
    expect(pro.textContent).toContain("Pro (ab Starter)");
    expect(pro.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(pro);
    expect(picked).toEqual([]);
  });

  test.each<[string, Partial<SelectProps>]>([
    ["radio list", { display: "radio" }],
    ["radio cards", { radioVariant: "card" }],
  ])("%s: disables the input and shows the hint as description", (_name, props) => {
    const { picked } = showSelect({ options: PLANS, ...props });
    expect(["free", "pro", "max"].map((plan) => radio(plan).disabled)).toEqual([false, true, true]);
    expect(radio("max").closest("label")?.textContent).toContain("ab Business");
    fireEvent.click(radio("pro"));
    expect(picked).toEqual([]);
  });

  test("segmented control disables the segment and arrow keys skip it", () => {
    const { picked } = showSelect({
      options: [FREE, { ...PRO, disabled: true }, { value: "max", label: "Max" }],
      display: "radio",
    });
    expect(segment("pro").disabled).toBe(true);
    fireEvent.click(segment("pro"));
    expect(picked).toEqual([]);
    fireEvent.keyDown(segment("free"), { key: "ArrowRight" });
    expect(picked).toEqual(["max"]);
  });
});

describe("accessible name of the radiogroup", () => {
  const nameOf = (testId: string) => {
    const group = screen.getByTestId(testId);
    return [group.getAttribute("aria-labelledby"), group.getAttribute("aria-label")];
  };

  test("inside a labelled Field the group is named by the Field label", () => {
    render(
      <Field id="plan" label="Status">
        {input({})}
      </Field>,
    );
    expect(nameOf("segmented-plan")).toEqual(["plan-label", null]);
  });

  test.each<[string, Partial<SelectProps>]>([
    ["segmented-plan", {}],
    ["radio-list-plan", { radioVariant: "card" }],
  ])("%s without a Field: aria-label, no dangling aria-labelledby", (testId, props) => {
    showSelect({ name: "status", ...props });
    expect(nameOf(testId)).toEqual([null, "status"]);
  });
});

describe("options of a select field on a screen", () => {
  test("conditionalOptions: the heartbeat-only option comes with the kind", async () => {
    const entity = entityWith({
      kind: { type: "select", options: ["http", "heartbeat"] },
      interval: {
        type: "select",
        options: ["60", "300", "3600"],
        conditionalOptions: [{ options: ["3600"], when: { field: "kind", eq: "heartbeat" } }],
      },
    });
    mount({
      entity,
      screen: editScreen({ sections: [section("Basics", "kind", "interval")] }),
      initial: { kind: "http", interval: "60" },
    });
    const interval = screen.getByTestId("combobox-kumiko-edit-interval");
    const offered = () =>
      screen.getAllByRole("option").map((option) => option.dataset["testid"]?.split("-").at(-1));

    await click(interval);
    expect(offered()).toStrictEqual(["60", "300"]);
    fireEvent.keyDown(interval, { key: "Escape" });
    fireEvent.click(screen.getByTestId("segmented-kumiko-edit-kind-heartbeat"));
    await click(interval);
    expect(offered()).toStrictEqual(["60", "300", "3600"]);
  });

  // Only slug-shaped values are humanized; a dotted one shows its translation or stays raw.
  test.each([
    ["mobile.de", "mobile.de"],
    ["coches.net", "coches.net (Spanien)"],
    ["degraded-performance", "Degraded performance"],
  ])("a list cell shows %s as %s", (kanal, shown) => {
    mountList({
      fields: {
        kanal: { type: "select", options: ["mobile.de", "coches.net", "degraded-performance"] },
      },
      rows: [{ id: "r1", kanal }],
      locale: "de",
      texts: { de: { "tasks:entity:task:field:kanal:option:coches.net": "coches.net (Spanien)" } },
    });
    expect(cellOf("r1", "kanal").textContent).toBe(shown);
  });
});
