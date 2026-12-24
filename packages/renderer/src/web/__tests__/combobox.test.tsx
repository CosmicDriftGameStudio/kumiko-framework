// The combobox itself: trigger, click to select, remote search and the "+ Create" footer. The
// filtering is cmdk's own and only its wiring is pinned here.

import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { ComboboxInput } from "../primitives/combobox.tsx";
import { act, click, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

type ComboProps = ComponentProps<typeof ComboboxInput>;
type SingleProps = Extract<ComboProps, { readonly multiple?: false }>;
type MultiProps = Extract<ComboProps, { readonly multiple: true }>;

const ALPHA = { value: "a", label: "Alpha" };
const BETA = { value: "b", label: "Beta" };
const GROUPED = [
  { ...ALPHA, description: "First of the cloud", group: "Cloud" },
  { ...BETA, description: "Runs on your hardware", group: "Local" },
  { value: "c", label: "Gamma", group: "Cloud" },
];
const base = { id: "combo", name: "combo", options: [ALPHA, BETA] };

/** `changes` lists what the combobox reported. */
function showSingle(props: Partial<SingleProps> = {}) {
  const changes: string[] = [];
  render(<ComboboxInput {...base} value="" onChange={(v) => changes.push(v)} {...props} />);
  return changes;
}

function showMulti(props: Partial<MultiProps> = {}) {
  const changes: (readonly string[])[] = [];
  render(
    <ComboboxInput {...base} value={[]} onChange={(v) => changes.push(v)} {...props} multiple />,
  );
  return changes;
}

const trigger = () => screen.getByTestId<HTMLButtonElement>("combobox-combo");
const option = (name: RegExp) => screen.findByRole("option", { name });
const optionNames = () => screen.queryAllByRole("option").map((item) => item.textContent);

async function search(value: string): Promise<void> {
  const searchInput = await screen.findByRole("combobox");
  await act(async () => {
    fireEvent.change(searchInput, { target: { value } });
  });
}

describe("combobox trigger", () => {
  test.each<[string, Partial<SingleProps>, string]>([
    ["the placeholder while empty", { placeholder: "Pick one" }, "Pick one"],
    ["the label of the selected value", { value: "b" }, "Beta"],
  ])("single: shows %s", (_name, props, shown) => {
    showSingle(props);
    expect(trigger().textContent).toBe(shown);
  });

  test.each<[string, Partial<MultiProps>, string]>([
    ["the placeholder while empty", { placeholder: "Pick tags" }, "Pick tags"],
    [
      "a tag for each value, none for the rest",
      { value: ["a", "b"], options: GROUPED },
      "AlphaBeta",
    ],
  ])("multi: shows %s", (_name, props, shown) => {
    showMulti(props);
    expect(trigger().textContent).toBe(shown);
  });

  test("a long label stays on one line, truncated, with the full text as title", () => {
    const label = "Haus Kautionsweg — WE-41 · 01.09.2026";
    showSingle({ value: "a", options: [{ value: "a", label }] });
    expect(trigger().getAttribute("title")).toBe(label);
    const classes = [...screen.getByText(label).classList];
    expect(classes).toContain("truncate");
    expect(classes).toContain("min-w-0");
  });

  test("an empty value sets no title", () => {
    showSingle();
    expect(trigger().hasAttribute("title")).toBe(false);
  });

  test("disabled and hasError reach the trigger", () => {
    showSingle({ disabled: true, hasError: true });
    expect(trigger().disabled).toBe(true);
    expect(trigger().getAttribute("aria-invalid")).toBe("true");
  });
});

describe("choosing in the combobox", () => {
  test("single: a click reports the value", async () => {
    const changes = showSingle();
    await click(trigger());
    await click(await option(/Beta/));
    expect(changes).toEqual(["b"]);
  });

  // With a remote search (a reference field with `multiple: true`) a click once only moved focus.
  test.each<[string, Partial<MultiProps>, readonly string[]]>([
    ["a click adds to the values", { value: ["a"] }, ["a", "b"]],
    ["with remote search too", { onSearchChange: () => {} }, ["b"]],
    ["with grouped options too", { value: ["a"], options: GROUPED }, ["a", "b"]],
  ])("multi: %s", async (_name, props, expected) => {
    const changes = showMulti(props);
    await click(trigger());
    await click(await option(/Beta/));
    expect(changes.map((values) => values.toSorted())).toEqual([[...expected]]);
  });

  test("group headings and descriptions show in the list, the trigger shows the label", async () => {
    showSingle({ value: "a", options: GROUPED, defaultOpen: true });
    const list = await screen.findByRole("listbox");
    expect(list.textContent).toBe(
      "CloudAlphaFirst of the cloudGammaLocalBetaRuns on your hardware",
    );
    expect(trigger().textContent).toBe("Alpha");
  });

  test("local search also matches the description", async () => {
    showSingle({ options: GROUPED, defaultOpen: true });
    await search("hardware");
    expect(optionNames()).toEqual(["BetaRuns on your hardware"]);
  });
});

describe("combobox with remote search", () => {
  // Fake timers collide with findByRole's polling, so the 300ms debounce elapses in real time.
  test("typing calls onSearchChange debounced", async () => {
    const searches: string[] = [];
    showSingle({ onSearchChange: (query) => searches.push(query), defaultOpen: true });
    await search("abc");
    expect(searches).not.toContain("abc");
    await waitFor(() => expect(searches.at(-1)).toBe("abc"));
  });

  test("loading shows 'Loading…' in the empty state", async () => {
    showSingle({ options: [], onSearchChange: () => {}, loading: true, defaultOpen: true });
    expect((await screen.findByText("Loading…")).closest("[role=dialog]")).not.toBeNull();
  });
});

describe("combobox create footer", () => {
  // It must stay with zero matching options, the most common case on a freshly seeded system.
  test("shows without matching options, a click fires onCreate", async () => {
    let created = 0;
    showSingle({
      options: [],
      onCreate: () => {
        created += 1;
      },
      createLabel: "Neuen Kontakt anlegen",
      defaultOpen: true,
    });
    const footer = await screen.findByTestId("combobox-combo-create");
    expect(footer.textContent).toContain("Neuen Kontakt anlegen");
    await click(footer);
    expect(created).toBe(1);
  });

  test("without onCreate there is none", async () => {
    showSingle({ defaultOpen: true });
    await option(/Alpha/);
    expect(screen.queryByTestId("combobox-combo-create")).toBeNull();
  });
});
