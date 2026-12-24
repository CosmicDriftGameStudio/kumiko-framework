// Header actions of a projectionDetail: which buttons there are, which hide in the overflow menu,
// and where the user stands after a write.

import { describe, expect, test } from "bun:test";
import type { RowAction, ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, screen, waitFor, within } from "../../web/__tests__/test-utils.tsx";
import type { ScreenTarget } from "../nav.tsx";
import { omitActionsDefaultingToShownRecordId } from "../use-projection-detail-actions.ts";
import {
  browser,
  confirm,
  detailScreen,
  editScreen,
  listScreen,
  pressAction,
  type ScreenSetup,
  shown,
  showScreen,
} from "./_screen-stage.tsx";

type Detail = ReturnType<typeof detailScreen>;
type Action = NonNullable<Detail["actions"]>[number];
const RENT = { id: "rent-1", name: "Rent for April", status: "open" };

const toEdit = (id: string, label = `actions.${id}`) =>
  ({ kind: "navigate", id, label, screen: "rent-edit" }) as const;
const edit = toEdit("edit");
const duplicate = toEdit("duplicate");
const auditLog = toEdit("audit-log");
const archive = {
  kind: "writeHandler",
  id: "archive",
  label: "actions.archive",
  handler: "app:write:archive",
} as const;

/** Mounts the detail screen next to `screens` and waits until the record is loaded. */
async function open(
  overrides: Partial<Detail>,
  screens: readonly ScreenDefinition[] = [editScreen()],
  setup: ScreenSetup = {},
) {
  const view = showScreen(detailScreen({ detailFor: "rent", ...overrides }), {
    data: RENT,
    entityId: "rent-1",
    roles: [],
    screens,
    ...setup,
  });
  await screen.findByTestId("form-header");
  return view;
}
const failing = (message: string): ScreenSetup["server"] => ({
  write: () => ({
    isSuccess: false,
    error: { code: "write-failed", httpStatus: 500, i18nKey: "app:not-in-any-bundle", message },
  }),
});

const button = (id: string) => screen.queryByTestId(`render-edit-action-${id}`);
const OVERFLOW = "kumiko-screen-projection-detail-actions-overflow";
const menuItem = (id: string) => screen.getByTestId<HTMLButtonElement>(`${OVERFLOW}-item-${id}`);
const openMenu = () => fireEvent.click(screen.getByTestId(OVERFLOW));

describe("projectionDetail default edit action", () => {
  const forAdmins = { access: { roles: ["admin"] } };
  // Ids as the schema really carries them: a bare short id would hide a mix-up of the two forms.
  const otherFeature = {
    featureName: "billing",
    entities: {},
    screens: [editScreen({ id: "billing:screen:rent-edit" })],
  };

  test.each<[string, Partial<Detail>, ScreenDefinition[], ScreenSetup, string, string]>([
    [
      "detailFor with an edit screen in the same feature",
      {},
      [editScreen({ id: "app:screen:rent-edit" })],
      {},
      "edit",
      "rent-edit",
    ],
    [
      "of two edit screens the one the user may open",
      {},
      [
        editScreen({ id: "app:screen:rent-edit-locked", ...forAdmins }),
        editScreen({ id: "app:screen:rent-edit-open" }),
      ],
      {},
      "edit",
      "rent-edit-open",
    ],
    [
      "an edit screen in another feature",
      {},
      [],
      { appFeatures: [otherFeature] },
      "edit",
      "rent-edit",
    ],
    [
      "a declared navigate action without entityId to an edit screen of the same entity",
      { actions: [toEdit("open-record")] },
      [editScreen({ id: "app:screen:rent-edit" })],
      {},
      "open-record",
      "rent-edit",
    ],
  ])("%s opens with the record's id", async (_name, overrides, screens, setup, id, screenId) => {
    await open(overrides, screens, setup);
    await pressAction(id);
    expect(browser.navigations).toEqual([{ target: { screenId, entityId: "rent-1" } }]);
  });

  test.each<[string, Partial<Detail>, ScreenDefinition[], string]>([
    ["the user may not open the edit screen", {}, [editScreen(forAdmins)], "edit"],
    ["the entity has no edit screen", {}, [], "edit"],
    [
      "a declared action's visible condition does not match",
      { actions: [{ ...archive, visible: { field: "status", eq: "closed" } }] },
      [],
      "archive",
    ],
  ])("no button when %s", async (_why, overrides, screens, id) => {
    await open(overrides, screens);
    expect(button(id)).toBeNull();
  });

  test("a declared action with the id edit replaces the default one", async () => {
    await open({ actions: [toEdit("edit", "custom-edit-label")] });
    const buttons = screen.getAllByTestId("render-edit-action-edit");
    // An unregistered label comes back as the raw key; the default edit action is translated.
    expect(buttons.map(({ textContent }) => textContent)).toEqual(["custom-edit-label"]);
  });
});

describe("projectionDetail header action layout", () => {
  test("two actions are both buttons, without an overflow menu", async () => {
    await open({ actions: [edit, duplicate] });
    expect(button("edit")?.textContent).toBe("actions.edit");
    expect(button("duplicate")?.textContent).toBe("actions.duplicate");
    expect(screen.queryByTestId(OVERFLOW)).toBeNull();
  });

  const approve = { ...toEdit("approve"), style: "primary" } as const;
  test.each<[string, Partial<Detail>, string, string[]]>([
    [
      "edit stays a button",
      { actions: [edit, duplicate, auditLog, archive] },
      "edit",
      ["duplicate", "audit-log", "archive"],
    ],
    [
      "primaryAction beats edit",
      { actions: [edit, duplicate, auditLog], primaryAction: "duplicate" },
      "duplicate",
      ["edit", "audit-log"],
    ],
    [
      "without edit the primary style stays a button",
      { actions: [duplicate, approve, auditLog] },
      "approve",
      ["duplicate", "audit-log"],
    ],
  ])("from three on %s, the rest hides in the menu", async (_what, overrides, visible, inMenu) => {
    await open(overrides, overrides.actions?.includes(edit) ? [editScreen()] : []);
    expect(button(visible)?.textContent).toBe(`actions.${visible}`);
    expect(inMenu.filter((id) => button(id) !== null)).toEqual([]);
    openMenu();
    expect(inMenu.map((id) => menuItem(id).textContent)).toEqual(
      inMenu.map((id) => `actions.${id}`),
    );
  });

  test("a menu write cannot be fired again while the first one runs", async () => {
    let releaseWrite: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const { dispatcher } = await open({ actions: [edit, duplicate, archive] }, [editScreen()], {
      server: {
        write: async () => {
          await held;
          return { isSuccess: true, data: {} };
        },
      },
    });
    openMenu();
    await act(async () => {
      fireEvent.click(menuItem("archive"));
    });
    expect(menuItem("archive").disabled).toBe(true);
    fireEvent.click(menuItem("archive"));
    expect(dispatcher.sent).toHaveLength(1);
    await act(async () => releaseWrite());
    await waitFor(() => expect(menuItem("archive").disabled).toBe(false));
  });
});

describe("projectionDetail write actions", () => {
  const FAILURE = "archive failed: rent is still active";
  const ERROR = "render-edit-action-error";

  test("a danger action in the menu asks first, then shows why it failed", async () => {
    const danger = { ...archive, style: "danger" } as const;
    const { dispatcher } = await open({ actions: [edit, duplicate, danger] }, [editScreen()], {
      server: failing(FAILURE),
    });
    openMenu();
    fireEvent.click(menuItem("archive"));
    expect(shown.dialogs.at(-1)?.title).toBe("actions.archive");
    expect(dispatcher.sent).toEqual([]);
    expect(screen.queryByTestId(ERROR)).toBeNull();
    await confirm();
    expect((await screen.findByTestId(ERROR)).textContent).toBe(FAILURE);
  });

  // A tab switch or the form's footer must not touch the head actions.
  test("button and error stand in the head, not in the form's body or footer", async () => {
    await open({ actions: [archive] }, [], { server: failing(FAILURE) });
    await pressAction("archive");
    const head = within(screen.getByTestId("form-header"));
    expect((await head.findByTestId(ERROR)).textContent).toBe(FAILURE);
    expect(head.getByTestId("render-edit-action-archive").textContent).toBe("actions.archive");
    expect(screen.getAllByTestId(ERROR)).toHaveLength(1);
    expect(screen.getAllByTestId("render-edit-action-archive")).toHaveLength(1);
  });

  const lists = [listScreen(), listScreen({ id: "rent-overview" }), editScreen()];
  const remove = {
    ...archive,
    id: "delete",
    handler: "app:write:rent:delete",
    style: "danger",
    confirm: "actions.deleteConfirm",
  } as const;
  async function run(action: Action, overrides: Partial<Detail> = {}, returnTo?: string) {
    const view = await open({ detailFor: undefined, actions: [action], ...overrides }, lists, {
      url: { ...(returnTo && { returnTo }) },
    });
    const loads = view.queries.length;
    await pressAction(action.id);
    if (shown.dialogs.length > 0) await confirm();
    expect(view.dispatcher.sent).toHaveLength(1);
    return () => view.queries.length - loads;
  }

  test.each<[string, Action, Partial<Detail>, string | undefined, ScreenTarget]>([
    [
      "a delete opens listScreenId",
      remove,
      { listScreenId: "rent-list" },
      undefined,
      { screenId: "rent-list" },
    ],
    [
      "a delete prefers a valid returnTo",
      remove,
      { listScreenId: "rent-list" },
      "rent-overview",
      { screenId: "rent-overview" },
    ],
    [
      "a delete never returns onto the deleted record",
      { ...remove, redirect: "rent-list" },
      {},
      "rent-edit/rent-1",
      { screenId: "rent-list" },
    ],
    [
      "another write follows its redirect",
      { ...archive, redirect: "rent-list" },
      {},
      undefined,
      { screenId: "rent-list" },
    ],
  ])("%s and loads the record no more", async (_name, action, overrides, returnTo, target) => {
    const reloads = await run(action, overrides, returnTo);
    await waitFor(() => expect(browser.navigations).toEqual([{ target }]));
    expect(screen.queryByText("Record rent-1 not found.")).toBeNull();
    expect(reloads()).toBe(0);
  });

  test("a write without redirect stays on the record and reloads it", async () => {
    const reloads = await run(archive);
    await waitFor(() => expect(reloads()).toBeGreaterThan(0));
    expect(browser.navigations).toEqual([]);
  });
});

describe("omitActionsDefaultingToShownRecordId", () => {
  const actions: RowAction[] = [
    { id: "remind", label: "Remind", handler: "app:write:remind" },
    { kind: "clientAction", id: "copy", label: "Copy", action: "x" },
    { id: "skip", label: "Skip", handler: "app:write:skip", payload: { pick: ["id"] } },
    toEdit("open"),
  ];
  test.each<[string, string | undefined, string[]]>([
    ["without one, write and client actions without a payload go", undefined, ["skip", "open"]],
    ["with one, every action stays", "rec-1", ["remind", "copy", "skip", "open"]],
  ])("shown record id: %s", (_what, recordId, kept) => {
    expect(omitActionsDefaultingToShownRecordId(actions, recordId).map(({ id }) => id)).toEqual(
      kept,
    );
  });
});
