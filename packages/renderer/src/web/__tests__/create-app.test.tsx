import { describe, expect, mock, spyOn, test } from "bun:test";
import type {
  EntityListScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { PropsWithChildren, ReactNode } from "react";
import type { ColumnRendererProps, ContentEditorProps, FeatureSchema } from "../../index.ts";
import { useContentEditor, useNav, useNavigateWithInitialValues } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { type CreateKumikoAppOptions, createKumikoApp } from "../app/create-app.tsx";
import {
  adminOnly,
  mountRoot,
  openApp,
  openUrl,
  rowsDispatcher,
  startApp,
  stopApp,
  stopAppAfterEach,
  taskEdit,
  taskFeature,
  taskList,
  tasks,
} from "./_app-boot-stage.tsx";
import { entityWith } from "./_render-edit-stage.tsx";
import { click, createMockDispatcher, inputOf, screen, waitFor } from "./test-utils.tsx";

stopAppAfterEach();

const editForm = () => screen.findByTestId("render-edit-form");
const emptyList = () => screen.findByTestId("render-list-table-empty");

function RouteProbe({ children }: PropsWithChildren): ReactNode {
  return (
    <div>
      <span data-testid="probe-route">{useNav().route?.screenId ?? "none"}</span>
      {children}
    </div>
  );
}
function PrefillShell({ children }: PropsWithChildren): ReactNode {
  const open = useNavigateWithInitialValues();
  return (
    <div>
      <button type="button" onClick={() => open({ screenId: "quick-add" }, { title: "X" })}>
        Open prefilled
      </button>
      {children}
    </div>
  );
}

describe("where the app mounts", () => {
  test("into #root, on the first screen", async () => {
    await openApp({ schema: tasks });
    await editForm();
    expect(screen.queryByTestId("field-title")).not.toBeNull();
  });

  test("rootId: into that element and no other", async () => {
    mountRoot("custom-root");
    await startApp(() =>
      createKumikoApp({ schema: tasks, rootId: "custom-root", dispatcher: rowsDispatcher() }),
    );
    expect(document.getElementById("custom-root")?.contains(await editForm())).toBe(true);
    expect(document.getElementById("root")).toBeNull();
  });

  test("a missing #root throws with a helpful message", () => {
    expect(() => createKumikoApp({ schema: tasks })).toThrow(/#root not found/);
  });

  test.each([
    ["no screen at all", taskFeature("tasks", [])],
    ["only access-restricted screens", taskFeature("user", [{ ...taskEdit, access: adminOnly }])],
  ])("%s throws: nothing to render", (_name, schema) => {
    mountRoot();
    expect(() => createKumikoApp({ schema })).toThrow(/no screens/);
  });

  test("screenWidth reaches the form shell; without it max-w-4xl stays", async () => {
    // fillHeight: false keeps the card layout, whose shell is FormScreenShell.
    const schema = taskFeature("tasks", [{ ...taskEdit, fillHeight: false }]);
    const shellClasses = async () => (await editForm()).firstElementChild?.className;
    await openApp({ schema, screenWidth: "full" });
    expect(await shellClasses()).toContain("max-w-full");
    expect(await shellClasses()).not.toContain("max-w-4xl");
    stopApp();

    await openApp({ schema });
    expect(await shellClasses()).toContain("max-w-4xl");
  });
});

describe("which screen the root URL shows", () => {
  const signedIn = {
    openToAll: { reason: "test handler callable by any signed-in test user" },
  };
  const restricted = (landing: ScreenDefinition) =>
    taskFeature("user", [{ ...landing, id: "restricted", access: adminOnly }]);
  // Landing on a restricted screen would show an access-denied banner.
  const openList = taskFeature("tasks", [{ ...taskList, access: signedIn }]);
  const alpha = taskFeature("alpha", [{ ...taskEdit, id: "settings" }]);
  const beta = taskFeature("beta", [{ ...taskList, id: "settings" }]);

  test.each<[string, Partial<CreateKumikoAppOptions>, () => Promise<HTMLElement>, string]>([
    ["screenQn names it", { screenQn: "tasks:screen:task-list" }, emptyList, "render-edit-form"],
    [
      "screenQn names one of two equal short ids",
      { schema: { features: [alpha, beta] }, screenQn: "beta:screen:settings" },
      emptyList,
      "render-edit-form",
    ],
    [
      "the first screen is restricted",
      { schema: { features: [restricted(taskList), tasks] } },
      editForm,
      "render-list-table-empty",
    ],
    [
      "an openToAll screen counts as accessible",
      { schema: { features: [restricted(taskEdit), openList] } },
      emptyList,
      "render-edit-form",
    ],
    [
      "a navAdapter names it",
      { navAdapter: () => createStubNav({ route: { screenId: "task-list" } }) },
      emptyList,
      "render-edit-form",
    ],
  ])("%s", async (_name, options, shown, absent) => {
    await openApp({ schema: tasks, ...options });
    await shown();
    expect(screen.queryByTestId(absent)).toBeNull();
  });

  test("the shell sees the fallback screen as nav.route", async () => {
    const screenQn = "tasks:screen:task-list";
    const navAdapter = () => createStubNav();
    await openApp({ schema: tasks, screenQn, navAdapter, shell: RouteProbe });
    await emptyList();
    expect(screen.getByTestId("probe-route").textContent).toBe("task-list");
  });

  // Per-role projected schemas can omit a screen a stale deep link still points at.
  test("a screenQn that is absent from the schema shows the unavailable state", async () => {
    await openApp({ schema: tasks, screenQn: "tasks:screen:does-not-exist" });
    await screen.findByTestId("kumiko-screen-not-found");
    expect(screen.queryByText(/does-not-exist/)).toBeNull();
  });

  test("a route to an unknown screen shows the unavailable state; home goes to landing", async () => {
    const navigate = mock((_target: unknown) => {});
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const nav = createStubNav({ route: { screenId: "releases" }, navigate });
    await openApp({ schema: tasks, navAdapter: () => nav });
    await screen.findByTestId("kumiko-screen-not-found");
    expect(screen.queryByText(/Screen not found|tasks:screen:releases/)).toBeNull();
    const warnings = warn.mock.calls.map(([text]) => String(text)).join("\n");
    expect(warnings).toContain('screen "releases" is not in the schema');
    expect(warnings).not.toContain("tasks:screen:releases");
    await click(screen.getByTestId("kumiko-screen-not-found-home"));
    expect(navigate).toHaveBeenCalledWith({ screenId: "task-edit" });
  });
});

function DocumentEditor({ value }: ContentEditorProps): ReactNode {
  return <div data-testid="document-editor">{value}</div>;
}
function EditorProbe(): ReactNode {
  const Editor = useContentEditor("document");
  return <Editor id="probe" value="hello" onChange={() => {}} variables={[]} readOnly={false} />;
}
const DeliveryLog = () => <span data-testid="delivery-log-mounted" />;
const TaskDetail = () => <span data-testid="task-detail-mounted" />;
const firstSwatch = () => <span data-testid="swatch-first" />;
function Swatch({ value, column }: ColumnRendererProps): ReactNode {
  return <span data-testid="swatch">{`${column.field}=${value}`}</span>;
}

describe("clientFeatures", () => {
  const custom = (id: string, component: string, extra = {}): ScreenDefinition => ({
    id,
    type: "custom",
    renderer: { react: { __component: component } },
    ...extra,
  });
  const deliveryLog = custom("delivery-log", "DeliveryLog");
  const deliveryPlugin = { name: "delivery", components: { "delivery-log": DeliveryLog } };

  // Such a screen is reachable by URL even without the client plugin, so boot has to say so once.
  test.each([
    ["without a registered component is reported", deliveryLog, [], 1],
    ["with a registered component is not", deliveryLog, [deliveryPlugin], 0],
    ["that is dormant is not", { ...deliveryLog, access: adminOnly, dormant: true }, [], 0],
  ])("boot: a custom screen %s", async (_name, definition, clientFeatures, reports) => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const screenQn = "delivery:screen:delivery-log";
    await openApp({ schema: taskFeature("delivery", [definition]), screenQn, clientFeatures });
    const reported = error.mock.calls.filter(([text]) =>
      String(text).includes("delivery:delivery-log"),
    );
    expect(reported).toHaveLength(reports);
    expect(screen.queryAllByTestId("delivery-log-mounted")).toHaveLength(clientFeatures.length);
  });

  function openColors(clientFeatures: CreateKumikoAppOptions["clientFeatures"]) {
    const colorList: EntityListScreenDefinition = {
      ...taskList,
      columns: ["title", { field: "color", renderer: { react: { __component: "Swatch" } } }],
    };
    const task = entityWith({ title: { type: "text" }, color: { type: "text" } });
    return openApp({
      schema: taskFeature("tasks", [colorList], { entities: { task } }),
      dispatcher: rowsDispatcher([{ id: "r1", title: "Alpha", color: "#a1b2c3" }]),
      clientFeatures,
    });
  }

  test("a column renderer gets the value and the column", async () => {
    await openColors([{ name: "tasks", columnRenderers: { Swatch } }]);
    expect((await screen.findByTestId("swatch")).textContent).toBe("color=#a1b2c3");
  });

  // Guards the intentional override against a refactor to "first wins".
  test("a column renderer registered twice warns, and the last one wins", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    await openColors([
      { name: "first", columnRenderers: { Swatch: firstSwatch } },
      { name: "second", columnRenderers: { Swatch } },
    ]);
    await screen.findByTestId("swatch");
    expect(screen.queryByTestId("swatch-first")).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('columnRenderer "Swatch" defined by multiple clientFeatures'),
    );
  });

  test("content editors reach useContentEditor", async () => {
    await openApp({
      schema: taskFeature("tasks", [custom("editor-probe", "EditorProbe")]),
      clientFeatures: [
        {
          name: "tasks",
          components: { "editor-probe": EditorProbe },
          contentEditors: { document: DocumentEditor },
        },
      ],
    });
    expect((await screen.findByTestId("document-editor")).textContent).toBe("hello");
  });

  // A schema with translations but no web/i18n.ts used to show the raw key, and an app must stay
  // able to customize a bundled feature's label.
  const label = "tasks:nav.caps";
  test.each([
    ["schema translations resolve labels without any client feature", [], "Caps"],
    [
      "client translations override the schema's for the same key",
      [{ name: "override", translations: { en: { [label]: "Quota" } } }],
      "Quota",
    ],
  ])("%s", async (_name, clientFeatures, shown) => {
    const query = "tasks:query:stat";
    const panel = { kind: "stat" as const, id: "caps", label, query, valueField: "value" };
    await openApp({
      schema: taskFeature("tasks", [{ id: "overview", type: "dashboard", panels: [panel] }], {
        translations: { [label]: { de: "Limits", en: "Caps" } },
      }),
      dispatcher: createMockDispatcher({
        query: async () => ({ isSuccess: true, data: { value: "3" } }),
      }),
      clientFeatures,
    });
    await screen.findByText(shown);
    expect(screen.queryAllByText(/^(tasks:nav\.caps|Caps|Quota|Limits)$/)).toHaveLength(1);
  });
});

test("initial values offered from the shell reach the form of the routed screen", async () => {
  const quickAdd: ScreenDefinition = {
    id: "quick-add",
    type: "actionForm",
    handler: "tasks:write:task:quick-add",
    fields: { title: { type: "text", required: true } },
    layout: { sections: [{ title: "Basics", fields: ["title"] }] },
  };
  openUrl("/task-list");
  await openApp({ schema: taskFeature("tasks", [taskList, quickAdd]), shell: PrefillShell });
  await emptyList();
  await click(screen.getByText("Open prefilled"));
  await screen.findByTestId("field-title");
  expect(inputOf("title").value).toBe("X");
});

// A `detailFor` screen is the record: it wins over both older row-click defaults. A list without a
// reachable click target must not look clickable either.
describe("default row click", () => {
  const detail: ScreenDefinition = {
    id: "task-detail",
    type: "custom",
    detailFor: "task",
    renderer: { react: { __component: "TaskDetail" } },
  };
  const onRowClick = () => {
    throw new Error("onRowClick must not fire when a detailFor screen resolves");
  };
  const toDetail = "/task-detail/r1?returnTo=task-list";

  test.each<[string, FeatureSchema["screens"], Partial<CreateKumikoAppOptions>, string, boolean]>([
    ["detailFor wins over entityEdit", [taskEdit, taskList, detail], {}, toDetail, true],
    ["detailFor wins over onRowClick", [taskList, detail], { onRowClick }, toDetail, true],
    [
      "without it entityEdit opens",
      [taskEdit, taskList],
      {},
      "/task-edit/r1?returnTo=task-list",
      true,
    ],
    ["with neither the row is inert", [taskList], {}, "/task-list", false],
  ])("%s", async (_name, screens, options, target, clickable) => {
    openUrl("/task-list");
    await openApp({
      schema: taskFeature("tasks", screens),
      dispatcher: rowsDispatcher([{ id: "r1", title: "Alpha" }]),
      screenQn: "tasks:screen:task-list",
      clientFeatures: [{ name: "tasks", components: { "task-detail": TaskDetail } }],
      ...options,
    });
    const row = await screen.findByTestId("row-r1");
    expect(row.classList.contains("cursor-pointer")).toBe(clickable);
    await click(row);
    await waitFor(() => expect(window.location.href).toEndWith(target));
    expect(screen.queryByTestId("task-detail-mounted") !== null).toBe(target === toDetail);
  });
});
