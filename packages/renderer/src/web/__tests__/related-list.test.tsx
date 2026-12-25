// relatedList section with the real DataTable: entity-backed cells, cell editor, facets, tones, header.
import { describe, expect, mock, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ArrangeApi, ArrangeProvider } from "../../app/arrange-context.tsx";
import type { EditRelatedListSectionViewModel } from "../../headless/index.ts";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  LocaleProvider,
  RelatedListSection,
} from "../../index.ts";
import {
  click,
  createMockDispatcher,
  fireEvent,
  type MockWriteHandler,
  render,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

type Section = EditRelatedListSectionViewModel;

const post = {
  fields: {
    datum: { type: "date" },
    kanal: { type: "select", options: ["mobile.de", "instagram"] },
    status: {
      type: "select",
      options: ["geplant", "gepostet"],
      optionTones: { geplant: "neutral", gepostet: "ok" },
    },
  },
} as unknown as EntityDefinition;

const translations = {
  de: {
    "campaigns:entity:post:field:status:option:gepostet": "Veröffentlicht",
    "campaigns.filter.everything": "Sämtliche",
    "kumiko.list.filter.all": "Alle",
  },
};

const posts = [
  { id: "p1", datum: "2026-09-29", status: "gepostet", kanal: "mobile.de" },
  { id: "p2", datum: "2026-10-01", status: "gepostet", kanal: "instagram" },
  { id: "p3", datum: "2026-10-05", status: "geplant", kanal: "instagram" },
];

type Setup = {
  readonly rows?: readonly Readonly<Record<string, unknown>>[];
  readonly record?: Readonly<Record<string, unknown>>;
  readonly framedCard?: boolean;
  readonly write?: MockWriteHandler;
  readonly arrange?: ArrangeApi;
};

/** Mounts the list of campaign c1; `rows` is read again on every query. */
function mountSection(
  section: Partial<Section>,
  { rows = posts, record = { id: "c1" }, framedCard = false, write, arrange }: Setup = {},
) {
  const payloads: unknown[] = [];
  const dispatcher = createMockDispatcher({
    query: async (_type, payload) => {
      payloads.push(payload);
      return { isSuccess: true, data: { rows: rows.map((row) => ({ ...row })), nextCursor: null } };
    },
    ...(write && { write }),
  });
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de" })}
      fallbackBundles={[translations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <AppFeaturesProvider
          features={[{ featureName: "campaigns", entities: { post }, screens: [] }]}
        >
          <ArrangeProvider api={arrange}>
            <RelatedListSection
              section={{
                kind: "relatedList",
                title: "Posts",
                query: "campaigns:query:post:list",
                columns: ["datum", "status", "kanal"],
                ...section,
              }}
              parentId="c1"
              record={record}
              featureName="campaigns"
              framedCard={framedCard}
            />
          </ArrangeProvider>
        </AppFeaturesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  return { payloads };
}

const cell = (field: string) => screen.findByTestId(`cell-p1-${field}`);
const dotOf = (element: Element) => element.querySelector("[data-status-dot]");
const chip = (name: string) => screen.findByRole("button", { name });
const noChip = (name: string) => screen.queryByRole("button", { name }) === null;

describe("relatedList cells", () => {
  // The dotted option without a translation stays as stored, not capitalized.
  test("with an entity: translated status badge, local date, untranslated option as stored", async () => {
    mountSection({ entity: "post" });
    expect((await cell("status")).textContent).toBe("Veröffentlicht");
    expect(dotOf(await cell("status"))).not.toBeNull();
    expect((await cell("datum")).textContent).toBe("29.09.2026");
    expect((await cell("kanal")).textContent).toBe("mobile.de");
  });

  test("without an entity the same values are plain text", async () => {
    mountSection({});
    expect((await cell("status")).textContent).toBe("gepostet");
    expect(dotOf(await cell("status"))).toBeNull();
    expect((await cell("datum")).textContent).toBe("2026-09-29");
  });

  test("the cell editor shows the choice at once and is locked while its write runs", async () => {
    const row = { id: "p1", status: "geplant" };
    const pending = Promise.withResolvers<void>();
    const write = mock<MockWriteHandler>(async () => {
      await pending.promise;
      row.status = "gepostet";
      return { isSuccess: true, data: null };
    });
    const status = { field: "status", edit: { handler: "campaigns:write:post:set-status" } };
    mountSection({ entity: "post", columns: [status] }, { rows: [row], write });
    const select = () =>
      within(screen.getByTestId("row-p1")).getByRole<HTMLSelectElement>("combobox");
    await waitFor(() => expect(select().value).toBe("geplant"));

    fireEvent.change(select(), { target: { value: "gepostet" } });
    await waitFor(() => expect(select().disabled).toBe(true));
    expect(select().value).toBe("gepostet");
    fireEvent.change(select(), { target: { value: "geplant" } });
    expect(write.mock.calls.map(([, payload]) => payload)).toEqual([
      { id: "p1", status: "gepostet" },
    ]);

    pending.resolve();
    await waitFor(() => expect(select().disabled).toBe(false));
    expect(select().value).toBe("gepostet");
  });

  test.each([
    ["without its header row", { showHeader: false as const }, 0],
    ["with its header row by default", {}, 1],
  ])("the table is drawn %s", async (_name, extra, headers) => {
    mountSection({ columns: ["kanal"], ...extra });
    expect((await cell("kanal")).textContent).toBe("mobile.de");
    expect(screen.queryAllByRole("columnheader")).toHaveLength(headers);
  });
});

describe("relatedList facets", () => {
  const lang = {
    field: "lang",
    type: "select" as const,
    label: "Language",
    display: "chips" as const,
    options: [
      { value: "de", label: "DE" },
      { value: "en", label: "EN" },
    ],
  };
  const blocks: Partial<Section> = {
    display: "textBlocks",
    titleField: "name",
    valueField: "body",
    facets: [lang],
  };
  // One row more than a short list, which shows no chips.
  const ids = ["a", "b", "c", "d", "e", "f"];
  const hints = { rows: ids.map((id) => ({ id, name: "Hint", body: "Look behind the door" })) };
  const block = "related-text-blocks-value-a";
  const hasOwnInset = () => screen.getByTestId("related-text-blocks").classList.contains("p-4");

  test("the chips sit above text blocks and a click sends the filter", async () => {
    const { payloads } = mountSection(blocks, hints);
    await screen.findByTestId(block);
    expect(hasOwnInset()).toBe(true);
    await click(await chip("EN"));
    await waitFor(() => expect(JSON.stringify(payloads.at(-1))).toContain('"value":["en"]'));
    expect(noChip("Alle")).toBe(false);
  });

  test("a short list that shows every record offers no chips", async () => {
    mountSection(blocks, { rows: hints.rows.slice(0, -1) });
    await screen.findByTestId(block);
    expect(noChip("EN")).toBe(true);
  });

  test("an empty result keeps the chips", async () => {
    mountSection(blocks, { rows: [] });
    expect((await chip("EN")).getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId(block)).toBeNull();
  });

  test("in a framed card the chips sit in the padded body and the blocks add no inset", async () => {
    mountSection(blocks, { ...hints, framedCard: true });
    expect((await chip("EN")).closest('[class*="px-[var(--card-padding)]"]')).not.toBeNull();
    expect(hasOwnInset()).toBe(false);
  });

  test.each([
    ["the translated default", {}, "Alle", "Sämtliche"],
    ["its own label", { allLabel: "campaigns.filter.everything" }, "Sämtliche", "Alle"],
  ])("the All chip carries %s", async (_name, extra, shown, other) => {
    mountSection({ facets: [{ ...lang, ...extra }] }, hints);
    expect((await chip(shown)).textContent).toBe(shown);
    expect(noChip(other)).toBe(true);
  });

  test("allLabel false draws no All chip, and the chosen default cannot be switched off", async () => {
    const facets = [{ ...lang, allLabel: false as const }];
    const { payloads } = mountSection({ facets, defaultFilters: { lang: ["de"] } });
    expect((await chip("DE")).getAttribute("aria-pressed")).toBe("true");
    expect(noChip("Alle")).toBe(true);
    expect(JSON.stringify(payloads[0])).toContain('"value":["de"]');

    await click(await chip("DE"));
    expect((await chip("DE")).getAttribute("aria-pressed")).toBe("true");
  });

  test("a default filter withholds the drag handles until it is cleared", async () => {
    const grips = () => screen.queryAllByRole("button", { name: /arrange.handle|^Move / });
    mountSection(
      { facets: [lang], defaultFilters: { lang: ["de"] } },
      { arrange: { hint: undefined, move: async () => true } },
    );
    await screen.findByTestId("row-p1");
    expect(grips()).toHaveLength(0);

    await click(await chip("Alle"));
    await waitFor(() => expect(grips()).toHaveLength(posts.length));
  });
});

describe("relatedList rowTone", () => {
  const planned = { field: "status", eq: "geplant", tone: "bad" as const };
  const posted = { field: "status", eq: "gepostet", tone: "ok" as const };
  const instagram = { field: "kanal", eq: "instagram", tone: "warn" as const };

  test.each([
    ["one rule tints only its rows", planned, [null, null, "bad"]],
    ["of several rules the first match wins", [instagram, planned, posted], ["ok", "warn", "warn"]],
  ])("%s", async (_name, rowTone, tones) => {
    mountSection({ entity: "post", rowTone });
    const rows = await screen.findAllByTestId(/^row-p\d$/);
    expect(rows.map((row) => row.getAttribute("data-tone"))).toEqual(tones);
  });

  test("fill adds the tone background to its rows, a rule without it keeps the stripe alone", async () => {
    mountSection({ entity: "post", rowTone: [{ ...planned, fill: true }, posted] });
    const filled = await screen.findByTestId("row-p3");
    expect(filled.className).toContain("color-status-bad");
    expect(filled.className).toContain("color-mix");
    expect(screen.getByTestId("row-p1").className).not.toContain("color-mix");
    expect(screen.getByTestId("row-p1").getAttribute("data-tone")).toBe("ok");
  });
});

test.each([
  ["drawn while the parent record matches rowActionsWhen", "open", true],
  ["left out while it does not", "closed", false],
])("the row-action column is %s", async (_name, phase, drawn) => {
  const mark = {
    id: "mark",
    label: "Mark",
    handler: "campaigns:write:post:mark",
    display: "button" as const,
  };
  const rowActionsWhen = { field: "phase", eq: "open" };
  mountSection(
    { entity: "post", rowActions: [mark], rowActionsWhen },
    { record: { id: "c1", phase } },
  );
  await screen.findByTestId("row-p1");
  expect(screen.queryByTestId("row-p1-action-mark") !== null).toBe(drawn);
  expect(screen.queryByTestId("column-actions") !== null).toBe(drawn);
});

test("a history stands on the page without a card", async () => {
  mountSection(
    { entity: "post", display: "history", titleField: "kanal", valueField: "status" },
    { framedCard: true },
  );
  const heading = await screen.findByRole("heading", { name: "Posts" });
  expect(heading.closest("[data-slot=card]")).toBeNull();
});
