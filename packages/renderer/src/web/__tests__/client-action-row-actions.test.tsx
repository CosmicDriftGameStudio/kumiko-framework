import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ClientActionHandler, ClientActionsProvider } from "../../index.ts";
import { ToastActionNotifier } from "../app/toast-action-notifier.tsx";
import { ToastProvider } from "../primitives/toast.tsx";
import { click, mountScreen, screen, waitFor } from "./test-utils.tsx";

type RowAction = NonNullable<ProjectionListScreenDefinition["rowActions"]>[number];

const succeeds = () =>
  mock<ClientActionHandler>(async () => ({
    ok: true,
  }));

async function mountUserList(
  handler: ClientActionHandler,
  overrides: Partial<Extract<RowAction, { kind: "clientAction" }>> = {},
) {
  const view = mountScreen(
    {
      id: "user-list",
      type: "projectionList",
      query: "admin:query:users",
      columns: [{ field: "email", label: "admin:col:email" }],
      rowActions: [
        {
          kind: "clientAction",
          id: "send-reset",
          label: "admin:action:send-reset",
          action: "admin:send-reset",
          ...overrides,
        },
      ],
    },
    {
      data: { rows: [{ id: "u1", email: "ada@example.com" }], nextCursor: null },
      frame: (list) => (
        <ToastProvider>
          <ToastActionNotifier>
            <ClientActionsProvider value={{ "admin:send-reset": handler }}>
              {list}
            </ClientActionsProvider>
          </ToastActionNotifier>
        </ToastProvider>
      ),
    },
  );
  await screen.findByText("ada@example.com");
  const queriesBefore = view.queries.length;
  await click(screen.getByTestId("row-u1-action-send-reset"));
  return { newQueries: () => view.queries.length - queriesBefore };
}

afterEach(() => {
  mock.restore();
});

describe("clientAction row actions", () => {
  test("passes the row id by default, shows the success toast and refetches the list", async () => {
    const handler = succeeds();
    const { newQueries } = await mountUserList(handler, {
      successMessage: "admin:toast:reset-sent",
    });
    await screen.findByText("admin:toast:reset-sent");
    expect(handler.mock.calls.map(([payload]) => payload)).toEqual([{ id: "u1" }]);
    await waitFor(() => expect(newQueries()).toBeGreaterThan(0));
  });

  test("passes the declared payload picked from the row", async () => {
    const handler = succeeds();
    await mountUserList(handler, { payload: { pick: ["email"] } });
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    expect(handler.mock.calls[0]?.[0]).toEqual({ email: "ada@example.com" });
  });

  test("shows the handler's failure message as an error toast and does not refetch", async () => {
    const { newQueries } = await mountUserList(async () => ({
      ok: false,
      message: "admin:error:no-mailbox",
    }));
    await screen.findByText("admin:error:no-mailbox");
    screen.getByText("Action failed");
    expect(newQueries()).toBe(0);
  });

  test("an unregistered action name shows an error toast and logs the name", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => undefined);
    await mountUserList(succeeds(), { action: "admin:not-registered" });
    await screen.findByText("This action is not available in this app.");
    expect(consoleError.mock.calls.flat().join(" ")).toContain("admin:not-registered");
  });

  test("a throwing handler shows the generic error toast", async () => {
    spyOn(console, "error").mockImplementation(() => undefined);
    await mountUserList(async () => {
      throw new Error("socket closed");
    });
    await screen.findByText("The action could not be completed.");
    expect(screen.queryByText("socket closed")).toBeNull();
  });

  test("a confirm dialog gates the handler until confirmed", async () => {
    const handler = succeeds();
    await mountUserList(handler, { confirm: "admin:confirm:send-reset" });
    await screen.findByText("admin:confirm:send-reset");
    expect(handler).not.toHaveBeenCalled();
    await click(screen.getByTestId("row-u1-action-send-reset-dialog-confirm"));
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
  });
});
