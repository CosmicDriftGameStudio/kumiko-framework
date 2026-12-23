import { describe, expect, mock, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { ToastProvider } from "../primitives/toast.tsx";
import {
  createMockDispatcher,
  fireEvent,
  type MockWriteHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

// `writeHandler` row and toolbar actions on projectionList now use the same
// dispatch path as entityList instead of only navigating.

const projectionScreen: ProjectionListScreenDefinition = {
  id: "maintenance-list",
  type: "projectionList",
  query: "status:query:maintenance:upcoming",
  columns: [{ field: "name", label: "status:col:name" }],
  rowActions: [
    {
      kind: "writeHandler",
      id: "start",
      label: "status:action:start",
      handler: "status:write:maintenance:start",
    },
  ],
  toolbarActions: [
    {
      kind: "writeHandler",
      id: "sync",
      label: "status:action:sync",
      handler: "status:write:maintenance:sync",
      payload: { source: "manual" },
    },
  ],
};

const writeMock = (result: Awaited<ReturnType<MockWriteHandler>> = { isSuccess: true, data: {} }) =>
  mock<MockWriteHandler>(async (_type: string, _payload: unknown) => result);

/** Mounts the list and waits for its row; `queryCount` counts every query. */
async function mountList(
  write: MockWriteHandler,
  definition: ProjectionListScreenDefinition = projectionScreen,
  drawerForm?: ActionFormScreenDefinition,
) {
  let queries = 0;
  const dispatcher = createMockDispatcher({
    query: async () => {
      queries += 1;
      const rows = [{ id: "m1", name: "DB-Upgrade" }];
      return { isSuccess: true, data: { rows, nextCursor: null } };
    },
    write,
  });
  const screens = drawerForm === undefined ? [definition] : [definition, drawerForm];
  render(
    <ToastProvider>
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={{ featureName: "status", entities: {}, screens }}
          qn="status:screen:maintenance-list"
        />
      </DispatcherProvider>
    </ToastProvider>,
  );
  await screen.findByText("DB-Upgrade");
  return { queryCount: () => queries };
}

const clickButton = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("projectionList writeHandler-Actions", () => {
  test.each([
    {
      name: "Row-Action dispatches the handler with the default payload {id}",
      button: "status:action:start",
      handler: "status:write:maintenance:start",
      payload: { id: "m1" },
    },
    {
      name: "Toolbar-Action dispatches the handler with the declared payload",
      button: "status:action:sync",
      handler: "status:write:maintenance:sync",
      payload: { source: "manual" },
    },
  ])("$name", async ({ button, handler, payload }) => {
    const write = writeMock();
    await mountList(write);

    clickButton(button);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]?.[0]).toBe(handler);
    expect(write.mock.calls[0]?.[1]).toEqual(payload);
  });

  // See useRowActionTrigger: a swallowed write error appeared to the user as
  // "nothing happened". Row and toolbar actions on projectionList must use the
  // same error-surfacing path as entityList (a toast instead of a silent no-op).
  test.each([
    { action: "Row", id: "start" },
    { action: "Toolbar", id: "sync" },
  ])("$action-Action error is surfaced as a toast, not swallowed", async ({ id }) => {
    const message = `maintenance ${id} failed`;
    const write = writeMock({
      isSuccess: false,
      error: {
        code: "internal_error",
        httpStatus: 500,
        i18nKey: `status.errors.maintenance-${id}-failed`,
        message,
      },
    });
    await mountList(write);

    clickButton(`status:action:${id}`);
    await screen.findByText(message);
  });
});

const noteForm = (fields: ActionFormScreenDefinition["fields"]): ActionFormScreenDefinition => ({
  id: "maintenance-note",
  type: "actionForm",
  handler: "status:write:maintenance:note",
  fields,
  layout: { sections: [{ fields: Object.keys(fields) }] },
});

const drawerAction = {
  kind: "drawer",
  id: "add-note",
  label: "status:action:add-note",
  screen: "maintenance-note",
} as const;

function fieldInput(field: string): HTMLInputElement {
  const input = screen.getByTestId(`field-${field}`).querySelector("input");
  if (input === null) throw new Error(`expected an <input> inside field-${field}`);
  return input;
}

async function submitNote(write: ReturnType<typeof writeMock>, queryCount: () => number) {
  const queryCallsBeforeSubmit = queryCount();
  fireEvent.change(fieldInput("note"), { target: { value: "hello" } });
  fireEvent.click(screen.getByTestId("render-edit-submit"));

  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(write.mock.calls[0]?.[0]).toBe("status:write:maintenance:note");
  await waitFor(() => expect(screen.queryByTestId("render-edit-form")).toBeNull());
  await waitFor(() => expect(queryCount()).toBeGreaterThan(queryCallsBeforeSubmit));
}

// toolbarActions kind:"drawer" — same shared ToolbarDrawerHost as
// entityList, wired into ProjectionListBody's toolbarActions builder.
describe("projectionList toolbarActions drawer-kind", () => {
  test("Click opens the Drawer; submit dispatches, closes it and reloads the list", async () => {
    const write = writeMock();
    const { queryCount } = await mountList(
      write,
      { ...projectionScreen, toolbarActions: [drawerAction] },
      noteForm({ note: { type: "text", required: true } }),
    );
    expect(screen.queryByTestId("field-note")).toBeNull();

    fireEvent.click(screen.getByTestId("render-list-toolbar-action-add-note"));
    screen.getByTestId("render-edit-form");

    await submitNote(write, queryCount);
  });
});

// rowActions kind:"drawer" — buildProjectionRowActions is shared
// between entityList and projectionList; this pins the projectionList call
// site (openDrawer wired through ProjectionListBody).
describe("projectionList rowActions drawer-kind", () => {
  test("row Drawer is prefilled; submit closes without navigating and reloads", async () => {
    const write = writeMock();
    const { queryCount } = await mountList(
      write,
      { ...projectionScreen, rowActions: [{ ...drawerAction, params: { pick: ["name"] } }] },
      noteForm({ name: { type: "text" }, note: { type: "text", required: true } }),
    );
    expect(screen.queryByTestId("field-name")).toBeNull();

    fireEvent.click(screen.getByTestId("row-m1-action-add-note"));
    screen.getByTestId("render-edit-form");
    expect(fieldInput("name").value).toBe("DB-Upgrade");

    await submitNote(write, queryCount);
  });
});
