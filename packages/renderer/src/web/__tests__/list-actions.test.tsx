// Actions of a whole list screen that depend on something outside the row: a form for the
// selection, a file download, a gate query and the usage cap of the create button.

import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ListBulkAction,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { TextFileSaverProvider } from "../../index.ts";
import { ToastProvider } from "../primitives/toast.tsx";
import {
  alpha,
  editScreen,
  failure,
  liveEvents,
  mountTasks,
  press,
  type TaskOptions,
  taskList,
} from "./_kumiko-screen-helpers.tsx";
import { type Answer, act, click, mountScreen, screen, typeInto, waitFor } from "./test-utils.tsx";

const items: ProjectionListScreenDefinition = {
  id: "items",
  type: "projectionList",
  query: "app:query:item:list",
  columns: [{ field: "name" }],
};

const page = (...rows: readonly unknown[]) => ({ rows, nextCursor: null });

describe("bulk action that opens a form", () => {
  const swapForm: ActionFormScreenDefinition = {
    id: "swap-company",
    type: "actionForm",
    handler: "app:write:swap-company",
    fields: {
      propertyIds: { type: "multiSelect", options: [], display: "count" },
      company: { type: "text", required: true },
    },
    layout: { sections: [{ fields: ["propertyIds", "company"] }] },
  };

  async function openList(extra: Partial<Extract<ListBulkAction, { screen: string }>> = {}) {
    const writes: { type: string; payload: unknown }[] = [];
    const swap = { id: "swap", label: "Swap", screen: "swap-company", idsField: "propertyIds" };
    const view = mountScreen(
      { ...items, bulkActions: [{ ...swap, ...extra }] },
      {
        feature: { screens: [swapForm] },
        answers: {
          "app:query:item:list": [
            { id: "p1", name: "Elm Street 1" },
            { id: "p2", name: "Elm Street 2" },
            { id: "p3", name: "Oak Avenue 9" },
          ],
        },
        server: {
          write: async (type, payload) => {
            writes.push({ type, payload });
            return { isSuccess: true, data: {} };
          },
        },
      },
    );
    await screen.findByTestId("row-p1");
    const toForm = async () => {
      await press("bulk-action-swap");
      view.update({ qn: "app:screen:swap-company" });
      return (await screen.findByTestId("kumiko-edit-propertyIds-count")).textContent;
    };
    return { ...view, writes, toForm };
  }

  test("the form gets the ids of the selected rows and submits them once", async () => {
    const { writes, toForm } = await openList();
    await press("row-p1-select");
    await press("row-p3-select");
    expect(await toForm()).toBe("2 selected");
    typeInto("company", "Acme Facility");
    await press("render-edit-submit");
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes).toEqual([
      {
        type: "app:write:swap-company",
        payload: { propertyIds: ["p1", "p3"], company: "Acme Facility" },
      },
    ]);
  });

  test("visible passes on only matching rows and hides the button without a match", async () => {
    const { toForm } = await openList({ visible: { field: "name", ne: "Oak Avenue 9" } });
    await press("row-p3-select");
    expect(screen.queryByTestId("bulk-action-swap")).toBeNull();
    await press("row-p1-select");
    await press("row-p2-select");
    expect(await toForm()).toBe("2 selected");
  });

  test("a qualified screen id navigates with the short id the URL carries", async () => {
    const { navigated } = await openList({ screen: "app:screen:swap-company" });
    await press("row-p1-select");
    await press("bulk-action-swap");
    expect(navigated).toEqual([{ screenId: "swap-company" }]);
  });
});

describe("download row action", () => {
  const DOWNLOAD = "app:query:item:download";

  async function download(url: string) {
    const downloads: [string, string][] = [];
    const fetchFile = {
      kind: "download",
      id: "fetch",
      label: "Download",
      query: DOWNLOAD,
    } as const;
    const view = mountScreen(
      { ...items, rowActions: [{ ...fetchFile, display: "button" }] },
      {
        data: { rows: [{ id: "m1", name: "Interview" }] },
        answers: { [DOWNLOAD]: { fileName: "interview.mp4", url } },
        frame: (list) => (
          <TextFileSaverProvider
            saver={() => {}}
            urlDownloader={(fileName, fileUrl) => downloads.push([fileName, fileUrl])}
          >
            <ToastProvider>{list}</ToastProvider>
          </TextFileSaverProvider>
        ),
      },
    );
    await screen.findByTestId("row-m1");
    await press("row-m1-action-fetch");
    return { ...view, downloads };
  }

  test("a click sends the row id as ids and hands the file to the downloader", async () => {
    const { queries, downloads } = await download("https://files.example/interview.mp4");
    await waitFor(() =>
      expect(downloads).toEqual([["interview.mp4", "https://files.example/interview.mp4"]]),
    );
    expect(queries).toContainEqual({ type: DOWNLOAD, payload: { ids: ["m1"] } });
  });

  test("an answer without a usable url shows an error toast and downloads nothing", async () => {
    const { downloads } = await download("javascript:alert(1)");
    const failed = await screen.findByText(/^The download failed/);
    expect(failed.textContent).toBe("The download failed. Please try again.");
    expect(downloads).toEqual([]);
  });
});

describe("toolbar actions with visibleWhen", () => {
  const GATE = "app:query:quota:status";
  const gated = { visibleWhen: { query: GATE, field: "canCreate", eq: true } };
  const action = (id: string) =>
    ({ kind: "writeHandler", id, label: id, handler: `app:write:item:${id}` }) as const;
  const gatedList: ProjectionListScreenDefinition = {
    ...items,
    toolbarActions: [
      { ...action("import"), ...gated },
      { ...action("bulk-import"), ...gated },
      action("export"),
    ],
  };
  const shown = () =>
    screen.queryAllByTestId(/^render-list-toolbar-action-/).map((button) => button.textContent);

  async function openGated(first: Answer) {
    let gate = first;
    const { frame, emit } = liveEvents();
    const { queries } = mountScreen(gatedList, {
      answers: {
        "app:query:item:list": [{ id: "r1", name: "ROW ONE" }],
        [GATE]: () => gate,
      },
      frame,
    });
    const asked = () => queries.filter(({ type }) => type === GATE).length;
    await waitFor(() => expect(shown()).toContain("export"));
    await waitFor(() => expect(asked()).toBe(1));
    const setGate = (next: Answer) => {
      gate = next;
      return act(async () => emit("quota"));
    };
    return { asked, setGate };
  }

  test("a live change of the gate flips the gated buttons, asked once for both", async () => {
    const { asked, setGate } = await openGated({ canCreate: true });
    await waitFor(() => expect(shown()).toEqual(["import", "bulk-import", "export"]));
    expect(asked()).toBe(1);
    await setGate({ canCreate: false });
    await waitFor(() => expect(shown()).toEqual(["export"]));
    await setGate({ canCreate: true });
    await waitFor(() => expect(shown()).toEqual(["import", "bulk-import", "export"]));
  });

  test.each<[string, Answer]>([
    ["does not match", { canCreate: false }],
    ["fails", failure()],
  ])("a gate that %s hides only the gated buttons", async (_name, gate) => {
    await openGated(gate);
    await act(async () => {});
    expect(shown()).toEqual(["export"]);
  });
});

describe("createCap", () => {
  const USAGE = "cap-overview:query:caps:usage";
  type Usage = { readonly used: number; readonly limit: number | null };
  const usageRow = (usage: Usage) => [{ id: "tasks", ...usage }];
  const full = usageRow({ used: 3, limit: 3 });
  const createButton = () => screen.getByTestId<HTMLButtonElement>("render-list-create");

  /** A list capped by `tasks`; its usage query gives these answers in turn. */
  function openCapped([first, ...later]: readonly Answer[], options: TaskOptions = {}) {
    let usage = first;
    const rowActions = [
      { kind: "writeHandler", id: "del", label: "Delete", handler: "tasks:write:task:delete" },
    ] as const;
    return mountTasks(taskList({ createCap: "tasks", rowActions }), {
      screens: [editScreen],
      data: page(alpha),
      answers: {
        [USAGE]: () => {
          const answer = usage;
          usage = later.shift() ?? usage;
          return answer;
        },
      },
      ...options,
    });
  }

  test("at the limit both create buttons of an empty list are disabled, with the reason", async () => {
    openCapped([full], { data: page() });
    const inEmptyState = await screen.findByTestId("render-list-empty-create");
    await waitFor(() => expect(createButton().disabled).toBe(true));
    expect(inEmptyState.hasAttribute("disabled")).toBe(true);
    const reason = document.getElementById(createButton().getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toBe("Limit reached");
  });

  test.each<[string, Usage]>([
    ["below the limit", { used: 2, limit: 3 }],
    ["with an unlimited cap", { used: 5, limit: null }],
  ])("%s the button stays enabled", async (_name, usage) => {
    const { queries } = openCapped([usageRow(usage)]);
    await screen.findByTestId("row-r1");
    await waitFor(() => expect(queries.map(({ type }) => type)).toContain(USAGE));
    await act(async () => {});
    expect(createButton().disabled).toBe(false);
  });

  test("without createCap nothing is asked and the button is enabled", async () => {
    const { queries } = mountTasks(taskList(), {
      screens: [editScreen],
      data: page(alpha),
      answers: { [USAGE]: full },
    });
    await screen.findByTestId("row-r1");
    expect(queries.map(({ type }) => type)).not.toContain(USAGE);
    expect(createButton().disabled).toBe(false);
  });

  test("a row write reloads the usage and frees the button", async () => {
    const { writes } = openCapped([full, usageRow({ used: 2, limit: 3 })]);
    await waitFor(() => expect(createButton().disabled).toBe(true));
    await click(await screen.findByTestId("row-r1-actions-menu"));
    await press("row-r1-action-del");
    await waitFor(() => expect(createButton().disabled).toBe(false));
    expect(writes.map(({ type }) => type)).toEqual(["tasks:write:task:delete"]);
  });

  // A failed reload must not keep the last full answer.
  test.each<[string, Answer]>([
    ["with room", usageRow({ used: 2, limit: 3 })],
    ["with an error", failure({ code: "forbidden", httpStatus: 403 })],
  ])("a live event reloads the usage; an answer %s frees the button", async (_name, reloaded) => {
    const { frame, emit } = liveEvents();
    openCapped([full, reloaded], { frame });
    await waitFor(() => expect(createButton().disabled).toBe(true));
    act(() => emit("task", { eventType: "task.deleted" }));
    await waitFor(() => expect(createButton().disabled).toBe(false));
  });
});
