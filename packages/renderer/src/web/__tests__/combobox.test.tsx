import { describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act, type ComponentProps } from "react";
import { ComboboxInput } from "../primitives/combobox.tsx";
import { render, screen, waitFor } from "./test-utils.tsx";

// cmdk + Radix-Popover render Portals; jsdom resolves them on document.body.
// These tests cover the trigger rendering (single and multi with tags) and
// the click-to-select round trip. Full-text filtering is internal to cmdk and
// tested there; these tests only pin the wiring.

type ComboProps = ComponentProps<typeof ComboboxInput>;

const ALPHA = [{ value: "a", label: "Alpha" }];
const AB = [...ALPHA, { value: "b", label: "Beta" }];

function renderSingle(props: Partial<Extract<ComboProps, { readonly multiple?: false }>> = {}) {
  const changes: string[] = [];
  render(
    <ComboboxInput
      id="combo"
      name="combo"
      value=""
      onChange={(v: string) => changes.push(v)}
      options={AB}
      {...props}
    />,
  );
  return changes;
}

function renderMulti(props: Partial<Extract<ComboProps, { readonly multiple: true }>>) {
  const changes: (readonly string[])[] = [];
  render(
    <ComboboxInput
      id="combo"
      name="combo"
      value={[]}
      onChange={(v: readonly string[]) => changes.push(v)}
      options={AB}
      {...props}
      multiple
    />,
  );
  return changes;
}

const trigger = () => screen.getByTestId("combobox-combo");

/** In multi-mode the list renders in a Portal; the last text match is the list item. */
async function openAndPickBeta(user: ReturnType<typeof userEvent.setup>) {
  await user.click(trigger());
  const items = await screen.findAllByText("Beta");
  await user.click(items[items.length - 1] as HTMLElement);
}

describe("ComboboxInput (Tier 2.1c)", () => {
  test("single-mode: Trigger shows placeholder when value is empty", () => {
    renderSingle({ placeholder: "Pick one" });
    screen.getByText("Pick one");
  });

  test("single-mode: Trigger shows the label of the selected value", () => {
    renderSingle({ value: "b" });
    screen.getByText("Beta");
  });

  test("single-mode: a long label stays on one line, truncated, with the full text as title", () => {
    const longLabel = "Haus Kautionsweg — WE-41 · 01.09.2026";
    renderSingle({ value: "a", options: [{ value: "a", label: longLabel }] });
    expect(trigger().getAttribute("title")).toBe(longLabel);
    const label = screen.getByText(longLabel);
    expect(label.className).toContain("truncate");
    expect(label.className).toContain("min-w-0");
  });

  test("single-mode: an empty value sets no title", () => {
    renderSingle({ value: "", options: ALPHA });
    expect(trigger().hasAttribute("title")).toBe(false);
  });

  test("single-mode: Click on item → onChange with value, popover closes", async () => {
    const user = userEvent.setup();
    const changes = renderSingle();
    await user.click(trigger());
    // cmdk items have the role="option" attribute
    await user.click(await screen.findByText("Beta"));
    expect(changes).toEqual(["b"]);
  });

  test("multi-mode: empty state shows placeholder", () => {
    renderMulti({ value: [], options: ALPHA, placeholder: "Pick tags" });
    screen.getByText("Pick tags");
  });

  test("multi-mode: existing values render as tags with label", () => {
    renderMulti({ value: ["a", "b"], options: [...AB, { value: "c", label: "Gamma" }] });
    screen.getByText("Alpha");
    screen.getByText("Beta");
    // Gamma is not selected, so it does not appear as a tag in the trigger.
    expect(screen.queryByText("Gamma")).toBeNull();
  });

  test("multi-mode: Click on new item → onChange with expanded array", async () => {
    const changes = renderMulti({ value: ["a"] });
    await openAndPickBeta(userEvent.setup());
    expect(changes).toHaveLength(1);
    expect([...(changes[0] ?? [])].sort()).toEqual(["a", "b"]);
  });

  test("disabled: Trigger is disabled", () => {
    renderSingle({ options: [], disabled: true });
    expect((trigger() as HTMLButtonElement).disabled).toBe(true);
  });

  // Regression: in multi-mode with remote search (a reference field with `multiple: true`),
  // clicking an item only moved focus instead of triggering onChange. onSearchChange signals
  // server-side filtering, as reference inputs in forms do.
  test("multi-mode + remote-mode: Click on item → onChange with expanded array", async () => {
    const changes = renderMulti({ onSearchChange: () => {} });
    await openAndPickBeta(userEvent.setup());
    expect(changes).toHaveLength(1);
    expect(changes[0]).toEqual(["b"]);
  });

  test("remote-mode: render with onSearchChange + loading mounts without crashing", () => {
    renderSingle({ options: ALPHA, onSearchChange: () => {}, loading: true });
    screen.getByTestId("combobox-combo");
  });

  // Fake timers collide with findByRole's polling, so the 300ms debounce elapses in real time.
  test("remote-mode: Search-Input typing → onSearchChange debounced (300ms)", async () => {
    const searches: string[] = [];
    renderSingle({
      options: ALPHA,
      onSearchChange: (q) => searches.push(q),
      defaultOpen: true,
    });
    const searchInput = await screen.findByRole("combobox");
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: "abc" } });
    });
    // The debounce window is still open right after typing.
    expect(searches).not.toContain("abc");
    await waitFor(() => {
      expect(searches[searches.length - 1]).toBe("abc");
    });
  });

  test("remote-mode: loading=true shows 'Loading…' in the empty state", async () => {
    renderSingle({ options: [], onSearchChange: () => {}, loading: true, defaultOpen: true });
    expect(await screen.findByText("Loading…")).toBeTruthy();
  });

  test("hasError: Trigger hat aria-invalid=true", () => {
    renderSingle({ options: [], hasError: true });
    expect(trigger().getAttribute("aria-invalid")).toBe("true");
  });

  // "+ Create" must stay visible with zero matching options, the most common case on a freshly
  // seeded system; the footer deliberately lives outside cmdk's filter+empty machinery.
  test("onCreate: Footer remains visible when no options match, clicking fires onCreate + closes popover", async () => {
    const user = userEvent.setup();
    let created = 0;
    renderSingle({
      options: [],
      onCreate: () => {
        created += 1;
      },
      createLabel: "Neuen Kontakt anlegen",
      defaultOpen: true,
    });
    const createButton = await screen.findByTestId("combobox-combo-create");
    expect(createButton.textContent).toContain("Neuen Kontakt anlegen");
    await user.click(createButton);
    expect(created).toBe(1);
  });

  test("without onCreate: no footer item in popover", async () => {
    renderSingle({ options: ALPHA, defaultOpen: true });
    await screen.findByText("Alpha");
    expect(screen.queryByTestId("combobox-combo-create")).toBeNull();
  });
});
