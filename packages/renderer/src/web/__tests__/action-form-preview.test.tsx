import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { TranslationsByLocale } from "../../index.ts";
import { clearFileMetaCache } from "../primitives/file-thumbnail.tsx";
import {
  fireEvent,
  type MockDispatcherOptions,
  mountScreen,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  waitFor,
} from "./test-utils.tsx";

type Preview = NonNullable<ActionFormScreenDefinition["preview"]>;

const PREVIEW_QUERY = "tasks:query:set-status-preview";

const taskColumns = [
  { field: "title", label: "Task" },
  { field: "after", label: "New status" },
];
const taskList = { field: "tasks", columns: taskColumns };
const countFact = { field: "count", label: "Affected tasks", type: "number" as const };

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
    query: PREVIEW_QUERY,
    fields: ["status"],
    title: "Preview",
    facts: [{ field: "count", label: "Affected tasks" }],
    list: taskList,
  },
};

const withPreview = (preview: Partial<Preview>): ActionFormScreenDefinition => ({
  ...form,
  preview: { query: PREVIEW_QUERY, fields: ["status"], ...preview },
});

const previewWithCount = (preview: Partial<Preview>) =>
  withPreview({ facts: [countFact], ...preview });

function renderForm(
  server: MockDispatcherOptions,
  definition = form,
  translations?: TranslationsByLocale,
) {
  return mountScreen(definition, {
    server,
    feature: { featureName: "tasks" },
    appFeatures: [],
    nav: { route: { screenId: "set-status" } },
    ...(translations && { translations }),
  });
}

const answering = (data: Record<string, unknown>): MockDispatcherOptions => ({
  query: async () => ({ isSuccess: true, data }),
});

/** Records every preview query and answers it with `data`. */
function recording(data: Record<string, unknown> = { count: 0, tasks: [] }) {
  const queries: { type: string; payload: unknown }[] = [];
  const server: MockDispatcherOptions = {
    query: async (type: string, payload: unknown) => {
      queries.push({ type, payload });
      return { isSuccess: true, data };
    },
  };
  return { server, queries };
}

function typeInto(id: string, value: string): void {
  fireEvent.change(document.querySelector(`#kumiko-edit-${id}`) as HTMLInputElement, {
    target: { value },
  });
}

async function showPreview(): Promise<HTMLElement> {
  typeInto("status", "blocked");
  return waitFor(() => screen.getByTestId("action-form-preview"));
}

const fact = (index: number) => screen.getByTestId(`action-form-preview-fact-${index}`);
const factText = (index: number): string => fact(index).textContent ?? "";
const eur = (amount: number) => ({ amount, currency: "EUR" });

function footerRow(label: string): HTMLTableRowElement {
  const row = screen.getByText(label).closest("tr");
  if (row === null) throw new Error(`expected the ${label} footer row`);
  return row;
}

const cellTexts = (row: HTMLElement) => Array.from(row.children).map((cell) => cell.textContent);

const dtTexts = (panel: HTMLElement) =>
  [...panel.querySelectorAll("dt")].map((dt) => dt.textContent);

describe("actionForm preview", () => {
  restoreViewportWidthAfterEach();

  test("single-line facts sit side by side as KPI tiles in one band", async () => {
    const facts = [
      { field: "principal", label: "Principal", type: "money" as const },
      { field: "total", label: "Total", type: "money" as const, emphasize: true },
    ];
    renderForm(answering({ principal: eur(10000), total: eur(10500) }), withPreview({ facts }));

    await showPreview();

    expect(fact(0).parentElement).toBe(fact(1).parentElement);
    expect(fact(0).querySelector("dd")).toBeNull();
    expect(factText(0)).toBe("Principal€100.00");
    expect(factText(1)).toBe("Total€105.00");
    expect(fact(1).className).toContain("ring-2");
    expect(fact(0).className).not.toContain("ring-2");
  });

  test("a long text fact leaves the name-value list and shows its label above", async () => {
    const note = "Two smoke detectors in the stairwell do not work at all.";
    const facts = [countFact, { field: "note", label: "Note" }];
    renderForm(answering({ count: 2, note }), withPreview({ facts }));

    await showPreview();

    expect(factText(0)).toBe("Affected tasks2");
    expect(fact(1).parentElement).not.toBe(fact(0).parentElement);
    expect(screen.getByTestId("action-form-preview-fact-1-line-0").textContent).toBe(note);
  });

  test("footer rows sit under their column, formatted like the body, no hint banner", async () => {
    const data = {
      rows: [{ month: "2026-01", rent: eur(103000), open: eur(78115) }],
      sumRent: eur(618000),
      sumOpen: eur(593115),
      total: eur(593115),
    };
    const list: NonNullable<Preview["list"]> = {
      field: "rows",
      columns: [
        { field: "month", label: "Month" },
        { field: "rent", label: "Rent", type: "money" as const },
        { field: "open", label: "Open", type: "money" as const },
      ],
      footer: [
        { label: "Sum", cells: { rent: "sumRent", open: "sumOpen" } },
        { label: "Total claim", cells: { open: "total" }, emphasize: true },
      ],
    };
    renderForm(answering(data), withPreview({ title: "Claim", list }));

    const panel = await showPreview();

    expect(panel.querySelector("[data-section-title]")?.textContent).toBe("Claim");
    expect(screen.queryByRole("status")).toBeNull();
    const sum = footerRow("Sum");
    expect(sum.closest("tfoot")).not.toBeNull();
    expect(cellTexts(sum)).toEqual(["Sum", "€6,180.00", "€5,931.15"]);
    const total = footerRow("Total claim");
    expect(cellTexts(total)).toEqual(["Total claim", "", "€5,931.15"]);
    expect(total.hasAttribute("data-emphasize")).toBe(true);
    expect(sum.hasAttribute("data-emphasize")).toBe(false);
  });

  test("a changed form value runs the preview query and renders facts and list", async () => {
    const tasks = [
      { title: "Quarterly VAT filing", after: "blocked" },
      { title: "Prepare audit", after: "blocked" },
    ];
    const { server, queries } = recording({ count: 2, tasks });
    renderForm(server);

    expect(queries).toEqual([]);
    typeInto("note", "ignored: not a preview field");
    await showPreview();

    expect(queries).toEqual([{ type: PREVIEW_QUERY, payload: { status: "blocked" } }]);
    expect(factText(0)).toBe("Affected tasks2");
    screen.getByText("Quarterly VAT filing");
    screen.getByText("Prepare audit");
  });

  test("on a phone each value of a preview card carries its column name", async () => {
    setViewportWidth(500);
    const tasks = [{ title: "Quarterly VAT filing", after: "blocked" }];
    renderForm(answering({ count: 1, tasks }));
    typeInto("status", "blocked");

    await waitFor(() => screen.getByText("Quarterly VAT filing"));
    screen.getByText("New status:", { exact: false });
    expect(screen.queryByText("Task:", { exact: false })).toBeNull();
  });

  test("on a phone the result column of a card stands out, a zero column is left out", async () => {
    setViewportWidth(500);
    const list = {
      field: "months",
      columns: [
        { field: "period", label: "Month" },
        { field: "paid", label: "Paid", type: "money" as const, hideZeroOnCard: true },
        { field: "open", label: "Open", type: "money" as const, emphasize: true },
      ],
    };
    const months = [{ period: "2026-02", paid: eur(0), open: eur(103000) }];
    renderForm(answering({ months }), withPreview({ ...form.preview, list }));
    typeInto("status", "blocked");

    await waitFor(() => screen.getByText("2026-02"));
    expect(screen.queryByText("Paid")).toBeNull();
    expect(screen.getByText("Open").parentElement?.className).toContain("border-t");
  });

  test("an empty list under facts shows no empty state, a list-only preview keeps it", async () => {
    const server = answering({ count: 0, tasks: [] });
    const { unmount } = renderForm(server);
    typeInto("status", "blocked");
    await waitFor(() => fact(0));
    expect(screen.queryByText(/no[- ]entries/i)).toBeNull();
    unmount();

    const { facts: _facts, ...listOnly } = form.preview ?? { query: "" };
    renderForm(server, { ...form, preview: listOnly });
    await showPreview();
    screen.getByText(/no[- ]entries/i);
  });

  test("an emptied optional field is left out of the preview payload", async () => {
    const { server, queries } = recording();
    renderForm(server, withPreview({ fields: ["status", "note"] }));

    typeInto("note", "draft");
    typeInto("note", "");
    typeInto("status", "blocked");

    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries.at(-1)?.payload).toEqual({ status: "blocked" });
  });

  test("an untouched optional money field stays out of the preview payload", async () => {
    const { server, queries } = recording();
    renderForm(server, {
      ...withPreview({ fields: ["status", "fee"] }),
      fields: {
        ...form.fields,
        fee: { type: "money", currency: { kind: "literal", code: "EUR" } },
      },
      layout: { sections: [{ fields: ["status", "note", "fee"] }] },
    });

    typeInto("status", "blocked");

    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries.at(-1)?.payload).toEqual({ status: "blocked" });
  });

  test("typed facts and columns render formatted: money object and date string", async () => {
    const data = {
      total: eur(123450),
      dueOn: "2026-11-30",
      rows: [{ label: "Rate 1", amount: eur(1250) }],
    };
    const facts = [
      { field: "total", label: "Total", type: "money" as const },
      { field: "dueOn", label: "Due", type: "date" as const },
    ];
    const columns = [
      { field: "label", label: "Rate" },
      { field: "amount", label: "Amount", type: "money" as const },
    ];
    renderForm(answering(data), withPreview({ facts, list: { field: "rows", columns } }));

    await showPreview();

    expect(factText(0)).toBe("Total€1,234.50");
    expect(factText(1)).not.toContain("2026-11-30");
    expect(factText(1)).toContain("2026");
    screen.getByText("€12.50");
  });

  test("a failing preview query shows a hint and does not block the submit", async () => {
    const writes: unknown[] = [];
    const server: MockDispatcherOptions = {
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
    };
    renderForm(server);

    typeInto("status", "blocked");
    const error = await waitFor(() => screen.getByTestId("action-form-preview-error"));
    expect(error.textContent).toContain("Preview is unavailable");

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
      const facts = [
        { field: "attachment", label: "Attachment", type: "file" as const },
        { field: "missing", label: "Other", type: "file" as const },
      ];
      const data = { attachment: attachmentId, missing: null };
      renderForm(answering(data), withPreview({ facts }));

      typeInto("status", "blocked");
      await screen.findByText("Mahnung.pdf");
      const download = screen.getByTestId(
        `action-form-preview-fact-0-files-${attachmentId}-download`,
      );
      expect(download.getAttribute("href")).toBe(`/api/files/${attachmentId}`);
      expect(screen.queryByTestId("action-form-preview-fact-1")).toBeNull();
    } finally {
      globalThis.fetch = realFetch;
      clearFileMetaCache();
    }
  });
});

describe("actionForm preview display, placement and result-driven texts", () => {
  restoreViewportWidthAfterEach();

  const listDisplay = previewWithCount({ display: "list", list: taskList });

  test("display list keeps a long fact as name/value row and renders no table", async () => {
    const longValue = "api.lexoffice.io:443 is the only target this app reaches afterwards";
    const tasks = [
      { title: "Offers", after: "Active" },
      { title: "Time tracking", after: "Locked" },
    ];
    const facts = [countFact, { field: "note", label: "Note" }];
    renderForm(
      answering({ count: 2, note: longValue, tasks }),
      previewWithCount({ display: "list", facts, list: taskList }),
    );

    const panel = await showPreview();

    expect(dtTexts(panel)).toEqual(["Affected tasks", "Note", "Offers", "Time tracking"]);
    const noteValue = [...panel.querySelectorAll("dt")].find((dt) => dt.textContent === "Note");
    expect(noteValue?.nextElementSibling?.textContent).toBe(longValue);
    expect(panel.querySelector("table")).toBeNull();
    expect(panel.textContent).toContain("Time tracking");
    expect(panel.textContent).toContain("Locked");
  });

  test("display list is a two-column label/value grid with left-aligned values", async () => {
    renderForm(answering({ tasks: [{ title: "Offers", after: "Active" }] }), listDisplay);

    const list = (await showPreview()).querySelector("dl");

    expect(list?.getAttribute("data-value-align")).toBe("start");
    expect(list?.className).toContain("grid-cols-[max-content_minmax(0,1fr)]");
    expect(list?.querySelector("dd")?.className).toContain("text-left");
  });

  test("display list translates an i18n key in the name column and keeps a literal", async () => {
    const tasks = [
      { title: "tasks:task:offers", after: "Active" },
      { title: "Time tracking", after: "Locked" },
    ];
    renderForm(answering({ tasks }), withPreview({ display: "list", list: taskList }), {
      en: { "tasks:task:offers": "Quotes" },
    });

    const panel = await showPreview();

    await waitFor(() => expect(dtTexts(panel)).toEqual(["Quotes", "Time tracking"]));
  });

  test("placement beforeFields renders the panel before the first field", async () => {
    renderForm(answering({ count: 1 }), previewWithCount({ placement: "beforeFields" }));

    const panel = await showPreview();

    const firstField = document.querySelector("#kumiko-edit-status") as HTMLElement;
    const position = panel.compareDocumentPosition(firstField);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test.each([
    ["titleField beats title", "What changes for Acme", "What changes for Acme"],
    ["an empty titleField value shows the static title", "", "Preview"],
  ])("%s", async (_name, heading, shown) => {
    const preview = previewWithCount({ title: "Preview", titleField: "heading" });
    renderForm(answering({ count: 1, heading }), preview);

    expect((await showPreview()).textContent).toContain(shown);
  });

  test("assistField shows a sparkles banner after the facts", async () => {
    const data = { count: 1, hint: { text: "Plan costs 10 EUR more" } };
    renderForm(answering(data), previewWithCount({ assistField: "hint" }));

    typeInto("status", "blocked");
    const assist = await waitFor(() => screen.getByTestId("action-form-preview-assist"));

    expect(assist.textContent).toContain("Plan costs 10 EUR more");
    expect(assist.querySelector("svg")).not.toBeNull();
    const position = fact(0).compareDocumentPosition(assist);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("without the assistField value no assist banner shows", async () => {
    renderForm(answering({ count: 1 }), previewWithCount({ assistField: "hint" }));

    await showPreview();

    expect(screen.queryByTestId("action-form-preview-assist")).toBeNull();
  });

  test("submitLabelField sets the button text, submitLabel applies before it", async () => {
    renderForm(answering({ count: 1, buttonLabel: "Change, with cost" }), {
      ...previewWithCount({ submitLabelField: "buttonLabel" }),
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

  // The static look applies before the preview answers and for a missing or unknown value.
  test("submitStyleField turns the submit danger once the preview answers it", async () => {
    const styled: ActionFormScreenDefinition = {
      ...previewWithCount({ submitStyleField: "look" }),
      submitStyle: "primary",
    };
    const variant = () => screen.getByTestId("render-edit-submit").getAttribute("data-variant");
    const { unmount } = renderForm(answering({ count: 1, look: "danger" }), styled);
    expect(variant()).not.toBe("destructive");
    typeInto("status", "blocked");
    await waitFor(() => expect(variant()).toBe("destructive"));
    unmount();

    for (const answer of [{ count: 1 }, { count: 1, look: "loud" }]) {
      const view = renderForm(answering(answer), styled);
      typeInto("status", "blocked");
      await screen.findByText("1");
      expect(variant()).not.toBe("destructive");
      view.unmount();
    }
  });
});
