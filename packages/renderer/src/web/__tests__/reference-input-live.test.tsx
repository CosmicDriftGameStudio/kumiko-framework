// A linked record renamed by someone else shows its new name in the field, while an open
// dropdown keeps the order it was opened with.

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  DispatcherProvider,
  type LiveEventSubscriber,
  LiveEventsProvider,
  RenderEdit,
} from "../../index.ts";
import { act, createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

type Widget = { id: string; name: string };

const taskEntity = {
  fields: { assignee: { type: "reference", entity: "catalog:widget", labelField: "name" } },
} as unknown as EntityDefinition;

const taskEditScreen: EntityEditScreenDefinition = {
  id: "tasks:screen:task-edit",
  type: "entityEdit",
  entity: "task",
  layout: { sections: [{ title: "Basics", fields: ["assignee"] }] },
};

describe("reference input live", () => {
  test("the selected record shows its new name while the open options keep their order", async () => {
    let page: Widget[] = [
      { id: "w1", name: "Alpha" },
      { id: "w2", name: "Beta" },
      { id: "w3", name: "Gamma" },
    ];
    const listeners = new Set<() => void>();
    const subscribe: LiveEventSubscriber = (entity, listener) => {
      if (entity !== "widget") return () => {};
      const fire = (): void =>
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType: "widget.updated",
            createdAt: "2026-08-21T12:30:00.000Z",
          },
        });
      listeners.add(fire);
      return () => listeners.delete(fire);
    };
    const dispatcher = createMockDispatcher({
      query: (async (_type: string, payload: unknown) => {
        const { filters } = payload as {
          readonly filters?: readonly { field: string; op: string; value: readonly string[] }[];
        };
        const idFilter = filters?.find((filter) => filter.field === "id");
        const rows =
          idFilter === undefined ? page : page.filter((row) => idFilter.value.includes(row.id));
        return { isSuccess: true, data: { rows, nextCursor: null } };
      }) as never,
    });
    render(
      <LiveEventsProvider value={subscribe}>
        <DispatcherProvider dispatcher={dispatcher}>
          <RenderEdit
            screen={taskEditScreen}
            entity={taskEntity}
            featureName="tasks"
            initial={{ assignee: "w2" } as never}
            writeCommand="task:update"
          />
        </DispatcherProvider>
      </LiveEventsProvider>,
    );
    const trigger = await screen.findByTestId("combobox-kumiko-edit-assignee");
    await waitFor(() => expect(trigger.textContent).toContain("Beta"));
    fireEvent.click(trigger);
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
    const optionLabels = (): string[] =>
      screen.getAllByRole("option").map((option) => option.textContent ?? "");
    await waitFor(() => expect(optionLabels().length).toBe(3));
    expect(optionLabels().map((label) => label.trim())).toEqual(["Alpha", "Beta", "Gamma"]);

    page = [
      { id: "w3", name: "Gamma" },
      { id: "w2", name: "Beta renamed" },
      { id: "w1", name: "Alpha" },
    ];
    act(() => {
      for (const fire of listeners) fire();
    });

    await waitFor(() => expect(trigger.textContent).toContain("Beta renamed"));
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(optionLabels().map((label) => label.trim())).toEqual(["Alpha", "Beta renamed", "Gamma"]);
  });
});
