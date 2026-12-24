// Header actions of an entityEdit form: with unsaved changes they ask first, and an action that
// deletes the shown record or carries a redirect leaves the screen.

import { describe, expect, test } from "bun:test";
import type {
  EntityEditScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import {
  browser,
  confirm,
  editScreen,
  listScreen,
  pressAction,
  type ScreenSetup,
  settle,
  shown,
  showScreen,
} from "./_screen-stage.tsx";

type Action = NonNullable<EntityEditScreenDefinition["actions"]>[number];
const record = { id: "rent-1", version: 1, name: "April" };

const archive = {
  kind: "writeHandler",
  id: "archive",
  label: "actions.archive",
  handler: "app:write:rent:archive",
} as const;
const deletion = {
  ...archive,
  id: "delete",
  label: "actions.delete",
  handler: "app:write:rent:delete",
  style: "danger",
  confirm: "actions.deleteConfirm",
} as const;

async function openForm(
  overrides: Partial<EntityEditScreenDefinition>,
  setup: ScreenSetup = {},
): Promise<ReturnType<typeof showScreen>> {
  const view = showScreen(editScreen(overrides), {
    entityId: "rent-1",
    data: record,
    answers: { "app:query:rent:list": [{ id: "rent-1" }] },
    ...setup,
  });
  await screen.findByTestId("form-header");
  await settle();
  return view;
}

describe("entityEdit writeHandler action discard-confirm", () => {
  const addNote = {
    kind: "drawer",
    id: "add-note",
    label: "actions.addNote",
    screen: "note-form",
  } as const;
  const rename = async () => {
    const field = shown.inputs["name"];
    if (field?.kind !== "text") throw new Error("expected a text input for the name field");
    act(() => field.onChange("May"));
    await waitFor(() => expect(shown.inputs["name"]?.value).toBe("May"));
  };

  test.each<[string, Action]>([
    ["a write action", archive],
    ["a drawer action", addNote],
  ])("a dirty form asks before %s opens or writes", async (_what, action) => {
    const view = await openForm({ actions: [action] });
    await rename();
    await pressAction(action.id);
    expect(shown.dialogs.at(-1)).toMatchObject({
      title: action.label,
      description: "You have unsaved changes in this form. They will be lost if you continue.",
      confirmLabel: "Discard changes and continue",
    });
    expect(view.dispatcher.sent).toEqual([]);
  });

  test("cancelling the question keeps the edit and sends nothing", async () => {
    const view = await openForm({ actions: [archive] });
    await rename();
    await pressAction("archive");
    act(() => shown.dialogs.at(-1)?.onOpenChange(false));
    expect(view.dispatcher.sent).toEqual([]);
    expect(shown.inputs["name"]?.value).toBe("May");
  });

  test("confirming it runs the action", async () => {
    const view = await openForm({ actions: [archive] });
    await rename();
    await pressAction("archive");
    await confirm();
    expect(view.dispatcher.sent.map(({ type }) => type)).toEqual([archive.handler]);
  });

  test("an untouched form runs the action at once", async () => {
    const view = await openForm({ actions: [archive] });
    await pressAction("archive");
    expect(view.dispatcher.sent.map(({ type }) => type)).toEqual([archive.handler]);
    expect(shown.dialogs).toEqual([]);
  });
});

describe("entityEdit actions that leave the shown record", () => {
  const list = listScreen();
  const overview = listScreen({ id: "rent-overview" });
  const summary: ScreenDefinition = {
    id: "rent-summary",
    type: "projectionDetail",
    query: "app:query:rent:summary",
    layout: {
      mode: "tabs",
      sections: [{ id: "payments", title: "Payments", fields: ["name"] }],
    },
  };
  const lists = [list, overview];
  const countOf = (view: ReturnType<typeof showScreen>, verb: "list" | "detail") =>
    view.queries.filter(({ type }) => type === `app:query:rent:${verb}`).length;

  async function run(
    action: Action,
    overrides: Partial<EntityEditScreenDefinition> = {},
    setup: ScreenSetup = {},
  ) {
    const view = await openForm({ actions: [action], ...overrides }, { screens: lists, ...setup });
    await pressAction(action.id);
    if (shown.dialogs.length > 0) await confirm();
    expect(view.dispatcher.sent.map(({ type }) => type)).toEqual([`app:write:rent:${action.id}`]);
    return view;
  }

  const toSummary = { screen: "rent-summary", idFrom: "id" };
  const summaryTarget = { screenId: "rent-summary", entityId: "rent-1" };
  test.each<[string, Action, Record<string, string>, (typeof browser)["navigations"][number]]>([
    [
      "a confirmed delete opens the entity list",
      deletion,
      {},
      { target: { screenId: "rent-list" } },
    ],
    [
      "a delete with a valid returnTo goes back there",
      deletion,
      { returnTo: "rent-overview" },
      { target: { screenId: "rent-overview" } },
    ],
    [
      "a delete never returns onto the deleted record",
      deletion,
      { returnTo: "rent-edit/rent-1" },
      { target: { screenId: "rent-list" } },
    ],
    [
      "a redirect opens its screen",
      { ...archive, redirect: "rent-overview" },
      {},
      { target: { screenId: "rent-overview" } },
    ],
    [
      "a redirect with a tab opens that tab",
      { ...archive, redirect: { ...toSummary, tab: "payments" } },
      {},
      { target: summaryTarget, searchParams: { tab: "payments" } },
    ],
    [
      "a redirect without a tab carries no search params",
      { ...archive, redirect: toSummary },
      {},
      { target: summaryTarget },
    ],
  ])("%s", async (_name, action, url, navigation) => {
    await run(action, {}, { url, screens: [...lists, summary] });
    await waitFor(() => expect(browser.navigations).toEqual([navigation]));
  });

  test("a delete without any list screen reloads the record instead of staying stale", async () => {
    const view = await run(deletion, {}, { screens: [listScreen({ id: "x", entity: "other" })] });
    await waitFor(() => expect(countOf(view, "detail")).toBeGreaterThan(1));
    expect(browser.navigations).toEqual([]);
  });

  const singleton: [Partial<EntityEditScreenDefinition>, ScreenSetup] = [
    { singleton: true },
    { entityId: undefined },
  ];

  test("singleton: a delete with a redirect still reloads the list behind it", async () => {
    const view = await run({ ...deletion, redirect: "rent-overview" }, ...singleton);
    await waitFor(() => expect(countOf(view, "list")).toBeGreaterThan(1));
  });

  test("singleton: a redirect of any other action does not report a deletion", async () => {
    const view = await run({ ...archive, redirect: "rent-overview" }, ...singleton);
    expect(browser.navigations).toEqual([{ target: { screenId: "rent-overview" } }]);
    await settle();
    expect(countOf(view, "list")).toBe(1);
  });
});
