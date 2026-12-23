import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { NavTarget } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, UserRolesProvider } from "../../index.ts";
import { clickSubmitOnceEnabled, schema } from "./_kumiko-screen-helpers.tsx";
import {
  fireEvent,
  type MockQueryHandler,
  type MountScreenOptions,
  makeDispatcher,
  mountScreen,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

type Rows = readonly Record<string, unknown>[];

function recordingList(rows: Rows = []) {
  const queries: { type: string; payload: unknown }[] = [];
  const query: MockQueryHandler = async (type: string, payload: unknown) => {
    queries.push({ type, payload });
    return { isSuccess: true, data: { rows, nextCursor: null } };
  };
  return { queries, query };
}

const loaded = () =>
  waitFor(() => expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull());

const inputOf = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;

const taskList = (extra: Partial<EntityListScreenDefinition> = {}): EntityListScreenDefinition => ({
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
  ...extra,
});

async function mountTasks(
  definition: EntityListScreenDefinition,
  others: ActionFormScreenDefinition[] = [],
  options: MountScreenOptions = {},
) {
  const feature = { ...schema, screens: others };
  mountScreen(definition, { feature, appFeatures: [], ...options });
  await loaded();
}

// Opens the drawer, fills the note, submits, and waits until the drawer closed and the
// list was queried again.
async function submitNoteInDrawer(button: string, queries: unknown[]) {
  await userEvent.setup().click(screen.getByTestId(button));
  screen.getByTestId("render-edit-form");
  const queriesBeforeSubmit = queries.length;
  fireEvent.change(inputOf("note"), { target: { value: "hello" } });
  await clickSubmitOnceEnabled();
  return async () => {
    await waitFor(() => expect(screen.queryByTestId("render-edit-form")).toBeNull());
    await waitFor(() => expect(queries.length).toBeGreaterThan(queriesBeforeSubmit));
  };
}

function recordingWrites() {
  const writes: { type: string; payload: unknown }[] = [];
  const write = async (type: string, payload: unknown) => {
    writes.push({ type, payload });
    return { isSuccess: true as const, data: {} };
  };
  return { writes, write };
}

describe("KumikoScreen", () => {
  // A drawer toolbarAction mounts the referenced actionForm (ActionFormBody) in the Drawer
  // instead of navigating, so it goes through the same RenderEdit path.
  describe("entityList toolbarActions drawer-kind", () => {
    const noteForm: ActionFormScreenDefinition = {
      id: "task-note",
      type: "actionForm",
      handler: "tasks:write:task:note",
      fields: { note: { type: "text", required: true } },
      layout: { sections: [{ fields: ["note"] }] },
    };
    const withDrawer = taskList({
      toolbarActions: [
        { kind: "drawer", id: "add-note", label: "actions.addNote", screen: "task-note" },
      ],
    });
    const rows = [{ id: "r1", title: "x", count: 0, done: false }];
    const addNote = "render-list-toolbar-action-add-note";

    test("Click opens the Drawer with the referenced actionForm's fields", async () => {
      await mountTasks(withDrawer, [noteForm], { server: { query: recordingList(rows).query } });
      expect(screen.queryByTestId("field-note")).toBeNull();

      await userEvent.setup().click(screen.getByTestId(addNote));
      screen.getByTestId("render-edit-form");
      screen.getByTestId("field-note");
    });

    test("Successful submit calls the actionForm's handler, closes the Drawer, and reloads the list", async () => {
      const { queries, query } = recordingList();
      const { writes, write } = recordingWrites();
      await mountTasks(withDrawer, [noteForm], { server: { query, write } });

      const expectClosedAndReloaded = await submitNoteInDrawer(addNote, queries);

      await waitFor(() => expect(writes.length).toBe(1));
      expect(writes[0]?.type).toBe("tasks:write:task:note");
      await expectClosedAndReloaded();
    });

    // Like kind:"navigate": access is enforced when the target renders, not by hiding the button.
    test("User without access to the target screen: button still triggers, but sees Access denied instead of the form", async () => {
      const restricted = { ...noteForm, access: { roles: ["Admin"] } };
      render(
        <DispatcherProvider dispatcher={makeDispatcher({ query: recordingList(rows).query })}>
          <UserRolesProvider roles={["Viewer"]}>
            <KumikoScreen
              schema={{ ...schema, screens: [withDrawer, restricted] }}
              qn="tasks:screen:task-list"
            />
          </UserRolesProvider>
        </DispatcherProvider>,
      );
      await loaded();

      await userEvent.setup().click(screen.getByTestId(addNote));

      screen.getByTestId("kumiko-toolbar-drawer-access-denied");
      expect(screen.queryByTestId("field-note")).toBeNull();
    });
  });

  // Row-level pendant of the toolbar drawer: same DrawerHost, plus a row-derived prefill.
  describe("entityList rowActions drawer-kind", () => {
    const noteForm: ActionFormScreenDefinition = {
      id: "task-note-drawer",
      type: "actionForm",
      handler: "tasks:write:task:note",
      fields: {
        title: { type: "text" },
        note: { type: "text", required: true },
        secret: { type: "text", sensitive: true },
      },
      layout: { sections: [{ fields: ["title", "note", "secret"] }] },
    };
    const rows = [{ id: "r1", title: "Alpha", count: 1, done: false, secret: "topsecret" }];
    type Params = Extract<
      NonNullable<EntityListScreenDefinition["rowActions"]>[number],
      { kind: "drawer" }
    >["params"];
    // One rowAction per test keeps inline buttons (more than 2 collapse into a kebab).
    const withRowDrawer = (id: string, label: string, params: Params) =>
      taskList({
        rowActions: [{ kind: "drawer", id, label, screen: "task-note-drawer", params }],
      });

    test.each<[string, string, string, Params, string, string]>([
      [
        "Click opens the Drawer with the row's value prefilled via `pick`",
        "add-note",
        "actions.addNote",
        { pick: ["title"] },
        "title",
        "Alpha",
      ],
      [
        "Click opens the Drawer with the row's value prefilled via `map`",
        "add-note-mapped",
        "actions.addNoteMapped",
        { map: { note: "title" } },
        "note",
        "Alpha",
      ],
      // The `sensitive` gate of mergeSearchParamsIntoInitial on the drawer's override path.
      [
        "A sensitive field named by `params` is not prefilled",
        "reveal",
        "actions.reveal",
        { pick: ["secret"] },
        "secret",
        "",
      ],
    ])("%s", async (_name, id, label, params, field, expected) => {
      await mountTasks(withRowDrawer(id, label, params), [noteForm], {
        server: { query: recordingList(rows).query },
      });
      expect(screen.queryByTestId(`field-${field}`)).toBeNull();

      await userEvent.setup().click(screen.getByTestId(`row-r1-action-${id}`));
      screen.getByTestId("render-edit-form");
      expect(inputOf(field).value).toBe(expected);
    });

    test("Successful submit dispatches the handler, closes the Drawer without navigating, and reloads the list", async () => {
      const { queries, query } = recordingList(rows);
      const { writes, write } = recordingWrites();
      const navigated: NavTarget[] = [];
      await mountTasks(
        withRowDrawer("add-note", "actions.addNote", { pick: ["title"] }),
        [noteForm],
        {
          nav: {
            route: { screenId: "task-list" },
            navigate: (target) => navigated.push(target),
          },
          server: { query, write },
        },
      );

      const expectClosedAndReloaded = await submitNoteInDrawer("row-r1-action-add-note", queries);

      await waitFor(() => expect(writes.length).toBe(1));
      expect(writes[0]?.type).toBe("tasks:write:task:note");
      await expectClosedAndReloaded();
      expect(navigated).toEqual([]);
    });
  });

  async function firstListQuery(
    definition: EntityListScreenDefinition,
    options: MountScreenOptions = {},
  ) {
    const { queries, query } = recordingList();
    const feature = { ...schema, screens: [] };
    mountScreen(definition, { feature, appFeatures: [], server: { query }, ...options });
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    return queries[0];
  }

  // Several buckets ("scheduled" / "active" / "done") share one query handler.
  test("entityList screen-filter: schema.filter is included in the query payload", async () => {
    const filter = { field: "status", op: "eq" as const, value: "scheduled" };
    const call = await firstListQuery(taskList({ filter }));

    expect(call?.type).toBe("tasks:query:task:list");
    expect(call?.payload).toHaveProperty("filter", filter);
  });

  // `id` is a base column, not in entity.fields; it was silently dropped before, so a
  // header-slot control (TagFilter) could not narrow a list to a set of row ids.
  test("entityList faceted id-filter → payload.filters carries an op:'in' id-set", async () => {
    // useListUrlState reads `<screenId>.f.<field>` (comma-joined) from nav.
    const call = await firstListQuery(taskList(), {
      nav: {
        hrefFor: (target) => ("screenId" in target ? `/${target.screenId}` : ""),
        searchParams: { "task-list.f.id": "r1,r2" },
      },
    });

    expect(call?.payload).toHaveProperty("filters", [
      { field: "id", op: "in", value: ["r1", "r2"] },
    ]);
  });

  // A `filter: undefined` would be rejected by Zod strict as 400.
  test("entityList without screen.filter: queryPayload has no filter field", async () => {
    const call = await firstListQuery(taskList());
    expect(call?.payload).toBeDefined();
    expect(call?.payload).not.toHaveProperty("filter");
  });

  test("entityList rowActions visible-filter: hidden action does not appear in the DOM", async () => {
    const rows = [
      { id: "r1", title: "Open", status: "scheduled", count: 0, done: false },
      { id: "r2", title: "Done", status: "completed", count: 0, done: true },
    ];
    await mountTasks(
      taskList({
        rowActions: [
          {
            id: "start",
            label: "actions.start",
            handler: "tasks:write:task:start",
            visible: { field: "status", eq: "scheduled" },
          },
        ],
      }),
      [],
      { data: { rows, nextCursor: null } },
    );

    expect(screen.queryByTestId("row-r1-action-start")).not.toBeNull();
    expect(screen.queryByTestId("row-r2-action-start")).toBeNull();
  });
});

describe("KumikoScreen: entityList cell rendering", () => {
  const orderEntity = {
    fields: {
      title: { type: "text", required: true },
      status: { type: "select", options: ["active", "unmapped-value", "constructor"] },
    },
  } as unknown as EntityDefinition;

  const orderList = (
    id: string,
    extra: Partial<EntityListScreenDefinition>,
  ): EntityListScreenDefinition => ({
    id,
    type: "entityList",
    entity: "order",
    columns: ["title"],
    ...extra,
  });
  const statusList = orderList("order-list", { columns: ["title", "status"] });

  async function renderOrderList(
    definition: EntityListScreenDefinition | ProjectionListScreenDefinition,
    row: Record<string, unknown> = {},
  ) {
    mountScreen(definition, {
      feature: { featureName: "orders", entities: { order: orderEntity } },
      appFeatures: [],
      data: { rows: [{ id: "r1", title: "First", ...row }], nextCursor: null },
    });
    await loaded();
  }

  const statusBadge = () => screen.getByTestId("cell-r1-status").firstElementChild;

  test("a known status value renders a toned badge, not the muted default", async () => {
    await renderOrderList(statusList, { status: "active" });

    expect(statusBadge()?.className).toContain("text-status-ok");
    expect(statusBadge()?.className).not.toContain("text-muted-foreground");
    expect(statusBadge()?.textContent).toBe("Active");
  });

  test.each([
    ["an unmapped select value keeps the neutral pill", "unmapped-value"],
    ["an Object.prototype key is not mistaken for a tone", "constructor"],
  ])("%s", async (_name, status) => {
    await renderOrderList(statusList, { status });

    expect(statusBadge()?.className).toContain("text-muted-foreground");
    expect(statusBadge()?.className).not.toContain("text-status-ok");
  });

  const orderActions = (ids: readonly string[]) =>
    ids.map((id) => ({
      id,
      label: `${id.charAt(0).toUpperCase()}${id.slice(1)}`,
      handler: `orders:write:order:${id}`,
    }));
  const three = ["publish", "archive", "duplicate"];
  // projectionList reaches the same RenderList/DataTable path.
  const projectionList: ProjectionListScreenDefinition = {
    id: "order-projection-actions",
    type: "projectionList",
    query: "orders:query:order:list",
    columns: [{ field: "title", label: "Title" }],
    rowActions: orderActions(three).map((action) => ({ kind: "writeHandler", ...action })),
  };

  // No action is id:"edit", so the primary+kebab split (bedienkonzept L3/L4) falls back to the
  // first declared one. "review" has no icon in ACTION_ICON_BY_ID: the split must not need one.
  test.each<[string, EntityListScreenDefinition | ProjectionListScreenDefinition, string[]]>([
    [
      'three row actions, none id:"edit" → the first is the primary text button, the rest sit in the kebab (bedienkonzept L3/L4)',
      orderList("order-list-actions", { rowActions: orderActions(three) }),
      ["archive", "duplicate"],
    ],
    [
      "projectionList row actions split the same way (bedienkonzept L3/L4)",
      projectionList,
      ["archive", "duplicate"],
    ],
    [
      "a row-action group with an icon-less member still gets the primary+kebab split (bedienkonzept L3/L4)",
      orderList("order-list-mixed", {
        rowActions: orderActions(["publish", "archive", "review"]),
      }),
      ["archive", "review"],
    ],
  ])("%s", async (_name, definition, inKebab) => {
    await renderOrderList(definition);

    expect(screen.getByTestId("row-r1-action-publish").textContent).toBe("Publish");
    for (const id of inKebab) expect(screen.queryByTestId(`row-r1-action-${id}`)).toBeNull();
    expect(screen.queryByTestId("row-r1-actions-menu")).not.toBeNull();
  });
});
