// Row and toolbar actions of a list screen: icon, label, target, default edit, and the reload
// after a write.

import { describe, expect, test } from "bun:test";
import type {
  AccessRule,
  ProjectionDetailScreenDefinition,
  RowAction,
  RowActionNavigate,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { DataTableRowAction } from "../../primitives.tsx";
import { act, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import type { NavTarget } from "../nav.tsx";
import {
  browser,
  editScreen,
  failedWrite,
  listScreen,
  press,
  pressAction,
  projectionList,
  settle,
  showScreen,
  table,
} from "./_screen-stage.tsx";

const RENTS = { rows: [{ id: "rent-42", customerId: "cust-7", name: "open" }], nextCursor: null };
const archive = {
  kind: "writeHandler",
  id: "archive",
  label: "Archive",
  handler: "app:write:rent:archive",
} as const;

async function rowAction(id: string) {
  const action = (await table()).rowActions?.find((candidate) => candidate.id === id);
  if (!action) throw new Error(`no row action ${id} in the table`);
  return action;
}

describe("entityList row action icon and label", () => {
  const navigate = { kind: "navigate", label: "Go", screen: "rent-edit" } as const;
  test.each<[string, RowAction, DataTableRowAction["icon"]]>([
    ["comes from the id", { ...archive, id: "delete" }, "trash"],
    [
      "a declared icon beats the id's pencil",
      { ...navigate, id: "edit", icon: "archive" },
      "archive",
    ],
    ["falls back to the first segment of the id", { ...archive, id: "add-item" }, "plus"],
    ["also for a navigate action", { ...navigate, id: "open-lease" }, "eye"],
    ["an id without a known segment has none", { ...navigate, id: "order-ship" }, undefined],
    ["the last segment beats the first", { ...navigate, id: "send-copy" }, "copy"],
  ])("%s", async (_name, action, icon) => {
    showScreen(listScreen({ rowActions: [action] }), { data: RENTS });
    expect((await rowAction(action.id)).icon).toBe(icon);
  });

  // The framework's own bundle has to know the key: apps would show it raw otherwise.
  test("the framework translates kumiko.actions.view", async () => {
    const view = { ...navigate, id: "view", label: "kumiko.actions.view", entityId: "id" };
    showScreen(listScreen({ rowActions: [view] }), { data: RENTS });
    expect((await rowAction("view")).label).toBe("View");
  });
});

// Turning { entity, id } into a screen is the job of the navigation (web: resolveTarget).
describe("navigate action with an entity as its target", () => {
  const viewCustomer: RowActionNavigate = {
    kind: "navigate",
    label: "kumiko.actions.view",
    id: "view",
    entity: "customer",
    entityId: "customerId",
  };
  const viewRow: RowActionNavigate = {
    kind: "navigate",
    label: "kumiko.actions.view",
    id: "view",
    entity: "rent",
  };
  const withParams = { ...viewCustomer, params: { pick: ["name"] } };
  const customer = { entity: "customer", id: "cust-7" };
  // A projectionList has no fallback to row.id: its rows come from an arbitrary query.
  test.each<[string, ScreenDefinition, NavTarget, unknown[]]>([
    [
      "entityList without entityId takes the row's id",
      listScreen({ rowActions: [viewRow] }),
      { entity: "rent", id: "rent-42" },
      [],
    ],
    [
      "entityList with entityId reads that field",
      listScreen({ rowActions: [viewCustomer] }),
      customer,
      [],
    ],
    [
      "projectionList passes its params on",
      projectionList({ rowActions: [withParams] }),
      customer,
      [{ name: "open" }],
    ],
  ])("%s", async (_name, definition, target, params) => {
    const searched: unknown[] = [];
    showScreen(definition, {
      data: RENTS,
      nav: { setSearchParams: (updates) => searched.push(updates) },
    });
    await press("action-rent-42-view");
    expect(browser.navigations).toEqual([{ target }]);
    expect(searched).toEqual(params);
  });

  test("projectionDetail header action passes its params on", async () => {
    const searched: unknown[] = [];
    const detail: ProjectionDetailScreenDefinition = {
      id: "rent-detail",
      type: "projectionDetail",
      query: "app:query:rent:detail",
      layout: { sections: [{ title: "s", fields: ["name"] }] },
      actions: [withParams],
    };
    showScreen(detail, {
      data: RENTS.rows[0],
      entityId: "rent-42",
      nav: { setSearchParams: (updates) => searched.push(updates) },
    });
    await pressAction("view");
    expect(browser.navigations).toEqual([{ target: customer }]);
    expect(searched).toEqual([{ name: "open" }]);
  });
});

describe("default edit row action", () => {
  const editForm = (access?: AccessRule) =>
    editScreen({ id: "app:screen:rent-edit", ...(access && { access }) });
  const declaredEdit: RowAction = { ...archive, id: "edit", label: "custom-edit" };
  const lists: [string, (rowActions?: RowAction[]) => ScreenDefinition][] = [
    ["entityList", (rowActions) => listScreen({ ...(rowActions && { rowActions }) })],
    [
      "projectionList with detailFor",
      (rowActions) => projectionList({ detailFor: "rent", ...(rowActions && { rowActions }) }),
    ],
  ];

  test.each(lists)("%s: opens the entity's edit screen for the row", async (_name, list) => {
    showScreen(list(), { data: RENTS, screens: [editForm()], roles: [] });
    expect((await table()).rowActions?.map(({ id, label }) => [id, label])).toEqual([
      ["edit", "Edit"],
    ]);
    await press("action-rent-42-edit");
    expect(browser.navigations).toEqual([
      { target: { screenId: "rent-edit", entityId: "rent-42" } },
    ]);
  });

  test.each(lists)("%s: a declared action with the id edit wins", async (_name, list) => {
    showScreen(list([declaredEdit]), { data: RENTS, screens: [editForm()], roles: [] });
    expect((await table()).rowActions?.map(({ label }) => label)).toEqual(["custom-edit"]);
  });

  const customDetail = { id: "rent-page", type: "custom", detailFor: "rent" } as ScreenDefinition;
  const toEdit = { kind: "navigate", id: "change", label: "Change", screen: "rent-edit" };
  const detailPage = (detailFor: string | undefined, sections: readonly object[] = []) =>
    ({
      id: "rent-page",
      type: "projectionDetail",
      query: "app:query:rent:detail",
      layout: { sections },
      ...(detailFor !== undefined && { detailFor }),
    }) as ScreenDefinition;

  test.each<[boolean, string[]]>([
    [false, []],
    [true, ["archive"]],
  ])(
    "a hidden row-click action leaves the Edit column out (further action: %p)",
    async (more, ids) => {
      const open = { kind: "navigate", id: "view", label: "View", screen: "rent-page" } as const;
      const rowActions = [{ ...open, rowClick: true, inMenu: false }, ...(more ? [archive] : [])];
      showScreen(listScreen({ rowActions }), {
        data: RENTS,
        screens: [editForm(), detailPage("rent")],
        roles: [],
      });
      await screen.findByTestId("row-rent-42");
      const shown = (await table()).rowActions?.filter((action) => action.id !== "view");
      expect(shown?.map(({ id }) => id)).toEqual(more ? ["edit", ...ids] : ids);
    },
  );

  test.each<[string, string | undefined, ScreenDefinition[], string[]]>([
    ["the row itself opens the edit form", "rent-edit", [], []],
    ["the row runs the app's own handler", undefined, [], ["edit"]],
    ["the row opens a page without a way to edit", "rent-page", [customDetail], ["edit"]],
    ["the row opens a detail page that offers the edit", "rent-page", [detailPage("rent")], []],
    [
      "a section of the detail page leads to the edit",
      "rent-page",
      [detailPage(undefined, [{ kind: "fields", fields: [], actions: [toEdit] }])],
      [],
    ],
    ["the detail page names no detailFor", "rent-page", [detailPage(undefined)], ["edit"]],
    [
      "the user may not open the detail page",
      "rent-page",
      [{ ...detailPage("rent"), access: { roles: ["admin"] } }],
      ["edit"],
    ],
  ])("Edit column when %s", async (_why, rowTargetScreenId, extra, expected) => {
    showScreen(listScreen(), {
      data: RENTS,
      screens: [editForm(), ...extra],
      roles: [],
      onRowClick: () => {},
      ...(rowTargetScreenId !== undefined && { rowTargetScreenId }),
    });
    await screen.findByTestId("row-rent-42");
    expect((await table()).rowActions?.map(({ id }) => id) ?? []).toEqual(expected);
  });

  test.each<[string, ScreenDefinition, ScreenDefinition[]]>([
    ["no edit screen exists", listScreen(), []],
    ["the user may not open it", listScreen(), [editForm({ roles: ["admin"] })]],
    ["a projectionList names no detailFor", projectionList(), [editForm()]],
    [
      "the user may not open it from a projectionList",
      projectionList({ detailFor: "rent" }),
      [editForm({ roles: ["admin"] })],
    ],
  ])("there is none when %s", async (_why, list, screens) => {
    showScreen(list, { data: RENTS, screens, roles: [] });
    await screen.findByTestId("row-rent-42");
    expect((await table()).rowActions ?? []).toEqual([]);
  });
});

// entityList and projectionList each have their own reload path.
describe("a writeHandler action reloads the rows", () => {
  const sync = { ...archive, id: "sync", handler: "app:write:rent:sync" };
  const SYNC_BUTTON = "render-list-toolbar-action-sync";
  test.each<[string, ScreenDefinition, string]>([
    ["entityList row", listScreen({ rowActions: [archive] }), "action-rent-42-archive"],
    ["projectionList row", projectionList({ rowActions: [archive] }), "action-rent-42-archive"],
    ["entityList toolbar", listScreen({ toolbarActions: [sync] }), SYNC_BUTTON],
  ])("%s: a successful write loads them exactly once more", async (_name, definition, button) => {
    const view = showScreen(definition, { data: RENTS });
    await screen.findByTestId("row-rent-42");
    const loads = view.queries.length;
    await press(button);
    await waitFor(() => expect(view.queries).toHaveLength(loads + 1));
    await settle();
    expect(view.queries).toHaveLength(loads + 1);
  });

  test("a failed write does not", async () => {
    const view = showScreen(listScreen({ rowActions: [archive] }), {
      data: RENTS,
      server: { write: () => failedWrite },
    });
    const action = await rowAction("archive");
    const loads = view.queries.length;
    await act(async () => {
      await expect(action.onTrigger({ id: "rent-42", values: {} })).rejects.toThrow();
    });
    await settle();
    expect(view.queries).toHaveLength(loads);
  });
});
