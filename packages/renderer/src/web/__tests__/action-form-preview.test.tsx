import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
  NavProvider,
} from "../../index.ts";
import { clearFileMetaCache } from "../primitives/file-thumbnail.tsx";
import {
  createMockDispatcher,
  fireEvent,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  waitFor,
} from "./test-utils.tsx";

const form: ActionFormScreenDefinition = {
  id: "set-status",
  type: "actionForm",
  handler: "tasks:write:set-status",
  fields: {
    status: { type: "text", required: true },
    note: { type: "text" },
  },
  layout: { sections: [{ fields: ["status", "note"] }] },
  preview: {
    query: "tasks:query:set-status-preview",
    fields: ["status"],
    title: "Preview",
    facts: [{ field: "count", label: "Affected tasks" }],
    list: {
      field: "tasks",
      columns: [
        { field: "title", label: "Task" },
        { field: "after", label: "New status" },
      ],
    },
  },
};

const memoryNav = {
  route: { screenId: "set-status" },
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

function renderForm(dispatcher: Dispatcher, screenDefinition: ActionFormScreenDefinition = form) {
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      <NavProvider value={memoryNav}>
        <KumikoScreen
          schema={{ featureName: "tasks", entities: {}, screens: [screenDefinition] }}
          qn="tasks:screen:set-status"
        />
      </NavProvider>
    </DispatcherProvider>,
  );
}

function typeInto(id: string, value: string): void {
  fireEvent.change(document.querySelector(`#kumiko-edit-${id}`) as HTMLInputElement, {
    target: { value },
  });
}

function factText(testId: string): string {
  return screen.getByTestId(testId).textContent ?? "";
}

describe("actionForm preview", () => {
  restoreViewportWidthAfterEach();
  test("single-line facts sit side by side as KPI tiles in one band", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          principal: { amount: 10000, currency: "EUR" },
          total: { amount: 10500, currency: "EUR" },
        },
      }),
    });
    renderForm(dispatcher, {
      ...form,
      preview: {
        query: "tasks:query:set-status-preview",
        fields: ["status"],
        facts: [
          { field: "principal", label: "Principal", type: "money" },
          { field: "total", label: "Total", type: "money", emphasize: true },
        ],
      },
    });

    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview"));
    const principal = screen.getByTestId("action-form-preview-fact-0");
    const total = screen.getByTestId("action-form-preview-fact-1");
    expect(principal.parentElement).toBe(total.parentElement);
    expect(principal.querySelector("dd")).toBeNull();
    expect(factText("action-form-preview-fact-0")).toBe("Principal€100.00");
    expect(factText("action-form-preview-fact-1")).toBe("Total€105.00");
    expect(total.className).toContain("ring-2");
    expect(principal.className).not.toContain("ring-2");
  });

  test("a long text fact leaves the name-value list and shows its label above the text", async () => {
    const note = "Two smoke detectors in the stairwell do not work at all.";
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { count: 2, note } }),
    });
    renderForm(dispatcher, {
      ...form,
      preview: {
        query: "tasks:query:set-status-preview",
        fields: ["status"],
        facts: [
          { field: "count", label: "Affected tasks", type: "number" },
          { field: "note", label: "Note" },
        ],
      },
    });

    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview"));
    const count = screen.getByTestId("action-form-preview-fact-0");
    const noteFact = screen.getByTestId("action-form-preview-fact-1");
    expect(factText("action-form-preview-fact-0")).toBe("Affected tasks2");
    expect(noteFact.parentElement).not.toBe(count.parentElement);
    expect(screen.getByTestId("action-form-preview-fact-1-line-0").textContent).toBe(note);
  });

  test("footer rows sit in the table footer under their column, formatted like the body, and the panel is no hint banner", async () => {
    const money = (amount: number) => ({ amount, currency: "EUR" });
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          rows: [{ month: "2026-01", rent: money(103000), open: money(78115) }],
          sumRent: money(618000),
          sumOpen: money(593115),
          total: money(593115),
        },
      }),
    });
    renderForm(dispatcher, {
      ...form,
      preview: {
        query: "tasks:query:set-status-preview",
        fields: ["status"],
        title: "Claim",
        list: {
          field: "rows",
          columns: [
            { field: "month", label: "Month" },
            { field: "rent", label: "Rent", type: "money" },
            { field: "open", label: "Open", type: "money" },
          ],
          footer: [
            { label: "Sum", cells: { rent: "sumRent", open: "sumOpen" } },
            { label: "Total claim", cells: { open: "total" }, emphasize: true },
          ],
        },
      },
    });

    typeInto("status", "blocked");
    const panel = await screen.findByTestId("action-form-preview");
    expect(panel.querySelector("[data-section-title]")?.textContent).toBe("Claim");
    expect(screen.queryByRole("status")).toBeNull();
    const sum = screen.getByText("Sum").closest("tr");
    if (sum === null) throw new Error("expected the Sum footer row");
    expect(sum.closest("tfoot")).not.toBeNull();
    expect(Array.from(sum.children).map((cell) => cell.textContent)).toEqual([
      "Sum",
      "€6,180.00",
      "€5,931.15",
    ]);
    const total = screen.getByText("Total claim").closest("tr");
    if (total === null) throw new Error("expected the Total claim footer row");
    expect(Array.from(total.children).map((cell) => cell.textContent)).toEqual([
      "Total claim",
      "",
      "€5,931.15",
    ]);
    expect(total.hasAttribute("data-emphasize")).toBe(true);
    expect(sum.hasAttribute("data-emphasize")).toBe(false);
  });

  test("a changed form value runs the preview query and renders facts and list", async () => {
    const queries: { type: string; payload: unknown }[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string, payload: unknown) => {
        queries.push({ type, payload });
        return {
          isSuccess: true,
          data: {
            count: 2,
            tasks: [
              { title: "Quarterly VAT filing", after: "blocked" },
              { title: "Prepare audit", after: "blocked" },
            ],
          },
        };
      },
    });
    renderForm(dispatcher);

    expect(queries).toEqual([]);
    typeInto("note", "ignored: not a preview field");
    typeInto("status", "blocked");

    await waitFor(() => screen.getByTestId("action-form-preview"));
    expect(queries).toEqual([
      { type: "tasks:query:set-status-preview", payload: { status: "blocked" } },
    ]);
    expect(factText("action-form-preview-fact-0")).toBe("Affected tasks2");
    screen.getByText("Quarterly VAT filing");
    screen.getByText("Prepare audit");
  });

  test("on a phone each value of a preview card carries its column name", async () => {
    setViewportWidth(500);
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { count: 1, tasks: [{ title: "Quarterly VAT filing", after: "blocked" }] },
      }),
    });
    renderForm(dispatcher);
    typeInto("status", "blocked");

    await waitFor(() => screen.getByText("Quarterly VAT filing"));
    screen.getByText("New status:", { exact: false });
    expect(screen.queryByText("Task:", { exact: false })).toBeNull();
  });

  test("on a phone the result column of a card stands out and a zero column is left out", async () => {
    setViewportWidth(500);
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          months: [
            {
              period: "2026-02",
              paid: { amount: 0, currency: "EUR" },
              open: { amount: 103000, currency: "EUR" },
            },
          ],
        },
      }),
    });
    renderForm(dispatcher, {
      ...form,
      preview: {
        ...form.preview,
        query: "tasks:query:set-status-preview",
        list: {
          field: "months",
          columns: [
            { field: "period", label: "Month" },
            { field: "paid", label: "Paid", type: "money", hideZeroOnCard: true },
            { field: "open", label: "Open", type: "money", emphasize: true },
          ],
        },
      },
    });
    typeInto("status", "blocked");

    await waitFor(() => screen.getByText("2026-02"));
    expect(screen.queryByText("Paid")).toBeNull();
    expect(screen.getByText("Open").parentElement?.className).toContain("border-t");
  });

  test("an empty list under facts shows no empty state, a list-only preview keeps it", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { count: 0, tasks: [] },
      }),
    });
    const { unmount } = renderForm(dispatcher);
    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview-fact-0"));
    expect(screen.queryByText(/no[- ]entries/i)).toBeNull();
    unmount();

    const { facts: _facts, ...listOnly } = form.preview ?? { query: "" };
    renderForm(dispatcher, { ...form, preview: listOnly });
    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview"));
    screen.getByText(/no[- ]entries/i);
  });

  test("an emptied optional field is left out of the preview payload", async () => {
    const queries: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: async (_type: string, payload: unknown) => {
        queries.push(payload);
        return { isSuccess: true, data: { count: 0, tasks: [] } };
      },
    });
    renderForm(dispatcher, {
      ...form,
      preview: { query: "tasks:query:set-status-preview", fields: ["status", "note"] },
    });

    typeInto("note", "draft");
    typeInto("note", "");
    typeInto("status", "blocked");

    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries.at(-1)).toEqual({ status: "blocked" });
  });

  test("an untouched optional money field stays out of the preview payload", async () => {
    const queries: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: async (_type: string, payload: unknown) => {
        queries.push(payload);
        return { isSuccess: true, data: { count: 0, tasks: [] } };
      },
    });
    renderForm(dispatcher, {
      ...form,
      fields: {
        ...form.fields,
        fee: { type: "money", currency: { kind: "literal", code: "EUR" } },
      },
      layout: { sections: [{ fields: ["status", "note", "fee"] }] },
      preview: { query: "tasks:query:set-status-preview", fields: ["status", "fee"] },
    });

    typeInto("status", "blocked");

    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries.at(-1)).toEqual({ status: "blocked" });
  });

  test("typed facts and columns render formatted: money object and date string", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          total: { amount: 123450, currency: "EUR" },
          dueOn: "2026-11-30",
          rows: [{ label: "Rate 1", amount: { amount: 1250, currency: "EUR" } }],
        },
      }),
    });
    renderForm(dispatcher, {
      ...form,
      preview: {
        query: "tasks:query:set-status-preview",
        fields: ["status"],
        facts: [
          { field: "total", label: "Total", type: "money" },
          { field: "dueOn", label: "Due", type: "date" },
        ],
        list: {
          field: "rows",
          columns: [
            { field: "label", label: "Rate" },
            { field: "amount", label: "Amount", type: "money" },
          ],
        },
      },
    });

    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview"));
    expect(factText("action-form-preview-fact-0")).toBe("Total€1,234.50");
    const due = factText("action-form-preview-fact-1");
    expect(due).not.toContain("2026-11-30");
    expect(due).toContain("2026");
    screen.getByText("€12.50");
  });

  test("a failing preview query shows a hint and does not block the submit", async () => {
    const writes: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: false,
        error: {
          code: "internal_error",
          httpStatus: 500,
          message: "Preview is unavailable",
          i18nKey: "preview.unavailable",
        },
      }),
      write: async (_type: string, payload: unknown) => {
        writes.push(payload);
        return { isSuccess: true, data: {} };
      },
    });
    renderForm(dispatcher);

    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview-error"));
    expect(screen.getByTestId("action-form-preview-error").textContent).toContain(
      "Preview is unavailable",
    );

    fireEvent.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(writes).toEqual([{ status: "blocked" }]));
  });

  test("a file fact lists the stored file with name and download link", async () => {
    const attachmentId = "11111111-2222-4333-8444-555555555555";
    clearFileMetaCache();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (!String(input).startsWith("/api/files/meta?ids=")) {
        return new Response("not found", { status: 404 });
      }
      const files = [
        { id: attachmentId, fileName: "Mahnung.pdf", mimeType: "application/pdf", size: 1 },
      ];
      return new Response(JSON.stringify({ files }), { status: 200 });
    }) as unknown as typeof fetch;
    try {
      const dispatcher = createMockDispatcher({
        query: async () => ({
          isSuccess: true,
          data: { attachment: attachmentId, missing: null },
        }),
      });
      renderForm(dispatcher, {
        ...form,
        preview: {
          query: "tasks:query:set-status-preview",
          fields: ["status"],
          facts: [
            { field: "attachment", label: "Attachment", type: "file" },
            { field: "missing", label: "Other", type: "file" },
          ],
        },
      });

      typeInto("status", "blocked");
      await screen.findByText("Mahnung.pdf");
      expect(
        screen
          .getByTestId(`action-form-preview-fact-0-files-${attachmentId}-download`)
          .getAttribute("href"),
      ).toBe(`/api/files/${attachmentId}`);
      expect(screen.queryByTestId("action-form-preview-fact-1")).toBeNull();
    } finally {
      globalThis.fetch = realFetch;
      clearFileMetaCache();
    }
  });
});

function previewWith(extra: Partial<NonNullable<ActionFormScreenDefinition["preview"]>>) {
  return {
    ...form,
    preview: {
      query: "tasks:query:set-status-preview",
      fields: ["status"],
      facts: [{ field: "count", label: "Affected tasks", type: "number" as const }],
      ...extra,
    },
  };
}

function answering(data: Record<string, unknown>): Dispatcher {
  return createMockDispatcher({ query: async () => ({ isSuccess: true, data }) });
}

describe("actionForm preview display, placement and result-driven texts", () => {
  restoreViewportWidthAfterEach();

  test("display list keeps a fact over 40 characters a name/value row and renders the list without a table", async () => {
    const longValue = "api.lexoffice.io:443 is the only target this app reaches afterwards";
    renderForm(
      answering({
        count: 2,
        note: longValue,
        tasks: [
          { title: "Offers", after: "Active" },
          { title: "Time tracking", after: "Locked" },
        ],
      }),
      previewWith({
        display: "list",
        facts: [
          { field: "count", label: "Affected tasks", type: "number" },
          { field: "note", label: "Note" },
        ],
        list: {
          field: "tasks",
          columns: [
            { field: "title", label: "Task" },
            { field: "after", label: "New status" },
          ],
        },
      }),
    );

    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview"));
    const panel = screen.getByTestId("action-form-preview");
    const names = [...panel.querySelectorAll("dt")].map((dt) => dt.textContent);
    expect(names).toEqual(["Affected tasks", "Note", "Offers", "Time tracking"]);
    const noteValue = [...panel.querySelectorAll("dt")].find((dt) => dt.textContent === "Note");
    expect(noteValue?.nextElementSibling?.textContent).toBe(longValue);
    expect(panel.querySelector("table")).toBeNull();
    expect(panel.textContent).toContain("Time tracking");
    expect(panel.textContent).toContain("Locked");
  });

  test("display list lays label and value out as a two-column grid with left-aligned values", async () => {
    renderForm(
      answering({ tasks: [{ title: "Offers", after: "Active" }] }),
      previewWith({
        display: "list",
        list: {
          field: "tasks",
          columns: [
            { field: "title", label: "Task" },
            { field: "after", label: "New status" },
          ],
        },
      }),
    );

    typeInto("status", "blocked");
    const panel = await waitFor(() => screen.getByTestId("action-form-preview"));
    const list = panel.querySelector("dl");
    expect(list?.getAttribute("data-value-align")).toBe("start");
    expect(list?.className).toContain("grid-cols-[max-content_minmax(0,1fr)]");
    expect(list?.querySelector("dd")?.className).toContain("text-left");
  });

  test("display list translates a name column that holds an i18n key and keeps a literal", async () => {
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[kumikoDefaultTranslations, { en: { "tasks:task:offers": "Quotes" } }]}
      >
        <DispatcherProvider
          dispatcher={answering({
            tasks: [
              { title: "tasks:task:offers", after: "Active" },
              { title: "Time tracking", after: "Locked" },
            ],
          })}
        >
          <NavProvider value={memoryNav}>
            <KumikoScreen
              schema={{
                featureName: "tasks",
                entities: {},
                screens: [
                  {
                    ...form,
                    preview: {
                      query: "tasks:query:set-status-preview",
                      fields: ["status"],
                      display: "list",
                      list: {
                        field: "tasks",
                        columns: [
                          { field: "title", label: "Task" },
                          { field: "after", label: "New status" },
                        ],
                      },
                    },
                  },
                ],
              }}
              qn="tasks:screen:set-status"
            />
          </NavProvider>
        </DispatcherProvider>
      </LocaleProvider>,
    );

    typeInto("status", "blocked");
    const panel = await waitFor(() => screen.getByTestId("action-form-preview"));
    await waitFor(() =>
      expect([...panel.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual([
        "Quotes",
        "Time tracking",
      ]),
    );
  });

  test("placement beforeFields renders the panel before the first field", async () => {
    renderForm(answering({ count: 1 }), previewWith({ placement: "beforeFields" }));

    typeInto("status", "blocked");
    const panel = await waitFor(() => screen.getByTestId("action-form-preview"));
    const firstField = document.querySelector("#kumiko-edit-status") as HTMLElement;
    expect(
      panel.compareDocumentPosition(firstField) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test("titleField beats title", async () => {
    renderForm(
      answering({ count: 1, heading: "What changes for Acme" }),
      previewWith({ title: "Preview", titleField: "heading" }),
    );
    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview"));
    expect(screen.getByTestId("action-form-preview").textContent).toContain(
      "What changes for Acme",
    );
  });

  test("an empty titleField value shows the static title", async () => {
    renderForm(
      answering({ count: 1, heading: "" }),
      previewWith({ title: "Preview", titleField: "heading" }),
    );
    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview"));
    expect(screen.getByTestId("action-form-preview").textContent).toContain("Preview");
  });

  test("assistField shows a sparkles banner after the facts", async () => {
    renderForm(
      answering({ count: 1, hint: { text: "Plan costs 10 EUR more" } }),
      previewWith({ assistField: "hint" }),
    );
    typeInto("status", "blocked");
    const assist = await waitFor(() => screen.getByTestId("action-form-preview-assist"));
    expect(assist.textContent).toContain("Plan costs 10 EUR more");
    expect(assist.querySelector("svg")).not.toBeNull();
    const fact = screen.getByTestId("action-form-preview-fact-0");
    expect(fact.compareDocumentPosition(assist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("without the assistField value no assist banner shows", async () => {
    renderForm(answering({ count: 1 }), previewWith({ assistField: "hint" }));
    typeInto("status", "blocked");
    await waitFor(() => screen.getByTestId("action-form-preview"));
    expect(screen.queryByTestId("action-form-preview-assist")).toBeNull();
  });

  test("submitLabelField sets the button text, the static submitLabel applies while the preview is incomplete", async () => {
    renderForm(answering({ count: 1, buttonLabel: "Change, with cost" }), {
      ...previewWith({ submitLabelField: "buttonLabel" }),
      submitLabel: "Change",
    });
    const submit = screen.getByTestId("render-edit-submit");
    expect(submit.textContent).toContain("Change");
    expect(submit.textContent).not.toContain("with cost");

    typeInto("status", "blocked");
    await waitFor(() =>
      expect(screen.getByTestId("render-edit-submit").textContent).toContain("Change, with cost"),
    );
  });

  test("submitStyleField turns the submit danger once the preview answers it; the static look applies before, and for a missing or unknown value", async () => {
    const variant = () => screen.getByTestId("render-edit-submit").getAttribute("data-variant");
    const { unmount } = renderForm(answering({ count: 1, look: "danger" }), {
      ...previewWith({ submitStyleField: "look" }),
      submitStyle: "primary",
    });
    expect(variant()).not.toBe("destructive");
    typeInto("status", "blocked");
    await waitFor(() => expect(variant()).toBe("destructive"));
    unmount();

    for (const answer of [{ count: 1 }, { count: 1, look: "loud" }]) {
      const view = renderForm(answering(answer), {
        ...previewWith({ submitStyleField: "look" }),
        submitStyle: "primary",
      });
      typeInto("status", "blocked");
      await screen.findByText("1");
      expect(variant()).not.toBe("destructive");
      view.unmount();
    }
  });
});
