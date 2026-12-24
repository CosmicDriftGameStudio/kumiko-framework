// Boots the app entry points into a fresh #root, as a page load does.
import { afterEach, mock } from "bun:test";
import type {
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "../../index.ts";
import { type CreateKumikoAppOptions, createKumikoApp } from "../app/create-app.tsx";
import { entityWith } from "./_render-edit-stage.tsx";
import { act, createMockDispatcher } from "./test-utils.tsx";

export const taskEdit: EntityEditScreenDefinition = {
  id: "task-edit",
  type: "entityEdit",
  entity: "task",
  layout: { sections: [{ title: "x", fields: ["title"] }] },
};
export const taskList: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
};
export const adminOnly = { roles: ["SystemAdmin"] };

/** A feature over the task entity whose every screen is reachable by nav, as a landing has to be. */
export const taskFeature = (
  featureName: string,
  screens: FeatureSchema["screens"],
  extra: Partial<FeatureSchema> = {},
): FeatureSchema => ({
  featureName,
  entities: { task: entityWith({ title: { type: "text", required: true } }) },
  screens,
  navs: screens.map(({ id }) => ({
    id,
    label: `${featureName}:nav.${id}`,
    screen: `${featureName}:screen:${id}`,
  })),
  ...extra,
});
/** The app most tests open: a form as landing, and a list. */
export const tasks = taskFeature("tasks", [taskEdit, taskList]);

export const rowsDispatcher = (rows: readonly unknown[] = []) =>
  createMockDispatcher({
    query: async () => ({ isSuccess: true, data: { rows, nextCursor: null } }),
  });

type Root = { readonly unmount: () => void };
let appRoot: Root | undefined;

export function mountRoot(id = "root"): void {
  const root = document.createElement("div");
  root.id = id;
  document.body.appendChild(root);
}

/** The entry point calls createRoot(...).render(...) itself; act flushes it and the first effects. */
export async function startApp(start: () => { readonly root: Root }): Promise<void> {
  await act(async () => {
    appRoot = start().root;
  });
}

export function openApp(options: CreateKumikoAppOptions = {}): Promise<void> {
  mountRoot();
  return startApp(() => createKumikoApp({ dispatcher: rowsDispatcher(), ...options }));
}

export function stopApp(): void {
  act(() => appRoot?.unmount());
  appRoot = undefined;
  document.body.replaceChildren();
}

export const openUrl = (url: string) => window.history.replaceState(null, "", url);

/** Unmounts after each test, so pending effects, the URL, a schema global and spies cannot leak. */
export function stopAppAfterEach(): void {
  afterEach(() => {
    stopApp();
    openUrl("/");
    Reflect.deleteProperty(window, "__KUMIKO_SCHEMA__");
    mock.restore();
  });
}
