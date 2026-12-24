// The frame of an entityList screen: create button, notice, padding and height, the filters a
// link brings along, and the trash view.

import { describe, expect, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { DataTableProps } from "../../primitives.tsx";
import { act, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import {
  browser,
  editScreen,
  listScreen,
  press,
  type ScreenSetup,
  shown,
  showScreen,
  table,
  textField,
} from "./_screen-stage.tsx";

type ListOverrides = Partial<EntityListScreenDefinition>;
const status = {
  type: "select",
  options: ["open", "done"],
  filterable: true,
  required: false,
} as const;

describe("entityList create button", () => {
  const createButtons = () =>
    ["render-list-create", "render-list-empty-create"].filter(
      (id) => screen.queryByTestId(id) !== null,
    );

  test.each<[string, ListOverrides, string]>([
    ["the declared createScreen", { createScreen: "rent-wizard" }, "rent-wizard"],
    ["without one the entity's edit screen", {}, "rent-edit"],
  ])("opens %s", async (_what, overrides, screenId) => {
    showScreen(listScreen(overrides), { screens: [editScreen()] });
    await press("render-list-create");
    expect(browser.navigations).toEqual([{ target: { screenId } }]);
  });

  // A singleton form resolves the existing record, so "+ New" would open a filled update form.
  test.each<[string, ListOverrides, boolean]>([
    [
      "the role may not create (no fallback to the edit screen)",
      { createUnavailable: true },
      false,
    ],
    ["the only edit screen is a singleton", {}, true],
  ])("is missing when %s", async (_why, overrides, singleton) => {
    showScreen(listScreen(overrides), { screens: [editScreen({ singleton })] });
    await table();
    expect(createButtons()).toEqual([]);
  });
});

describe("entityList frame", () => {
  // The table's own wrapper is the whole chrome of a list, so the padding has to reach it.
  test("the table is the screen body and fills the shell by default", async () => {
    showScreen(listScreen());
    expect(await table()).toMatchObject({ screenPadding: true, scrollBody: true });
  });

  test("fillHeight: false gives the scrolling back to the page", async () => {
    showScreen(listScreen({ fillHeight: false }));
    expect((await table()).scrollBody).toBeUndefined();
  });

  test("a notice stands above the table and its link opens the target with its params", async () => {
    showScreen(
      listScreen({
        notice: {
          text: "These are the imported accounts.",
          tone: "warn",
          link: { label: "Imports", screen: "app:screen:rent-list", params: { status: "open" } },
        },
      }),
    );
    const banner = await screen.findByTestId("kumiko-list-notice");
    expect(banner.textContent).toContain("These are the imported accounts.");
    expect(banner.dataset["variant"]).toBe("warning");
    await press("kumiko-list-notice-link");
    expect(browser.navigations).toEqual([
      { target: { screenId: "rent-list" }, searchParams: { status: "open" } },
    ]);
  });

  test("a list without a notice draws no banner", async () => {
    showScreen(listScreen());
    await table();
    expect(screen.queryByTestId("kumiko-list-notice")).toBeNull();
  });
});

describe("entityList: search params of the link that opened it", () => {
  const open = (url: Record<string, string>, setup: ScreenSetup = {}) =>
    showScreen(listScreen({ columns: ["status"] }), {
      entity: { fields: { status } },
      url,
      ...setup,
    });

  test("a param named like a filter sets it, and the user can remove it", async () => {
    const view = open({ status: "done" });
    await waitFor(() => expect(browser.url).toEqual({ "rent-list.f.status": "done" }));
    expect((await table()).filterValues?.["status"]).toEqual(["done"]);
    // The list mounts only after the param became the filter: no query goes out without it.
    const queried = view.queries.map(({ payload }) => JSON.stringify(payload));
    expect(queried.length).toBeGreaterThan(0);
    for (const payload of queried) expect(payload).toContain("done");
    act(() => shown.table?.onFilterChange?.("status", []));
    expect(browser.url).toEqual({});
  });

  test.each<[string, Record<string, string>, ScreenSetup]>([
    ["naming no filter is ignored", { colour: "red" }, {}],
    [
      "of the screen around an embedded list is left alone",
      { status: "done" },
      { nav: { route: { screenId: "org-detail" } } },
    ],
  ])("a param %s", async (_what, url, setup) => {
    const view = open(url, setup);
    await waitFor(() => expect(view.queries.length).toBeGreaterThan(0));
    for (const value of Object.values(url)) {
      expect(JSON.stringify(view.queries)).not.toContain(value);
    }
    expect(browser.url).toEqual(url);
  });
});

describe("entityList trash", () => {
  function open(overrides: ListOverrides, retentionDays = 30) {
    const view = showScreen(
      listScreen({
        rowActions: [{ id: "archive", label: "Archive", handler: "app:write:rent:archive" }],
        ...overrides,
      }),
      {
        entity: { softDelete: true, fields: { name: textField, status } },
        answers: {
          "app:query:rent:list": ({ onlyDeleted }) => ({
            rows: [{ id: "n-1", name: "Old note" }],
            nextCursor: null,
            total: 1,
            ...(onlyDeleted === true && { retentionDays }),
          }),
        },
      },
    );
    /** The `onlyDeleted` of every list query, or of the ones that count facet values. */
    const onlyDeleted = (kind: "all" | "counts" = "all") =>
      view.queries
        .map(({ payload }) => Object(payload))
        .filter((payload) => kind === "all" || payload.aggregate !== undefined)
        .map((payload) => payload.onlyDeleted);
    return { view, onlyDeleted };
  }
  const trashFacet = () =>
    shown.table?.filterFacets?.find(({ chips }) => chips?.some(({ label }) => label === "Trash"));
  const trashFilter = () => shown.table?.filterValues?.[trashFacet()?.field ?? ""];
  const rowActionsBecome = (ids: string[]) =>
    waitFor(() => expect(shown.table?.rowActions?.map(({ id }) => id)).toEqual(ids));
  const openTrash = () =>
    act(() => shown.table?.onFilterChange?.(trashFacet()?.field ?? "", ["trash"]));

  test("without trash no toggle is offered", async () => {
    open({});
    await table();
    expect(trashFacet()).toBeUndefined();
  });

  test("the toggle lists only deleted rows and offers to restore them", async () => {
    const { view, onlyDeleted } = open({ trash: {} }, 14);
    await rowActionsBecome(["archive"]);
    expect(onlyDeleted().every((flag) => flag === undefined)).toBe(true);
    expect(shown.table?.toolbarDescription).toBeUndefined();
    openTrash();
    await rowActionsBecome(["restore"]);
    expect(onlyDeleted().at(-1)).toBe(true);
    expect(trashFilter()).toEqual(["trash"]);
    await waitFor(() =>
      expect(shown.table?.toolbarDescription).toBe("Permanently deleted after 14 days"),
    );
    await press("action-n-1-restore");
    expect(view.dispatcher.sent).toEqual([
      { type: "app:write:rent:restore", payload: { id: "n-1" } },
    ]);
  });

  test("facet counts ask for deleted rows only while the trash is open", async () => {
    const { onlyDeleted } = open({
      trash: {},
      facets: { status: { display: "chips", showCounts: true } },
    });
    await waitFor(() => expect(onlyDeleted("counts").length).toBeGreaterThan(0));
    expect(onlyDeleted("counts").every((flag) => flag === undefined)).toBe(true);
    openTrash();
    await waitFor(() => expect(onlyDeleted("counts").at(-1)).toBe(true));
  });

  test.each<[string, (props?: DataTableProps) => void]>([
    ["the filters", (props) => props?.onFilterReset?.()],
    ["everything", (props) => props?.resetAll?.onReset()],
  ])("resetting %s closes the trash", async (_what, reset) => {
    open({ trash: {} });
    await rowActionsBecome(["archive"]);
    openTrash();
    await rowActionsBecome(["restore"]);
    expect(shown.table?.resetAll?.active).toBe(true);
    act(() => reset(shown.table));
    await rowActionsBecome(["archive"]);
    expect(shown.table?.resetAll?.active).toBe(false);
    expect(trashFilter() ?? []).toEqual([]);
  });
});
