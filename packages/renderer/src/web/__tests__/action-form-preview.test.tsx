// The preview of an actionForm: when it asks, what it shows, how it steers the submit button.
import { describe, expect, test } from "bun:test";
import { clearFileMetaCache } from "../primitives/file-thumbnail.tsx";
import {
  type FormSetup,
  type FormSpec,
  failure,
  showForm,
  submit,
  submitButton,
} from "./_action-form-stage.tsx";
import {
  fireEvent,
  inputOf,
  precedes,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

type Preview = NonNullable<FormSpec["preview"]>;
type Row = Readonly<Record<string, unknown>>;

const query = "demo:query:preview";
const countFact = { field: "count", label: "Affected", type: "number" } as const;
const noteFact = { field: "note", label: "Note" };
const [title, after] = [
  { field: "title", label: "Task" },
  { field: "after", label: "New status" },
];
const list = { field: "tasks", columns: [title, after] };
const tasks = [
  { title: "Offers", after: "Active" },
  { title: "Time tracking", after: "Locked" },
];
const eur = (amount: number) => ({ amount, currency: "EUR" });

type Setup = FormSetup & { readonly form?: Partial<FormSpec> };

/** The form with required `status` and `note`; the preview answers with `data`. */
function showIdle(
  preview: Partial<Preview>,
  data: Row | ReturnType<typeof failure>,
  { form, ...setup }: Setup = {},
) {
  return showForm(
    {
      fields: { status: { type: "text", required: true }, note: { type: "text" } },
      preview: { query, fields: ["status"], ...preview },
      ...form,
    },
    { answers: { [query]: () => data }, ...setup },
  );
}
/** Fills `status`, on which the preview depends, and waits for the panel. */
async function showPreview(...args: Parameters<typeof showIdle>) {
  const view = showIdle(...args);
  typeInto("status", "blocked");
  return { ...view, panel: await screen.findByTestId("action-form-preview") };
}
const byId = (part: string) => screen.queryByTestId(`action-form-preview-${part}`);
const factText = (index: number) => byId(`fact-${index}`)?.textContent;
const names = (panel: HTMLElement) =>
  [...panel.querySelectorAll("dt")].map((name) => name.textContent);

describe("the preview query", () => {
  test("runs once a named field changes and fills title, facts and list", async () => {
    const { queries } = showIdle(
      { title: "Preview", facts: [countFact], list },
      { count: 2, tasks },
    );
    typeInto("note", "not a preview field");
    expect(queries).toEqual([]);
    typeInto("status", "blocked");
    const panel = await screen.findByTestId("action-form-preview");
    expect(queries).toEqual([{ type: query, payload: { status: "blocked" } }]);
    expect(panel.querySelector("[data-section-title]")?.textContent).toBe("Preview");
    expect(factText(0)).toBe("Affected2");
    screen.getByText("Offers");
    screen.getByText("Time tracking");
  });

  const fee = { type: "money", currency: { kind: "literal", code: "EUR" } } as const;
  test.each<[string, string, FormSpec["fields"][string], () => void]>([
    ["emptied text", "note", { type: "text" }, () => ["draft", ""].map((v) => typeInto("note", v))],
    ["untouched money", "fee", fee, () => {}],
  ])("leaves out an optional field: %s", async (_name, field, definition, fill) => {
    const status = { type: "text", required: true } as const;
    const form = { fields: { status, [field]: definition } };
    const { queries } = showIdle({ fields: ["status", field] }, {}, { form });
    fill();
    typeInto("status", "blocked");
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries.at(-1)?.payload).toEqual({ status: "blocked" });
  });

  test("a failure shows a hint and does not block the submit", async () => {
    const { sent } = showIdle(
      { facts: [countFact] },
      failure("Preview is unavailable", "preview.down"),
    );
    typeInto("status", "blocked");
    const error = await screen.findByTestId("action-form-preview-error");
    expect(error.textContent).toContain("Preview is unavailable");
    await submit();
    await waitFor(() => expect(sent()).toEqual([{ status: "blocked" }]));
  });
});

describe("facts", () => {
  test("typed single-line facts are formatted tiles in one band, one can be emphasized", async () => {
    const facts = [
      { field: "principal", label: "Principal", type: "money" },
      { field: "total", label: "Total", type: "money", emphasize: true },
      { field: "dueOn", label: "Due", type: "date" },
    ] as const;
    const data = { principal: eur(10000), total: eur(123450), dueOn: "2026-11-30" };
    const { panel } = await showPreview({ facts }, data);
    expect(byId("fact-0")?.parentElement).toBe(byId("fact-1")?.parentElement ?? null);
    expect(panel.querySelector("dd")).toBeNull();
    expect(factText(0)).toBe("Principal€100.00");
    expect(factText(1)).toBe("Total€1,234.50");
    expect(byId("fact-1")?.className).toContain("ring-2");
    expect(byId("fact-0")?.className).not.toContain("ring-2");
    expect(factText(2)).toContain("2026");
    expect(factText(2)).not.toContain("2026-11-30");
    // This preview has no title, so no title row either.
    expect(panel.querySelector("h1, h2, h3, h4, [data-banner-title]")).toBeNull();
  });

  test("a long text leaves the band and shows its label above", async () => {
    const note = "Two smoke detectors in the stairwell do not work at all.";
    await showPreview({ facts: [countFact, noteFact] }, { count: 2, note });
    expect(factText(0)).toBe("Affected2");
    expect(byId("fact-1")?.parentElement).not.toBe(byId("fact-0")?.parentElement ?? null);
    expect(byId("fact-1-line-0")?.textContent).toBe(note);
  });

  test("a file fact lists the stored file with name and download link", async () => {
    const fileId = "11111111-2222-4333-8444-555555555555";
    clearFileMetaCache();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (!String(input).startsWith("/api/files/meta?ids=")) {
        return new Response("not found", { status: 404 });
      }
      const file = { id: fileId, fileName: "Letter.pdf", mimeType: "application/pdf", size: 1 };
      return Response.json({ files: [file] });
    }) as unknown as typeof fetch;
    try {
      const facts = [
        { field: "attachment", label: "Attachment", type: "file" },
        { field: "missing", label: "Other", type: "file" },
      ] as const;
      await showPreview({ facts }, { attachment: fileId, missing: null });
      await screen.findByText("Letter.pdf");
      const download = byId(`fact-0-files-${fileId}-download`);
      expect(download?.getAttribute("href")).toBe(`/api/files/${fileId}`);
      expect(byId("fact-1")).toBeNull();
    } finally {
      globalThis.fetch = realFetch;
      clearFileMetaCache();
    }
  });
});

describe("list as a table", () => {
  test("footer rows sit under their column, formatted like the body, no hint banner", async () => {
    const claims: Preview["list"] = {
      field: "rows",
      columns: [
        { field: "month", label: "Month" },
        { field: "rent", label: "Rent", type: "money" },
        { field: "open", label: "Open", type: "money" },
      ],
      footer: [
        { label: "Sum", cells: { rent: "sumRent", open: "sumOpen" } },
        { label: "Total claim", cells: { open: "sumOpen" }, emphasize: true },
      ],
    };
    const { panel } = await showPreview(
      { list: claims },
      {
        rows: [{ month: "2026-01", rent: eur(103000), open: eur(1250) }],
        sumRent: eur(618000),
        sumOpen: eur(593115),
      },
    );
    screen.getByText("€12.50");
    const footer = [...panel.querySelectorAll("tfoot tr")];
    expect(footer.map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ["Sum", "€6,180.00", "€5,931.15"],
      ["Total claim", "", "€5,931.15"],
    ]);
    expect(footer.map((row) => row.hasAttribute("data-emphasize"))).toEqual([false, true]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  const texts = { emptyText: "Nothing changes" };
  test.each<[string, Partial<Preview>, string[]]>([
    ["alone shows the default text", { list }, ["No entries."]],
    ["alone shows its own emptyText", { list: { ...list, ...texts } }, ["Nothing changes"]],
    ["alone is gone with emptyText false", { list: { ...list, emptyText: false } }, []],
    ["under facts is gone", { facts: [countFact], list }, []],
    [
      "under facts shows its own emptyText",
      { facts: [countFact], list: { ...list, ...texts } },
      ["Nothing changes"],
    ],
  ])("an empty list %s", async (_name, preview, shown) => {
    const { panel } = await showPreview(preview, { count: 0, tasks: [] });
    const messages = screen.queryAllByText(/no[- ]entries|nothing changes/i);
    expect(messages.map((message) => message.textContent)).toEqual(shown);
    if (shown.length === 0) expect(panel.querySelector("table")).toBeNull();
  });

  test.each<[string, Partial<NonNullable<Preview["list"]>>, number]>([
    ["has a header row", {}, 1],
    ["showHeader false draws none", { showHeader: false }, 0],
  ])("%s", async (_name, options, headers) => {
    const { panel } = await showPreview({ list: { ...list, ...options } }, { tasks });
    screen.getByText("Offers");
    expect(panel.querySelectorAll("thead")).toHaveLength(headers);
  });

  describe("on a phone", () => {
    restoreViewportWidthAfterEach();

    test("each value of a card carries its column name, the first is the heading", async () => {
      setViewportWidth(500);
      await showPreview({ list }, { tasks: [tasks[0]] });
      screen.getByText("Offers");
      screen.getByText("New status:", { exact: false });
      expect(screen.queryByText("Task:", { exact: false })).toBeNull();
    });

    test("the result column stands out, a zero column is left out", async () => {
      setViewportWidth(500);
      const columns = [
        title,
        { field: "paid", label: "Paid", type: "money", hideZeroOnCard: true },
        { field: "open", label: "Open", type: "money", emphasize: true },
      ] as const;
      const rows = [{ title: "February", paid: eur(0), open: eur(103000) }];
      await showPreview({ list: { field: "tasks", columns } }, { tasks: rows });
      screen.getByText("February");
      expect(screen.queryByText("Paid")).toBeNull();
      expect(screen.getByText("Open").parentElement?.className).toContain("border-t");
    });
  });
});

describe("display list", () => {
  test("facts and rows are left-aligned name/value pairs, a long fact too, no table", async () => {
    const note = "api.lexoffice.io:443 is the only target this app reaches afterwards";
    const preview = { display: "list", facts: [countFact, noteFact], list } as const;
    const { panel } = await showPreview(preview, { count: 2, note, tasks });
    expect(names(panel)).toEqual(["Affected", "Note", "Offers", "Time tracking"]);
    const values = [...panel.querySelectorAll("dd")];
    expect(values.map((value) => value.textContent)).toEqual(["2", note, "Active", "Locked"]);
    expect(panel.querySelector("table")).toBeNull();
    const grid = panel.querySelector("dl");
    expect(grid?.getAttribute("data-value-align")).toBe("start");
    expect(grid?.className).toContain("grid-cols-[max-content_minmax(0,1fr)]");
    expect(values[0]?.className).toContain("text-left");
  });

  const kind = { field: "kind", label: "Type" };
  test.each([
    ["translates a name that is an i18n key", [title, after], "Quotes"],
    ["with three columns puts the type before the name", [kind, title, after], "Plan · Quotes"],
  ])("%s", async (_name, columns, name) => {
    const rows = [{ kind: "Plan", title: "demo:offers", after: "2 GB" }, tasks[1]];
    const { panel } = await showPreview(
      { display: "list", list: { field: "tasks", columns } },
      { tasks: rows },
      { translations: { en: { "demo:offers": "Quotes" } } },
    );
    await waitFor(() => expect(names(panel)[0]).toBe(name));
    expect(names(panel)[1]).toContain("Time tracking");
    expect(panel.textContent).toContain("2 GB");
  });
});

describe("placement and heading", () => {
  test("beforeFields puts the panel before the first field", async () => {
    const { panel } = await showPreview(
      { facts: [countFact], placement: "beforeFields" },
      { count: 1 },
    );
    expect(precedes(panel, inputOf("status"))).toBe(true);
  });

  test("a named section holds the panel at its end, not below the form", async () => {
    const sections = [
      { id: "first", title: "First", fields: ["status"] },
      { id: "second", title: "Second", fields: ["note"] },
    ];
    const preview = { facts: [countFact], section: "first" };
    const { panel } = await showPreview(preview, { count: 1 }, { form: { layout: { sections } } });
    expect(precedes(inputOf("status"), panel)).toBe(true);
    expect(precedes(panel, screen.getByText("Second"))).toBe(true);
  });

  test.each([
    ["titleField beats title", "What changes for Acme", "What changes for Acme"],
    ["an empty titleField value shows the static title", "", "Preview"],
  ])("%s", async (_name, heading, shown) => {
    const preview = { facts: [countFact], title: "Preview", titleField: "heading" };
    const { panel } = await showPreview(preview, { count: 1, heading });
    expect(panel.querySelector("[data-section-title]")?.textContent).toBe(shown);
  });
});

describe("banner", () => {
  const banner = {
    bannerField: "banner",
    bannerAction: { screen: "form", label: "Open it" },
  };

  test("shows title and text, its link opens the screen in a new tab and keeps the form", async () => {
    const answer = {
      tone: "warn",
      text: "Check the contract",
      title: "Heads up",
      showAction: true,
    };
    const { opened } = await showPreview(banner, { banner: answer });
    expect(byId("banner-title")?.textContent).toBe("Heads up");
    expect(byId("banner")?.textContent).toContain("Check the contract");
    const action = screen.getByTestId("action-form-preview-banner-action");
    expect(action.textContent).toBe("Open it");
    expect(action.getAttribute("target")).toBe("_blank");
    expect(action.getAttribute("href")).toBe(JSON.stringify({ screenId: "form" }));
    // Without this happy-dom really requests the new tab's address.
    window.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(action);
    expect(opened).toEqual([]);
  });

  test("without title and showAction it has neither title nor link", async () => {
    await showPreview(banner, { banner: { tone: "warn", text: "Check the contract" } });
    expect(byId("banner")).not.toBeNull();
    expect(byId("banner-title")).toBeNull();
    expect(byId("banner-action")).toBeNull();
  });

  test("its title is translated with the banner params", async () => {
    const answer = { text: "Full", titleI18nKey: "demo:full", params: { total: 5 } };
    await showPreview(
      banner,
      { banner: answer },
      {
        translate: (key, params) => (key === "demo:full" ? `All ${params?.["total"]} in use` : key),
      },
    );
    expect(byId("banner-title")?.textContent).toBe("All 5 in use");
  });
});

describe("assist banner", () => {
  const preview = { facts: [countFact], assistField: "hint" };

  test.each([
    ["has the assist look", {}, "assist"],
    ["takes the look of its tone", { tone: "warn" }, "warning"],
  ])("follows the facts and %s", async (_name, tone, variant) => {
    await showPreview(preview, { count: 1, hint: { text: "Costs 10 EUR more", ...tone } });
    const assist = screen.getByTestId("action-form-preview-assist");
    expect(assist.textContent).toContain("Costs 10 EUR more");
    expect(assist.querySelector("svg")).not.toBeNull();
    expect(assist.getAttribute("data-variant")).toBe(variant);
    expect(precedes(screen.getByTestId("action-form-preview-fact-0"), assist)).toBe(true);
  });

  test("is absent without a value", async () => {
    await showPreview(preview, { count: 1 });
    expect(byId("assist")).toBeNull();
  });
});

describe("the submit button", () => {
  test("submitLabelField replaces the static submitLabel once answered", async () => {
    showIdle(
      { facts: [countFact], submitLabelField: "label" },
      { count: 1, label: "Change, with cost" },
      { form: { submitLabel: "Change" } },
    );
    expect(submitButton().textContent).toBe("Change");
    typeInto("status", "blocked");
    await waitFor(() => expect(submitButton().textContent).toBe("Change, with cost"));
  });

  test.each([
    ["turns it danger", { look: "danger" }, "destructive"],
    ["without a value keeps the static look", {}, "default"],
    ["with an unknown value keeps the static look", { look: "loud" }, "default"],
  ])("submitStyleField %s once answered", async (_name, look, variant) => {
    showIdle(
      { facts: [countFact], submitStyleField: "look" },
      { count: 1, ...look },
      { form: { submitStyle: "primary" } },
    );
    expect(submitButton().getAttribute("data-variant")).toBe("default");
    typeInto("status", "blocked");
    await screen.findByText("1");
    await waitFor(() => expect(submitButton().getAttribute("data-variant")).toBe(variant));
  });
});

describe("lockedWhileIncomplete", () => {
  test.each<[string, Preview["lockedWhileIncomplete"], string | undefined]>([
    ["with a reason shows it", { reasonI18nKey: "Pick a status" }, "Pick a status"],
    ["true shows no reason", true, undefined],
  ])("%s and locks the submit until every required field is filled", async (_n, locked, reason) => {
    showIdle({ facts: [countFact], lockedWhileIncomplete: locked }, { count: 1 });
    typeInto("note", "something");
    await waitFor(() => expect(submitButton().disabled).toBe(true));
    expect(byId("locked")?.textContent).toBe(reason);
    typeInto("status", "blocked");
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    expect(byId("locked")).toBeNull();
  });

  test("without it an incomplete form leaves the submit alone", () => {
    showIdle({ facts: [countFact] }, { count: 1 });
    typeInto("note", "something");
    expect(byId("locked")).toBeNull();
    expect(submitButton().disabled).toBe(false);
  });

  const whenShown = { field: "status", visible: { field: "note", eq: "show" } };
  const readOnly = { field: "status", readOnly: true };
  test.each<[string, Partial<FormSpec>]>([
    ["hidden by a layout condition", { layout: { sections: [{ fields: [whenShown, "note"] }] } }],
    ["read-only in the layout", { layout: { sections: [{ fields: [readOnly, "note"] }] } }],
    ["excluded from the write", { writeExcludedFields: ["status"] }],
  ])("a required field %s does not hold the preview back", async (_name, form) => {
    showIdle({ facts: [countFact], lockedWhileIncomplete: true }, { count: 1 }, { form });
    typeInto("note", "hide");
    await screen.findByTestId("action-form-preview");
    expect(submitButton().disabled).toBe(false);
  });
});
