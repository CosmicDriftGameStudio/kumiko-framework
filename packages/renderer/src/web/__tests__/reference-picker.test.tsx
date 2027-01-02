// A reference field showing its stored record: where the label comes from, records beyond the first
// options page, and renames made by someone else.

import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { REFERENCE_COMBOBOX_LIMIT } from "../../hooks/reference-limits.ts";
import { useReferenceLookup } from "../../hooks/use-reference-lookup.ts";
import { DispatcherProvider } from "../../index.ts";
import { showForm } from "./_action-form-stage.tsx";
import { liveEvents } from "./_kumiko-screen-helpers.tsx";
import { picker, pickerShows } from "./_picker-stage.tsx";
import { editScreen, entityWith, mount, save } from "./_render-edit-stage.tsx";
import {
  act,
  click,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const LIST = "catalog:query:widget:list";
const OPTIONS = "catalog:query:widget-options";
const WIDGET_COUNT = REFERENCE_COMBOBOX_LIMIT + 10;
const LAST = `widget-${WIDGET_COUNT}`;
const widget = { type: "reference", entity: "catalog:widget", labelField: "name" } as const;

type Asked = {
  readonly limit?: number;
  readonly ids?: readonly string[];
  readonly filters?: readonly { field: string; op: string; value: readonly string[] }[];
};

/**
 * Two handlers over the same widgets: the entity list narrows by an `id in` filter, the author's
 * options handler knows only `ids` and composes a label. Both cap their page at `limit`.
 */
function widgetServer() {
  const asked: { type: string; payload: Asked }[] = [];
  const dispatcher = createMockDispatcher({
    query: async (type, rawPayload) => {
      const payload = rawPayload as Asked;
      asked.push({ type, payload });
      const ids =
        type === OPTIONS
          ? payload.ids
          : payload.filters?.find(({ field, op }) => field === "id" && op === "in")?.value;
      const numbers = Array.from({ length: WIDGET_COUNT }, (_, index) => index + 1);
      const rows = numbers
        .map((number) => ({
          id: `widget-${number}`,
          ...(type === OPTIONS ? { label: `Option ${number}` } : { name: `Widget ${number}` }),
        }))
        .filter(({ id }) => ids?.includes(id) ?? true);
      const nextCursor = rows.length > (payload.limit ?? 0) ? "next" : null;
      return { isSuccess: true, data: { rows: rows.slice(0, payload.limit), nextCursor } };
    },
  });
  return { asked, dispatcher };
}

function mountAssignee(field: Record<string, unknown>, readOnly = false, assignee = LAST) {
  const { asked, dispatcher } = widgetServer();
  const { sent } = mount(
    {
      entity: entityWith({ assignee: { ...widget, ...field } }),
      screen: editScreen({ sections: [{ fields: [{ field: "assignee", readOnly }] }] }),
      initial: { assignee },
      valueDisplay: readOnly ? "text" : undefined,
    },
    { dispatcher },
  );
  return { asked, sent };
}

describe("reference label of a stored record", () => {
  test("a record beyond the first options page shows its label", async () => {
    mountAssignee({});
    await pickerShows("assignee", `Widget ${WIDGET_COUNT}`);
    expect(picker("assignee").textContent).toBe(`Widget ${WIDGET_COUNT}`);
  });

  // A strict author handler rejects the list `filters`; the entity's own list may have no
  // readable column, so it is never asked.
  test.each([
    ["picker", false, "combobox-kumiko-edit-assignee"],
    ["read-only value", true, "field-value-assignee"],
  ])("optionsQuery, %s: page by limit, record by ids", async (_name, readOnly, testId) => {
    const { asked } = mountAssignee({ optionsQuery: OPTIONS }, readOnly);
    await waitFor(() =>
      expect(screen.getByTestId(testId).textContent).toBe(`Option ${WIDGET_COUNT}`),
    );
    expect([...new Set(asked.map(({ type }) => type))]).toEqual([OPTIONS]);
    const payloads = asked.map(({ payload }) => payload);
    expect(payloads.filter((payload) => "filters" in payload)).toEqual([]);
    expect(payloads).toContainEqual({ limit: REFERENCE_COMBOBOX_LIMIT });
  });

  test("optionsQuery: the opened picker offers the composed labels", async () => {
    const { asked } = mountAssignee({ optionsQuery: OPTIONS }, false, "");
    await click(picker("assignee"));
    const options = await screen.findAllByRole("option");
    expect(options[0]?.textContent).toBe("Option 1");
    expect(asked.map(({ type }) => type)).not.toContain(LIST);
  });

  test("optionsQuery: a reference cell of an embedded list asks the declared handler", async () => {
    const { asked, dispatcher } = widgetServer();
    const schema = { assignee: { ...widget, optionsQuery: OPTIONS } };
    mount(
      {
        entity: entityWith({ tasks: { type: "embedded", multiple: true, schema } }),
        screen: editScreen({ sections: [{ fields: ["tasks"] }] }),
        initial: { tasks: [{ assignee: "" }] },
      },
      { dispatcher },
    );
    const cell = document.querySelector("[data-cell-id] button");
    if (cell === null) throw new Error("expected the reference cell's combobox");
    await click(cell);
    const options = await screen.findAllByRole("option");
    expect(options[0]?.textContent).toBe("Option 1");
    expect([...new Set(asked.map(({ type }) => type))]).toEqual([OPTIONS]);
  });
});

describe("detaching a reference", () => {
  test("the None row leaves while searching and otherwise saves null", async () => {
    const { sent } = mountAssignee({}, false, "widget-1");
    await pickerShows("assignee", "Widget 1");
    await click(picker("assignee"));
    const search = screen.getByPlaceholderText("Search…");
    fireEvent.change(search, { target: { value: "Widget 2" } });
    await waitFor(() => expect(screen.queryByText("None")).toBeNull());
    fireEvent.change(search, { target: { value: "" } });
    await click(await screen.findByText("None"));
    await save();
    expect(sent.at(-1)?.payload).toMatchObject({ assignee: null });
  });
});

function NameProbe(): ReactNode {
  const { map } = useReferenceLookup("crm", "contact", "name", ["c1"]);
  return <span data-testid="name">{map.get("c1")}</span>;
}

describe("a linked record renamed by someone else", () => {
  test("shows its new name while the open options keep their order", async () => {
    let page = ["Alpha", "Beta", "Gamma"].map((name, index) => ({ id: `w${index + 1}`, name }));
    const live = liveEvents();
    showForm(
      { fields: { assignee: widget }, urlPrefillFields: ["assignee"] },
      {
        params: { assignee: "w2" },
        frame: live.frame,
        answers: {
          [LIST]: ({ filters }: Asked) =>
            page.filter(({ id }) => filters?.[0]?.value.includes(id) ?? true),
        },
      },
    );
    await pickerShows("assignee", "Beta");
    await click(picker("assignee"));
    const optionLabels = () =>
      screen.getAllByRole("option").map((option) => option.textContent?.trim());
    await waitFor(() => expect(optionLabels()).toEqual(["Alpha", "Beta", "Gamma", "None"]));

    page = page.map((row) => (row.id === "w2" ? { ...row, name: "Beta renamed" } : row)).reverse();
    act(() => live.emit("widget"));

    await pickerShows("assignee", "Beta renamed");
    expect(picker("assignee").getAttribute("aria-expanded")).toBe("true");
    expect(optionLabels()).toEqual(["Alpha", "Beta renamed", "Gamma", "None"]);
  });

  test("useReferenceLookup resolves the new name", async () => {
    let name = "Old Name";
    const live = liveEvents();
    const dispatcher = createMockDispatcher({
      query: () => ({ isSuccess: true, data: { rows: [{ id: "c1", name }], nextCursor: null } }),
    });
    render(
      live.frame(
        <DispatcherProvider dispatcher={dispatcher}>
          <NameProbe />
        </DispatcherProvider>,
      ),
    );
    await waitFor(() => expect(screen.getByTestId("name").textContent).toBe("Old Name"));
    name = "New Name";
    act(() => live.emit("contact"));
    await waitFor(() => expect(screen.getByTestId("name").textContent).toBe("New Name"));
  });
});
