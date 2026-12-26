// How sections present their content: cards and half-width pairs, titles, fact grids, charts,
// photos, text values, copy buttons and phone-only variants.

import { afterEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { ExtensionSectionProps } from "../../index.ts";
import { day1, dayPoints, windowEndMs } from "./_dashboard-stage.tsx";
import {
  type DetailOverrides,
  type DetailSetup,
  mountDetail,
  order,
  PAYMENTS_QUERY,
  paymentRows,
  paymentsList,
  type Sections,
} from "./_projection-detail-stage.tsx";
import {
  cardOf,
  click,
  fireEvent,
  isHiddenOnPhone,
  mountScreen,
  precedes,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

type Section = Sections[number];

const record = {
  ...order,
  note: "Hello,\n\nfirst paragraph.\nsecond line.",
  steps: [{ title: "Add records" }],
  load: { windowStartMs: day1, windowEndMs, points: dayPoints([10, 40, 70]) },
};
const steps = { id: "setup", kind: "stepList", title: "Setup", field: "steps" } as const;
const payments = { id: "payments", ...paymentsList, readOnly: true, description: "All of them." };
const facts = { id: "facts", title: "Facts", fields: ["name", "customer"] };
const chart = {
  id: "load",
  kind: "chart",
  title: "Load",
  subtitle: "Last days",
  field: "load",
  chart: { chart: "timeseries", thresholds: [{ value: 90, label: "Limit", tone: "bad" }] },
} as const;
const reply = {
  id: "reply",
  kind: "writeForm",
  title: "Reply",
  description: "Answer the customer.",
  handler: "shop:write:reply",
  fieldDefs: { message: { type: "text", maxLength: 100, required: false } },
  fields: ["message"],
} as const;
const approve = {
  kind: "writeHandler",
  id: "approve",
  label: "Approve",
  handler: "shop:write:approve",
} as const;

function SignatureExtension({ reloadHost }: ExtensionSectionProps): ReactNode {
  return (
    <button type="button" data-testid="reload-host" onClick={() => reloadHost?.()}>
      Reload host
    </button>
  );
}
const signature = {
  kind: "extension",
  title: "Signature",
  component: { react: { __component: "SignatureExtension" } },
  entityName: "order",
} as const;

const mountSections = (sections: Sections, rest: DetailOverrides = {}, setup?: DetailSetup) =>
  mountDetail(
    { sections, ...rest },
    {
      record,
      answers: { [PAYMENTS_QUERY]: paymentRows },
      extensions: { SignatureExtension },
      ...setup,
    },
  );
const mountCards = (sections: Sections, setup?: DetailSetup) =>
  mountSections(sections, { layout: { sectionStyle: "cards", sections } }, setup);
const heading = (name: string) => screen.getByRole("heading", { name });
const phoneOnly = (element: Element) => element.closest(".sm\\:hidden");
const factGrid = () => document.querySelector("[data-facts]");

describe("sectionStyle cards", () => {
  test("every section kind is a card with its title in the card header", async () => {
    await mountCards([steps, payments, facts, reply, chart]);
    for (const title of ["Setup", "Payments", "Facts", "Reply", "Load"]) {
      expect(cardOf(heading(title))).not.toBeNull();
      expect(heading(title).className).not.toContain("uppercase");
    }
  });

  test("without sectionStyle sections keep the uppercase label and no card", async () => {
    await mountSections([facts, steps, reply]);
    expect(screen.getByText("Facts").className).toContain("uppercase");
    expect(cardOf(screen.getByText("Facts"))).toBeNull();
    expect(screen.queryByTestId("section-grid")).toBeNull();
    expect(screen.getByTestId("write-form-Reply-title").className).toContain("uppercase");
  });

  test("a singleton page shows no record, so its sections keep page headings", async () => {
    await mountSections([facts], { singleton: true });
    expect(screen.getByText("Facts").className).not.toContain("uppercase");
  });

  test("two half sections share one two-column row, a following section stays full width", async () => {
    await mountCards([{ ...steps, width: "half" }, { ...payments, width: "half" }, facts]);
    const grid = screen.getByTestId("section-grid");
    expect(grid.className).toContain("lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]");
    const halves = within(grid).getAllByTestId("section-half-cell");
    expect(halves.map((cell) => within(cell).getByRole("heading").textContent)).toEqual([
      "Setup",
      "Payments",
    ]);
    expect(heading("Facts").closest(".col-span-full")).not.toBeNull();
  });

  test("a lone half section keeps its half cell", async () => {
    await mountCards([{ ...steps, width: "half" }, facts]);
    expect(screen.getByTestId("section-half-cell").className).not.toContain("col-span-full");
  });

  test("a phone-only section sits in a cell that hides, the half pair around it stays whole", async () => {
    await mountCards([
      { ...steps, width: "half" },
      { ...facts, showOnNarrowOnly: true },
      { ...payments, width: "half" },
    ]);
    expect(phoneOnly(heading("Facts"))?.className).toContain("col-span-full");
    expect(screen.getAllByTestId("section-half-cell")).toHaveLength(2);
  });

  test("a stacked section does not inherit the narrow class of its lead", async () => {
    await mountCards([
      { ...steps, width: "half", showOnNarrowOnly: true },
      { ...facts, stackWithPrevious: true },
    ]);
    expect(phoneOnly(heading("Setup"))).not.toBeNull();
    expect(phoneOnly(heading("Facts"))).toBeNull();
    expect(phoneOnly(screen.getByTestId("section-stack"))).toBeNull();
  });

  test("the card header keeps the section icon and drops the title on phones when asked", async () => {
    await mountCards([{ ...facts, icon: "check-circle", titleOnNarrow: false }]);
    expect(heading("Facts").querySelector("svg")).not.toBeNull();
    expect(heading("Facts").className).toContain("max-sm:hidden");
  });

  test.each<[string, Section, string]>([
    ["relatedList", payments, "All of them."],
    ["fields", facts, "Loft 4B"],
  ])(
    "a %s section alone in its tab leaves its title to the tab",
    async (_name, section, content) => {
      const sections = [section, { id: "other", title: "Other", fields: ["address"] }];
      await mountSections(sections, { layout: { mode: "tabs", sectionStyle: "cards", sections } });
      await screen.findByText(content);
      const title = String(section.title);
      expect(screen.getAllByRole("tab")[0]?.textContent).toBe(title);
      expect(screen.getAllByText(title)).toHaveLength(1);
    },
  );

  test("a relatedList card has its description in the header and scrolls sideways", async () => {
    await mountCards([payments]);
    const title = heading("Payments");
    expect(title.parentElement?.contains(screen.getByText("All of them."))).toBe(true);
    await waitFor(() =>
      expect(cardOf(title)?.querySelector("[data-slot=table-container]")?.className).toContain(
        "overflow-x-auto",
      ),
    );
  });

  test("an extension section shows its title and its action once, in one card", async () => {
    await mountCards([{ ...signature, actions: [approve] }]);
    const card = cardOf(heading("Signature"));
    expect(card).not.toBeNull();
    expect(cardOf(screen.getByRole("button", { name: "Approve" }))).toBe(card);
    expect(cardOf(screen.getByTestId("reload-host"))).toBe(card);
  });

  test("a fields section with groups keeps one card, its action and each group title once", async () => {
    const groups = [{ title: "Primary", fields: ["name"] }];
    await mountCards([{ id: "contact", title: "Contact", groups, actions: [approve] }]);
    screen.getByRole("button", { name: "Approve" });
    expect(cardOf(heading("Contact"))).not.toBeNull();
    expect(cardOf(heading("Primary"))).toBe(cardOf(heading("Contact")));
  });

  test("text in a half-width writeForm survives a reload that drops an earlier section", async () => {
    const stepsPerFetch = [record.steps, []];
    await mountCards([steps, signature, { ...reply, width: "half" }], {
      record: () => ({ ...record, steps: stepsPerFetch.shift() }),
    });
    screen.getByTestId("step-list-section");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "unsent reply" } });
    screen.getByDisplayValue("unsent reply");
    await click(screen.getByTestId("reload-host"));
    await waitFor(() => expect(screen.queryByTestId("step-list-section")).toBeNull());
    screen.getByDisplayValue("unsent reply");
  });
});

describe("fact grid and groups", () => {
  const fields = facts.fields;

  test.each<[string, boolean, Section, boolean]>([
    ["a section with declared columns", false, { ...facts, columns: 2 }, true],
    [
      "groups in tabs without declared columns",
      true,
      { id: "a", title: "Data", groups: [{ title: "Group", fields }] },
      false,
    ],
    [
      "a group in tabs with declared columns",
      true,
      { id: "a", title: "Data", groups: [{ title: "Group", columns: 2, fields }] },
      true,
    ],
  ])("%s", async (_name, tabs, section, expected) => {
    await mountSections([section], { tabs });
    screen.getByText("Loft 4B");
    expect(factGrid() !== null).toBe(expected);
  });

  test("groups of a stacked page render as labelled facts grids", async () => {
    await mountSections([{ title: "Data", groups: [{ title: "Tenant", columns: 2, fields }] }]);
    screen.getByTestId("section-Data-group-0");
    screen.getByText("Tenant");
    expect(factGrid()).not.toBeNull();
  });

  test("the description follows the data, first sentence bold, but leads it on the phone", async () => {
    await mountSections([{ ...facts, description: "Photos checked. Nothing to do here." }]);
    const hint = screen.getByTestId("section-Facts-hint");
    expect(hint.querySelector("strong")?.textContent).toBe("Photos checked.");
    expect(hint.textContent).toBe("Photos checked. Nothing to do here.");
    expect(precedes(screen.getByText("Jamie Rivera"), hint)).toBe(true);
    expect(hint.className).toContain("max-sm:order-first");
    expect(hint.parentElement?.className).toContain("flex-col");
  });
});

describe("page navigation", () => {
  const stacked: Sections = [
    { title: "Alpha", fields: ["name"] },
    { title: "Beta", fields: ["customer"] },
    { title: "Gamma", fields: ["address"] },
  ];

  test.each<[string, false | undefined, boolean]>([
    ["lists the sections by default", undefined, true],
    ["is left out with pageNavigation false", false, false],
  ])("%s", async (_name, pageNavigation, shown) => {
    await mountSections(stacked, { pageNavigation });
    expect(screen.queryByTestId("form-section-nav") !== null).toBe(shown);
  });

  test("a section hidden by visibleWhen is missing in the body and in the navigation", async () => {
    const hidden = { title: "Hidden", fields: ["total"] };
    await mountSections([...stacked, { ...hidden, visibleWhen: { field: "state", eq: "done" } }]);
    screen.getByTestId("form-section-nav");
    expect(screen.queryByTestId("field-total")).toBeNull();
    expect(screen.queryByText("Hidden")).toBeNull();
  });
});

describe("phone variants of sections and fields", () => {
  test("carry the responsive classes", async () => {
    await mountSections([
      { title: "Wide only", hideOnNarrow: true, fields: ["name"] },
      { title: "Phone only", showOnNarrowOnly: true, fields: ["name"] },
      {
        title: "Untitled on phone",
        titleOnNarrow: false,
        description: "Long text",
        descriptionNarrow: "Short text",
        fields: [{ field: "name", hideOnNarrow: true }, "address"],
      },
    ]);
    const inSection = (text: string) =>
      screen.getByText(text, { selector: "section *", ignore: "nav *" });
    expect(isHiddenOnPhone(inSection("Wide only"))).toBe(true);
    expect(phoneOnly(inSection("Phone only"))).not.toBeNull();
    expect(inSection("Untitled on phone").closest("[data-section-title]")?.className).toContain(
      "max-sm:hidden",
    );
    expect(screen.getByText("Long text").className).toContain("max-sm:hidden");
    expect(screen.getByText("Short text").classList.contains("sm:hidden")).toBe(true);
    expect(isHiddenOnPhone(screen.getByText("12 Canal St"))).toBe(false);
  });
});

describe("photos", () => {
  const photos = {
    id: "facts",
    kind: "relatedList",
    title: "Photos",
    query: "shop:query:order:photos",
    parentParam: "orderId",
    columns: [{ field: "label", label: "Label" }],
  } as const;
  const rows = [
    { id: "p1", file: "f1", label: "Plain one", flag: "" },
    { id: "p2", file: "f2", label: "Flagged", flag: "Blurry" },
    { id: "p3", file: "f3", label: "Plain two", flag: "" },
  ];
  const answers = { [photos.query]: rows };

  test("photosBeside puts a tab's fields and its photo grid in two columns", async () => {
    const photoGrid = { imageField: "file" };
    await mountSections([facts, { ...photos, photoGrid }], { photosBeside: true, tabs: true });
    screen.getByTestId("record-photos-beside");
  });

  test.each<[string, true | undefined, readonly boolean[]]>([
    ["badgeFirst moves badged tiles to the front on a phone only", true, [false, true, false]],
    ["without badgeFirst no tile moves", undefined, [false, false, false]],
  ])("%s, the DOM order stays", async (_name, badgeFirst, movedOnPhone) => {
    const photoGrid = { imageField: "file", captionField: "label", badgeField: "flag", badgeFirst };
    await mountSections([{ ...photos, photoGrid }], {}, { answers });
    const captions = await screen.findAllByText(/^(Plain one|Flagged|Plain two)$/);
    expect(captions.map((caption) => caption.textContent)).toEqual(rows.map((row) => row.label));
    const tiles = captions.map((caption) => String(caption.closest("li")?.className));
    expect(tiles.map((tile) => tile.includes("max-sm:-order-1"))).toEqual([...movedOnPhone]);
    expect(tiles.map((tile) => tile.includes("-order-"))).toEqual([...movedOnPhone]);
  });
});

describe("text values", () => {
  test("a text value keeps its line breaks, as the mail shows them", async () => {
    await mountSections([{ title: "Data", fields: ["note"] }]);
    const value = screen.getByTestId("field-value-note");
    expect(value.className).toContain("whitespace-pre-line");
    expect(value.textContent).toBe(record.note);
  });

  test("a concealed field shows its value muted with a lock", async () => {
    await mountSections([{ title: "Data", fields: [{ field: "name", concealed: true }] }]);
    const value = screen.getByTestId("field-value-name");
    expect(value.hasAttribute("data-concealed")).toBe(true);
    expect(value.querySelector("svg")).not.toBeNull();
  });
});

test("a chart section draws title, subtitle, threshold label and its action in the title row", async () => {
  const resize = {
    kind: "navigate",
    id: "resize",
    label: "Change size",
    screen: "resize",
  } as const;
  await mountSections(
    [
      { ...facts, id: "overview" },
      { ...chart, id: "overview", actions: [resize] },
    ],
    { tabs: true },
  );
  const title = screen.getByTestId("chart-section-title");
  expect(title.textContent).toBe("Load");
  screen.getByText("Last days");
  await waitFor(() =>
    expect(document.querySelector("[data-reference-label]")?.textContent).toBe("Limit"),
  );
  const action = screen.getByRole("button", { name: /Change size/ });
  expect(title.parentElement?.parentElement?.contains(action)).toBe(true);
});

describe("copy button", () => {
  const written: string[] = [];
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  // user-event brings a clipboard of its own, so the copy buttons get a plain click.
  function stubClipboard(): void {
    written.length = 0;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void written.push(text) },
    });
  }

  afterEach(() => {
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });

  test("a copyable field copies its value; an empty value gets none", async () => {
    stubClipboard();
    const fields = ["name", "empty"].map((field) => ({ field, copyable: true as const }));
    await mountSections([{ title: "Data", fields }], {}, { record: { ...order, empty: "" } });
    expect(screen.queryByTestId("field-copy-empty")).toBeNull();
    fireEvent.click(screen.getByTestId("field-copy-name"));
    await waitFor(() => expect(written).toEqual(["Loft 4B"]));
  });

  test("a copyable success fact of an action form copies as well", async () => {
    stubClipboard();
    mountScreen(
      {
        id: "run",
        type: "actionForm",
        handler: "shop:write:run",
        fields: { name: { type: "text", required: true } },
        layout: { sections: [{ fields: ["name"] }] },
        successFacts: [{ field: "code", label: "shop.fact.code", copyable: true }],
      },
      {
        feature: { featureName: "shop" },
        appFeatures: [],
        server: { write: async () => ({ isSuccess: true, data: { code: "AB-1" } }) },
      },
    );
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /submit|save|run/i }));
    fireEvent.click(await screen.findByTestId("key-value-copy-0"));
    await waitFor(() => expect(written).toEqual(["AB-1"]));
  });
});
