// The frame around a related list, its row, toolbar and empty-state actions, and the edit column.

import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { createEntity, createSelectField } from "@cosmicdrift/kumiko-framework/engine";
import { act, screen, within } from "@testing-library/react";
import {
  DroppedToolbarActionContext,
  type DroppedToolbarActionKind,
} from "../../app/dropped-toolbar-actions.ts";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { resetDrawerActionWarningsForTests } from "../../app/row-actions.ts";
import { TextFileSaverProvider } from "../../app/text-file-saver-context.tsx";
import { mapServerError } from "../../live/error-mapping.ts";
import {
  clickToolbar,
  type RelatedListSetup,
  type SectionOverrides,
  settle,
  showRelatedList,
  textOf,
} from "./_related-list-stage.tsx";

const tabs = { props: { hideTitle: true } };
const framed = { props: { framedCard: true } };

describe("frame", () => {
  test("a stacked section frames a table without its own padding", async () => {
    const { table } = await showRelatedList();
    screen.getByTestId("related-list-History");
    expect(table()).toMatchObject({ screenPadding: false });
    expect(table().chromeless).toBeUndefined();
    expect(table().scrollBody).toBeUndefined();
  });

  // The tab card frames the list, so the table drops its own frame and scrolls.
  test("in a tab the table is chromeless and scrolls inside a container that does not grow", async () => {
    const { table } = await showRelatedList({}, tabs);
    const card = screen.getByTestId("related-list-card");
    expect(card.contains(screen.getByRole("table"))).toBe(true);
    expect(card.getAttribute("data-grow")).toBe("false");
    expect(table()).toMatchObject({ chromeless: true, scrollBody: true });
    expect(screen.queryByTestId("related-list-History")).toBeNull();
  });

  test.each<[string, RelatedListSetup]>([
    ["stacked", {}],
    ["in a tab", tabs],
    ["in a framed card", framed],
  ])("a declared testId replaces the derived one, %s", async (_name, setup) => {
    await showRelatedList({ testId: "history-list" }, setup);
    screen.getByTestId("history-list");
    expect(screen.queryByTestId("related-list-History")).toBeNull();
    expect(screen.queryByTestId("related-list-card")).toBeNull();
  });

  test.each<[string, SectionOverrides, string]>([
    ["a photo grid card is padded", { photoGrid: { imageField: "image" } }, "true"],
    ["a table card stays edge to edge", {}, "false"],
  ])("%s", async (_name, overrides, padded) => {
    await showRelatedList(overrides, framed);
    const card = screen.getByTestId("related-list-History");
    expect(card.getAttribute("data-padded")).toBe(padded);
  });

  test("a column with valueType money reaches the table as a money column", async () => {
    const columns = [{ field: "name" }, { field: "betrag", valueType: "money" as const }];
    const { table } = await showRelatedList({ columns });
    expect(table().columns.map(({ field, type }) => [field, type])).toEqual([
      ["name", "text"],
      ["betrag", "money"],
    ]);
  });

  test("the footnote stands under the list", async () => {
    await showRelatedList({ footnote: "Shown to the customer." });
    expect(textOf("related-list-footnote")).toBe("Shown to the customer.");
  });

  test("headerProgress counts the rows whose field equals the value", async () => {
    const rows = [true, false, true].map((done, index) => ({ id: `r${index}`, done }));
    const headerProgress = { field: "done", equals: true };
    await showRelatedList({ headerProgress }, { rows, props: { embedded: true } });
    expect(textOf("related-list-header-progress")).toBe("2 of 3");
  });
});

describe("truncation banner", () => {
  test("a next cursor shows how many entries are visible", async () => {
    await showRelatedList({}, { envelope: { nextCursor: "cursor-abc" } });
    expect(textOf("related-list-truncated")).toContain("Showing the first 1 entries.");
  });

  test("it stays with an active sort: a sorted truncated list misleads just as much", async () => {
    const defaultSort = { field: "name", dir: "asc" } as const;
    const columns = [{ field: "name", sortable: true }];
    const setup = { envelope: { nextCursor: "cursor-abc" } };
    await showRelatedList({ columns, defaultSort }, setup);
    screen.getByTestId("related-list-truncated");
  });

  test.each<[string, object]>([
    ["nextCursor is null", { nextCursor: null }],
    ["the handler sends no nextCursor", {}],
    ["the rows already cover the total", { nextCursor: "cursor-abc", total: 1 }],
  ])("no banner when %s", async (_name, envelope) => {
    await showRelatedList({}, { envelope });
    expect(screen.queryByTestId("related-list-truncated")).toBeNull();
  });
});

describe("row actions", () => {
  const rentRows = [{ id: "item-7", name: "Rent 2024", amount: 1200 }];
  const params = { map: { itemId: "id", currentAmount: "amount" } };
  const resend = { id: "resend", label: "Resend", handler: "orders:write:resend" };

  test("a write action sends the picked payload, then the list reloads", async () => {
    const rowActions = [{ ...resend, payload: { pick: ["id"] } }];
    const { runAction, writes, listCalls } = await showRelatedList({ rowActions });
    await runAction("resend", "r1");
    expect(writes).toEqual([{ type: "orders:write:resend", payload: { id: "r1" } }]);
    expect(listCalls()).toHaveLength(2);
  });

  test("a navigate action opens its screen with the values of the row", async () => {
    const adjust = {
      id: "adjust",
      label: "Adjust",
      screen: "adjust-form",
      params,
    };
    const rowActions = [{ kind: "navigate" as const, ...adjust }];
    const shown = await showRelatedList({ rowActions }, { rows: rentRows });
    await shown.runAction("adjust", "item-7");
    expect(shown.navigations).toEqual([{ screenId: "adjust-form" }]);
    expect(shown.searchParams).toEqual([{ itemId: "item-7", currentAmount: "1200" }]);
  });

  test("`visible` becomes a predicate per row, an action without it has none", async () => {
    const visible = { field: "status", eq: "active" };
    const rowActions = [
      { ...resend, visible },
      { ...resend, id: "always" },
    ];
    const rows = [
      { id: "running", status: "active" },
      { id: "closed", status: "ended" },
    ];
    const { actionsOn, table } = await showRelatedList({ rowActions }, { rows });
    expect(actionsOn("running").map((action) => action.id)).toEqual(["resend", "always"]);
    expect(actionsOn("closed").map((action) => action.id)).toEqual(["always"]);
    expect(table().rowActions?.at(-1)?.isVisible).toBeUndefined();
  });

  describe("while rowActionsWhen does not hold", () => {
    const rowActionsWhen = { field: "status", eq: "open" } as const;
    const locked = {
      props: { record: { id: "order-1", status: "closed" }, onOpenDrawer: () => {} },
    };
    const rowClick = { id: "open", label: "Open", screen: "detail", rowClick: true } as const;

    test("a drawer row click is never passed, so rows do not look like links", async () => {
      const rowActions = [{ kind: "drawer", ...rowClick }] as const;
      const { tables } = await showRelatedList({ rowActionsWhen, rowActions }, locked);
      expect(tables.length).toBeGreaterThan(0);
      expect(tables.every((props) => props.onRowClick === undefined)).toBe(true);
    });

    test("a navigate row click stays", async () => {
      const rowActions = [{ kind: "navigate", ...rowClick }] as const;
      const shown = await showRelatedList(
        { rowActionsWhen, rowActions },
        { ...locked, rows: rentRows },
      );
      const row = shown.table().rows.find(({ id }) => id === "item-7");
      if (row === undefined) throw new Error("the row is not listed");
      act(() => shown.table().onRowClick?.(row));
      expect(shown.navigations).toEqual([{ screenId: "detail" }]);
    });
  });

  // The section only calls onOpenDrawer; the drawer itself belongs to its host.
  describe("of kind drawer", () => {
    let warn: Mock<typeof console.warn>;
    beforeEach(() => {
      resetDrawerActionWarningsForTests();
      warn = spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => warn.mockRestore());

    const adjust = {
      kind: "drawer",
      id: "adjust-rent",
      label: "Adjust",
      screen: "adjust-form",
      params,
    } as const;

    test("hands the action and the row's values to onOpenDrawer without a warning", async () => {
      const opened: unknown[] = [];
      const { runAction } = await showRelatedList(
        { rowActions: [adjust] },
        {
          rows: rentRows,
          props: { onOpenDrawer: ({ id }, values) => opened.push({ id, values }) },
        },
      );
      await runAction("adjust-rent", "item-7");
      const values = { itemId: "item-7", currentAmount: 1200 };
      expect(opened).toEqual([{ id: "adjust-rent", values }]);
      expect(warn).not.toHaveBeenCalled();
    });

    test("without onOpenDrawer it is dropped with one warning that names it", async () => {
      const { actionsOn } = await showRelatedList({ rowActions: [adjust] }, { rows: rentRows });
      expect(actionsOn("item-7")).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain("adjust-rent");
    });
  });
});

describe("default edit action from rowClick.entity", () => {
  const leases = (roles?: readonly string[]): RelatedListSetup => ({
    features: [
      {
        featureName: "orders",
        entities: {},
        screens: [
          {
            id: "orders:screen:item-edit",
            type: "entityEdit",
            entity: "item",
            layout: { sections: [{ columns: 1, fields: ["name"] }] },
            ...(roles !== undefined && { access: { roles } }),
          },
        ],
      },
    ],
  });
  const rowClick = { entity: "item" };

  test("opens the entityEdit screen of the entity", async () => {
    const { actionsOn, runAction, navigations } = await showRelatedList({ rowClick }, leases());
    expect(actionsOn("r1").map((action) => action.label)).toEqual(["Edit"]);
    await runAction("edit", "r1");
    expect(navigations).toEqual([{ screenId: "item-edit", entityId: "r1" }]);
  });

  const custom = { kind: "navigate", id: "edit", label: "Custom", screen: "item-edit" } as const;
  test.each<[string, SectionOverrides, RelatedListSetup, string[]]>([
    ["a declared action `edit` wins", { rowClick, rowActions: [custom] }, leases(), ["Custom"]],
    ["none without rowClick.entity", {}, leases(), []],
    ["none without access to the screen", { rowClick }, leases(["admin"]), []],
  ])("%s", async (_name, overrides, setup, labels) => {
    const { actionsOn } = await showRelatedList(overrides, setup);
    expect(actionsOn("r1").map((action) => action.label)).toEqual(labels);
  });
});

describe("toolbar actions", () => {
  const create = {
    kind: "navigate",
    id: "create",
    label: "Add item",
    screen: "item-create",
  } as const;

  // The implicit prefill would be `{ id }`: the third row proves that `params` replaces it.
  test.each<[string, SectionOverrides, Record<string, string>]>([
    ["parentParam", { parentParam: "orderId" }, { orderId: "order-1" }],
    ["parentFilter.field", { parentFilter: { field: "parentId" } }, { parentId: "order-1" }],
    [
      "params, which replace the implicit prefill",
      { toolbarActions: [{ ...create, params: { map: { orderId: "id" } } }] },
      { orderId: "order-1" },
    ],
  ])("prefills the new record under %s", async (_name, overrides, prefill) => {
    const shown = await showRelatedList({ toolbarActions: [create], ...overrides });
    await clickToolbar("create");
    expect(shown.navigations).toEqual([{ screenId: "item-create" }]);
    expect(shown.searchParams).toEqual([prefill]);
  });

  test.each([
    ["closed", false],
    ["active", true],
  ])("`visible` reads the parent record: status %s shows it: %s", async (status, isShown) => {
    await showRelatedList(
      { toolbarActions: [{ ...create, visible: { field: "status", eq: "active" } }] },
      { props: { record: { id: "order-1", status } } },
    );
    const button = screen.queryByTestId("render-list-toolbar-action-create");
    expect(button !== null).toBe(isShown);
  });

  test("a tab keeps them, and a declared icon counts where the id derives none", async () => {
    const notify = { ...create, id: "notify", icon: "plus" } as const;
    await showRelatedList({ toolbarActions: [create, notify] }, tabs);
    screen.getByTestId("render-list-toolbar-action-create");
    const button = screen.getByTestId("render-list-toolbar-action-notify");
    expect(button.getAttribute("data-icon")).toBe("plus");
  });

  describe("download", () => {
    const ZIP_QUERY = "orders:query:items:zip";
    const zip = { kind: "download", id: "zip", label: "All as ZIP", query: ZIP_QUERY } as const;
    const file = { fileName: "all.zip", url: "https://files.example/all.zip" };

    test("queries with the parent id and no paging, then hands the url to the platform", async () => {
      const downloads: unknown[] = [];
      const { queries } = await showRelatedList(
        { toolbarActions: [zip], pageSize: 20 },
        {
          answer: ({ type }) => (type === ZIP_QUERY ? file : undefined),
          frame: (view) => (
            <TextFileSaverProvider
              saver={() => {}}
              urlDownloader={(fileName, url) => downloads.push({ fileName, url })}
            >
              {view}
            </TextFileSaverProvider>
          ),
        },
      );
      await clickToolbar("zip");
      expect(queries.at(-1)).toEqual({ type: ZIP_QUERY, payload: { id: "order-1" } });
      expect(downloads).toEqual([file]);
    });

    test("without a downloader it is hidden and reported; a related list never offers CSV", async () => {
      const dropped: DroppedToolbarActionKind[] = [];
      const csv = { kind: "exportCsv", id: "csv", label: "CSV", query: ZIP_QUERY } as const;
      const { queries, listCalls } = await showRelatedList(
        { toolbarActions: [csv, zip] },
        {
          frame: (view) => (
            <DroppedToolbarActionContext value={(kind) => dropped.push(kind)}>
              {view}
            </DroppedToolbarActionContext>
          ),
        },
      );
      expect(dropped).toEqual(["download"]);
      expect(screen.queryByTestId("render-list-toolbar-action-zip")).toBeNull();
      expect(queries).toHaveLength(1);
      expect(listCalls()).toHaveLength(1);
    });
  });
});

describe("empty state", () => {
  const texts = { title: "No notifications yet", description: "New ones show up here." };
  const sent = { rows: [], props: { record: { id: "order-1", status: "sent" } } };
  const draft = { when: { field: "status", eq: "draft" }, title: "Send the order first" };
  const returned = { when: { field: "status", eq: "sent" }, title: "Nothing was sent back" };
  const shownText = () => document.body.textContent;

  test("none declared: the table shows its own", async () => {
    const { table } = await showRelatedList({}, { rows: [] });
    expect(table().emptyState).toBeUndefined();
  });

  test("shows its texts, its action gets the parent record", async () => {
    const action = {
      kind: "writeHandler",
      id: "seed",
      label: "Seed",
      handler: "orders:write:seed",
      payload: { pick: ["id"] },
    } as const;
    const { writes } = await showRelatedList({ emptyState: { ...texts, action } }, { rows: [] });
    screen.getByText(texts.title);
    screen.getByText(texts.description);
    await act(async () => screen.getByTestId("render-edit-action-seed").click());
    await settle();
    expect(writes).toEqual([{ type: "orders:write:seed", payload: { id: "order-1" } }]);
  });

  test("a variant that holds for the parent record replaces title and description", async () => {
    await showRelatedList({ emptyState: { ...texts, variants: [draft, returned] } }, sent);
    expect(shownText()).toBe("Nothing was sent back");
  });

  test("without a matching variant the default text stays", async () => {
    await showRelatedList({ emptyState: { title: texts.title, variants: [draft] } }, sent);
    expect(shownText()).toBe(texts.title);
  });
});

describe('display "textBlocks"', () => {
  const display = "textBlocks";
  const block = (id: string) => screen.getByTestId(`related-text-blocks-block-${id}`);

  test("draws title, meta and value per row instead of the table", async () => {
    const rows = [{ id: "a", name: "Hint 1", kind: "Text", body: "Look behind the door" }];
    const fields = { titleField: "name", metaField: "kind", valueField: "body" };
    await showRelatedList({ display, ...fields }, { rows });
    expect(textOf("related-text-blocks-value-a")).toBe("Look behind the door");
    expect(block("a").textContent).toContain("Hint 1");
    expect(block("a").textContent).toContain("Text");
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("the row actions of a block run for its row and replace the copy button", async () => {
    const copy = { id: "copy", label: "Copy text", handler: "orders:write:copy" };
    const rows = ["a", "b"].map((id) => ({ id, name: `Hint ${id}`, body: `Text ${id}` }));
    const { writes } = await showRelatedList(
      {
        display,
        titleField: "name",
        valueField: "body",
        rowActions: [{ ...copy, payload: { pick: ["id"] } }],
      },
      { rows },
    );
    const inBlock = within(block("b"));
    await act(async () => inBlock.getByRole("button", { name: "Copy text" }).click());
    await settle();
    expect(writes).toEqual([{ type: "orders:write:copy", payload: { id: "b" } }]);
    expect(inBlock.queryByRole("button", { name: "Copy" })).toBeNull();
  });
});

describe("edit column", () => {
  const status = createSelectField({ options: ["open", "done"] as const });
  const orders: FeatureSchema = {
    featureName: "orders",
    entities: { item: createEntity({ name: "item", fields: { status } }) },
    screens: [],
  };
  const handler = "orders:write:item:update";
  const when = { field: "locked", eq: false };
  const rows = [
    { id: "r1", status: "open", locked: false },
    { id: "r2", status: "open", locked: true },
  ];

  /** Shows the list and picks `done` in the row r1. */
  async function pickDone(setup: RelatedListSetup = {}, hostReloadsList?: boolean) {
    let hostReloads = 0;
    const onAfterWrite = async () => {
      hostReloads += 1;
      await Promise.resolve();
      return hostReloadsList;
    };
    const shown = await showRelatedList(
      { entity: "item", columns: [{ field: "status", edit: { handler, when } }] },
      { rows, features: [orders], props: { onAfterWrite }, ...setup },
    );
    expect(shown.listCalls()).toHaveLength(1);
    await shown.change((table) => table.cellEditor?.(shown.row("r1"), "status")?.onChange("done"));
    expect(shown.writes).toEqual([{ type: handler, payload: { id: "r1", status: "done" } }]);
    return { hostReloads, listLoads: shown.listCalls().length, editor: shown };
  }

  test("offers the options only where `when` holds", async () => {
    const { editor } = await pickDone();
    const cell = editor.table().cellEditor;
    expect(cell?.(editor.row("r1"), "status")).toMatchObject({
      value: "open",
      options: [{ value: "open" }, { value: "done" }],
    });
    expect(cell?.(editor.row("r2"), "status")).toBeUndefined();
  });

  test.each([
    ["list and host reload once", undefined, 2],
    ["a host that reloads the list itself spares the second query", true, 1],
  ])("after the write %s", async (_name, hostReloadsList, listLoads) => {
    expect(await pickDone({}, hostReloadsList)).toMatchObject({ hostReloads: 1, listLoads });
  });

  test("a failed write shows its error and reloads nothing", async () => {
    const error = mapServerError({
      code: "access_denied",
      httpStatus: 403,
      i18nKey: "errors.access.denied",
      message: "You don't have permission to do this.",
    });
    const result = await pickDone({ write: () => ({ isSuccess: false, error }) });
    expect(result).toMatchObject({ hostReloads: 0, listLoads: 1 });
    expect(textOf("related-list-cell-edit-error")).toContain(error.message);
  });

  test("edit.field puts the dropdown of another select field into the cell", async () => {
    const edit = { field: "status", handler, required: true } as const;
    const columns = [{ field: "outcome", edit }];
    const { table, row, change, writes } = await showRelatedList(
      { entity: "item", columns },
      { rows, features: [orders] },
    );
    const editor = () => table().cellEditor?.(row("r1"), "outcome");
    expect(editor()).toMatchObject({ value: "open", required: true });
    await change(() => editor()?.onChange("done"));
    expect(writes).toEqual([{ type: handler, payload: { id: "r1", status: "done" } }]);
  });
});
