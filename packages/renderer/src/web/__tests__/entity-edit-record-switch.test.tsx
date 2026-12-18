import { afterEach, describe, expect, test } from "bun:test";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { schema } from "./_kumiko-screen-helpers.tsx";
import { act, cleanup, fireEvent, makeDispatcher, render, screen, waitFor } from "./test-utils.tsx";

afterEach(cleanup);

const records: Record<string, Record<string, unknown>> = {
  "task-a": { id: "task-a", version: 7, title: "Alpha", count: 1, done: false },
  "task-b": { id: "task-b", version: 2, title: "Beta", count: 1, done: false },
};

describe("entityEdit update: the shown record changes under the same screen", () => {
  test("saving the second record sends its own version, not the higher one of the first", async () => {
    const writes: { type: string; payload: unknown }[] = [];
    const dispatcher = makeDispatcher({
      query: async (_type, payload) => ({
        isSuccess: true,
        data: records[(payload as { id: string }).id] ?? null,
      }),
      write: async (type, payload) => {
        writes.push({ type, payload });
        return { isSuccess: true, data: { id: "task-b" } };
      },
    });
    const tree = (entityId: string) => (
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="tasks:screen:task-edit" entityId={entityId} />
      </DispatcherProvider>
    );
    const view = render(tree("task-a"));
    await waitFor(() => expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull());
    const titleOf = (): HTMLInputElement =>
      screen.getByTestId("field-title").querySelector("input") as HTMLInputElement;
    await waitFor(() => expect(titleOf().value).toBe("Alpha"));

    view.rerender(tree("task-b"));
    await waitFor(() => expect(titleOf().value).toBe("Beta"));
    fireEvent.change(titleOf(), { target: { value: "Beta 2" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toMatchObject({ id: "task-b", version: 2 });
  });
});
