import { expect } from "bun:test";
import {
  type ActionFormScreenDefinition,
  type EntityDefinition,
  type EntityEditScreenDefinition,
  type EntityListScreenDefinition,
  type ScreenDefinition,
  translationValueOtherText,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { QueryResult } from "../../headless/index.ts";
import type { FeatureSchema, LiveEventSubscriber } from "../../index.ts";
import { kumikoDefaultTranslations, LiveEventsProvider } from "../../index.ts";
import {
  act,
  click,
  fireEvent,
  type MountScreenOptions,
  mountScreen,
  screen,
  taskEntity,
  waitFor,
} from "./test-utils.tsx";

export function defaultEnText(key: string): string {
  const value = kumikoDefaultTranslations["en"]?.[key];
  return value === undefined ? "" : translationValueOtherText(value);
}

export const editScreen: EntityEditScreenDefinition = {
  id: "task-edit",
  type: "entityEdit",
  entity: "task",
  layout: {
    sections: [{ title: "Basics", fields: ["title", "count", "done"] }],
  },
};

export const listScreen: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title", "count", "done"],
};

const restrictedListScreen: EntityListScreenDefinition = {
  id: "task-list-restricted",
  type: "entityList",
  entity: "task",
  columns: ["title"],
  access: { roles: ["Admin"] },
};

export const schema: FeatureSchema = {
  featureName: "tasks",
  entities: { task: taskEntity },
  screens: [editScreen, listScreen, restrictedListScreen],
};

// Re-queries the button (a held reference may have been detached by a
// re-render) and waits for it to actually be clickable before firing the
// click — a disabled native button swallows fireEvent.click silently.
export async function clickSubmitOnceEnabled(
  scope: () => Pick<typeof screen, "getByTestId"> = () => screen,
): Promise<void> {
  await waitFor(() => {
    const button = scope().getByTestId("render-edit-submit");
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error("render-edit-submit is not a <button>");
    }
    expect(button.disabled).toBe(false);
  });
  await act(async () => {
    fireEvent.click(scope().getByTestId("render-edit-submit"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

export const loaded = () =>
  waitFor(() => expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull());

export const press = (testId: string) => click(screen.getByTestId(testId));

export const alpha = { id: "r1", title: "Alpha", count: 1, done: false };
export const storedTask = { id: "task-1", version: 7, title: "loaded", count: 3, done: false };

export const taskList = (
  extra: Partial<EntityListScreenDefinition> = {},
): EntityListScreenDefinition => ({
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
  ...extra,
});

export const taskEdit = (
  extra: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: "task-edit",
  type: "entityEdit",
  entity: "task",
  layout: { sections: [{ title: "Basics", fields: ["title"] }] },
  ...extra,
});

export function actionForm(
  id: string,
  fields: ActionFormScreenDefinition["fields"] = { title: { type: "text", required: true } },
  extra: Partial<ActionFormScreenDefinition> = {},
): ActionFormScreenDefinition {
  return {
    id,
    type: "actionForm",
    handler: `tasks:write:task:${id}`,
    fields,
    layout: { sections: [{ title: "x", fields: Object.keys(fields) }] },
    ...extra,
  };
}

type Failure = Extract<QueryResult, { isSuccess: false }>;

/** A failed query or write; without arguments the server error 500. */
export const failure = (error: Partial<Failure["error"]> = {}): Failure => ({
  isSuccess: false,
  error: {
    code: "internal",
    httpStatus: 500,
    i18nKey: "errors.internal",
    message: "internal error",
    ...error,
  },
});

export type TaskOptions = Omit<MountScreenOptions, "feature" | "server"> & {
  /** Further screens of feature `tasks`. */
  readonly screens?: readonly ScreenDefinition[];
  readonly entity?: EntityDefinition;
  /** Answer of every write, default: success with empty data. */
  readonly write?: (type: string) => QueryResult;
};

/** mountScreen inside feature `tasks`; also records the writes. */
export function mountTasks(
  definition: ScreenDefinition,
  { screens = [], entity = taskEntity, write, ...options }: TaskOptions = {},
) {
  const writes: { type: string; payload: unknown }[] = [];
  const view = mountScreen(definition, {
    feature: { featureName: "tasks", entities: { task: entity }, screens: [...screens] },
    server: {
      write: async (type, payload) => {
        writes.push({ type, payload });
        return write?.(type) ?? { isSuccess: true, data: {} };
      },
    },
    ...options,
  });
  return { ...view, writes };
}

/** mountTasks, and waits until the screen has its data. */
export async function openTasks(definition: ScreenDefinition, options?: TaskOptions) {
  const view = mountTasks(definition, options);
  await loaded();
  return view;
}

/** Live events by hand: `frame` for mountScreen, `emit` sends one to all subscribers of an entity. */
export function liveEvents() {
  type Subscription = Parameters<LiveEventSubscriber>;
  const subscriptions = new Set<Subscription>();
  const subscribe: LiveEventSubscriber = (...subscription) => {
    subscriptions.add(subscription);
    return () => subscriptions.delete(subscription);
  };
  return {
    frame: (view: ReactNode) => <LiveEventsProvider value={subscribe}>{view}</LiveEventsProvider>,
    emit: (entity: string, data: { id?: string; eventType?: string } = {}) => {
      for (const [subscribed, listener] of subscriptions) {
        if (subscribed !== entity) continue;
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType: `${entity}.updated`,
            createdAt: "2026-01-01T00:00:00.000Z",
            ...data,
          },
        });
      }
    },
  };
}
