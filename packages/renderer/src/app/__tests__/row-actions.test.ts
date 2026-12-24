// Declared actions turned into buttons: on a row, in the header of a record, in the toolbar of a
// list and over several selected rows.

import { describe, expect, mock, test } from "bun:test";
import type {
  FeatureSchema,
  ListRowAction,
  RelatedListToolbarAction,
  RowAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { stubDispatcher } from "../../__tests__/stub-dispatcher.ts";
import { createMockDispatcher, createStubNav } from "../../testing.ts";
import type { ActionNotice } from "../client-actions.tsx";
import { compactHeaderPrimary, primaryHeaderAction } from "../header-actions.ts";
import { buildListBulkActions } from "../list-bulk-actions.ts";
import { buildRecordActions } from "../record-actions.ts";
import { buildProjectionRowActions, rowDisabledPredicate } from "../row-actions.ts";
import { buildProjectionToolbarActions } from "../toolbar-actions.ts";

/** Shows the key and every param value: `t(confirm.named,Old)`. */
const translate = (key: string, params: Readonly<Record<string, unknown>> = {}) =>
  `t(${[key, ...Object.values(params)].join(",")})`;
const common = { translate, nav: createStubNav(), host: undefined };

type RecordOptions = Partial<Parameters<typeof buildRecordActions>[0]>;
const recordActions = (actions: readonly ListRowAction[], options: RecordOptions = {}) =>
  buildRecordActions({
    ...common,
    actions,
    record: { id: "r1" },
    dispatcher: stubDispatcher().dispatcher,
    openDrawer: () => {},
    onWriteSuccess: async () => {},
    ...options,
  }) ?? [];

type ToolbarOptions = Partial<Parameters<typeof buildProjectionToolbarActions>[0]>;
const toolbarActions = (
  actions: readonly RelatedListToolbarAction[],
  options: ToolbarOptions = {},
) =>
  buildProjectionToolbarActions({
    ...common,
    toolbarActions: actions,
    dispatcher: stubDispatcher().dispatcher,
    refetch: async () => {},
    ...options,
  });

type RowOptions = Partial<Parameters<typeof buildProjectionRowActions>[0]>;
const rowActions = (actions: RowOptions["rowActions"], options: RowOptions = {}) =>
  buildProjectionRowActions({
    ...common,
    rowActions: actions,
    dispatcher: stubDispatcher().dispatcher,
    refetch: async () => {},
    ...options,
  }) ?? [];

const cancel = {
  kind: "writeHandler",
  id: "cancel",
  label: "actions.cancel",
  handler: "subs:write:sub:cancel",
  confirm: "confirm.text",
} as const;

describe("successMessage of a row action", () => {
  test.each([
    ["is announced after the write", "actions.deleted", [["success", "t(actions.deleted)"]]],
    [
      "names the row it acted on",
      { key: "actions.deleted", params: { name: "name" } },
      [["success", "t(actions.deleted,Growth team)"]],
    ],
    ["is not announced when there is none", undefined, []],
  ])("%s", async (_what, successMessage, announced) => {
    const notices: ActionNotice[] = [];
    const [action] = rowActions([{ ...cancel, ...(successMessage && { successMessage }) }], {
      clientActions: { handlers: undefined, notify: (notice) => notices.push(notice) },
    });
    await action?.onTrigger({ id: "r1", values: { id: "r1", name: "Growth team" } });
    expect(notices.map(({ tone, text }) => [tone, text])).toEqual(announced);
  });
});

describe("heading of the confirm dialog", () => {
  const titled = { ...cancel, confirmTitle: "confirm.title" };
  const named = { ...cancel, confirmTitle: { key: "confirm.named", params: { name: "title" } } };
  const old = { id: "r1", title: "Old" };
  const bulkTitle = (rowAction: RowAction) =>
    buildListBulkActions({
      ...common,
      bulkActions: [{ id: "bulk-cancel", rowAction: "cancel" }],
      rowActions: [rowAction],
      dispatcher: stubDispatcher().dispatcher,
    })[0]?.confirmTitle;

  test("is translated for a row, a toolbar, a record and a bulk action", () => {
    expect(rowActions([titled])[0]?.confirmTitle).toBe("t(confirm.title)");
    expect(toolbarActions([titled])?.[0]?.confirmTitle).toBe("t(confirm.title)");
    expect(recordActions([titled])[0]?.confirmTitle).toBe("t(confirm.title)");
    expect(bulkTitle(titled)).toBe("t(confirm.title)");
  });

  test("is absent when the action declares none", () => {
    expect(rowActions([cancel])[0]?.confirmTitle).toBeUndefined();
  });

  test("takes its placeholders from the row or the record", () => {
    const rowTitle = rowActions([named])[0]?.confirmTitle;
    if (typeof rowTitle !== "function") throw new Error("the heading does not depend on the row");
    expect(rowTitle({ id: "r1", values: old })).toBe("t(confirm.named,Old)");
    expect(recordActions([named], { record: old })[0]?.confirmTitle).toBe("t(confirm.named,Old)");
  });

  test("with placeholders is left out over several rows, the dialog falls back to the label", () => {
    expect(bulkTitle(named)).toBeUndefined();
  });
});

describe("record actions while the form has unsaved input", () => {
  const actions: readonly ListRowAction[] = [
    { kind: "writeHandler", id: "plain", label: "plain", handler: "app:write:x:archive" },
    { ...cancel, id: "own", confirmLabel: "own.label" },
    { kind: "drawer", id: "drawer", label: "drawer", screen: "form" },
    { kind: "navigate", id: "nav", label: "nav", screen: "other" },
  ];
  const discardChanges = { confirm: "input will be lost", confirmLabel: "Discard and continue" };
  const ownConfirm = "t(confirm.text)";
  const discard = [discardChanges.confirm, discardChanges.confirmLabel];

  test.each([
    [
      "warn before the input is lost, an own text first; navigation warns by itself",
      { discardChanges },
      {
        plain: discard,
        own: [`${ownConfirm}\n\n${discardChanges.confirm}`, discardChanges.confirmLabel],
        drawer: discard,
        nav: [undefined, undefined],
      },
    ],
    [
      "keep only their own confirm without unsaved input",
      {},
      {
        plain: [undefined, undefined],
        own: [ownConfirm, "t(own.label)"],
        drawer: [undefined, undefined],
        nav: [undefined, undefined],
      },
    ],
  ])("%s", (_what, options, confirms) => {
    const built = recordActions(actions, options);
    expect(
      Object.fromEntries(built.map((action) => [action.id, [action.confirm, action.confirmLabel]])),
    ).toEqual(confirms);
  });
});

describe("record actions", () => {
  test("every kind carries its display, an action without one leaves it unset", () => {
    const link = { label: "l", display: "link" } as const;
    const actions: readonly ListRowAction[] = [
      { ...link, kind: "navigate", id: "to-screen", screen: "detail" },
      { ...link, kind: "navigate", id: "to-entity", entity: "order" },
      { ...link, kind: "drawer", id: "drawer", screen: "form" },
      { ...link, id: "write", handler: "x:write:y:z" },
      { ...link, kind: "clientAction", id: "client", action: "noop" },
      { ...link, kind: "download", id: "download", query: "x:query:file" },
      { kind: "navigate", id: "plain", label: "l", screen: "detail" },
    ];
    const built = recordActions(actions, { downloadUrl: () => {} });
    expect(built.map(({ id, display }) => [id, display])).toEqual([
      ...actions.slice(0, -1).map(({ id }) => [id, "link"]),
      ["plain", undefined],
    ]);
    expect(built.at(-1)).not.toHaveProperty("display");
  });

  test("labels take their placeholders from the record", () => {
    const label = { key: "open", params: { name: "guestName" } };
    const built = recordActions(
      [
        { kind: "navigate", id: "guest", label, screen: "app:guest" },
        { id: "archive", label, handler: "shop:write:order:archive" },
        { kind: "navigate", id: "plain", label: "plain", screen: "app:guest" },
      ],
      { record: { id: "r1", guestName: "Anna" } },
    );
    expect(built.map((action) => action.label)).toEqual([
      "t(open,Anna)",
      "t(open,Anna)",
      "t(plain)",
    ]);
  });

  test.each([
    ["the caller's id when the record has none", { name: "x" }, "route-id", "route-id"],
    ["the record's id without one from the caller", { id: "rec-1" }, undefined, "rec-1"],
  ])("a write sends %s", async (_what, record, defaultWritePayloadId, id) => {
    const { dispatcher, writes } = stubDispatcher();
    const [archive] = recordActions([{ id: "archive", label: "l", handler: "x:write:archive" }], {
      record,
      dispatcher,
      ...(defaultWritePayloadId && { defaultWritePayloadId }),
    });
    await archive?.onPress();
    expect(writes.map(({ payload }) => payload)).toEqual([{ id }]);
  });

  describe("download", () => {
    function buildDownload(url: string) {
      const asked: unknown[] = [];
      const downloaded: string[][] = [];
      const dispatcher = createMockDispatcher({
        query: async (type: string, payload: unknown) => {
          asked.push({ type, payload });
          return { isSuccess: true, data: { fileName: "a.pdf", url } };
        },
      });
      const payload = { map: { orderId: "id" } };
      const [action] = recordActions(
        [{ kind: "download", id: "pdf", label: "l", query: "shop:query:order:pdf", payload }],
        { dispatcher, downloadUrl: (...file) => downloaded.push(file) },
      );
      return { action, asked, downloaded };
    }

    test("asks with the mapped payload and hands the file to the downloader", async () => {
      const { action, asked, downloaded } = buildDownload("/files/a.pdf");
      expect(action?.icon).toBe("download");
      await action?.onPress();
      expect(asked).toEqual([{ type: "shop:query:order:pdf", payload: { orderId: "r1" } }]);
      expect(downloaded).toEqual([["a.pdf", "/files/a.pdf"]]);
    });

    test("rejects an unsafe url without downloading", async () => {
      const { action, downloaded } = buildDownload("javascript:alert(1)");
      await expect(Promise.resolve(action?.onPress())).rejects.toBeDefined();
      expect(downloaded).toEqual([]);
    });
  });

  describe("a primary action with a visible condition", () => {
    const actions: readonly RowAction[] = [
      { id: "edit", label: "edit", icon: "pencil", handler: "shop:write:order:edit" },
      {
        id: "terminate",
        label: "terminate",
        icon: "x",
        style: "primary",
        confirm: "sure?",
        handler: "shop:write:order:terminate",
        visible: { field: "status", eq: "active" },
      },
    ];
    const headerFor = (status: string) =>
      recordActions(actions, { record: { id: "rec-1", status } });

    test("leads the desktop and phone header while visible", () => {
      const header = headerFor("active");
      expect(primaryHeaderAction(header, "terminate")?.id).toBe("terminate");
      expect(compactHeaderPrimary(header, "terminate")?.action.id).toBe("terminate");
    });

    test("leaves the lead to edit once hidden", () => {
      const header = headerFor("terminated");
      expect(header.map(({ id }) => id)).toEqual(["edit"]);
      expect(primaryHeaderAction(header, "terminate")?.id).toBe("edit");
      const compact = compactHeaderPrimary(header, "terminate");
      expect(compact?.action.id).toBe("edit");
      expect(compact?.iconOnly).toBe(true);
    });
  });
});

test("the reason of a disabled row takes its placeholders from the row", () => {
  const { isDisabled, disabledReason } = rowDisabledPredicate(
    {
      disabled: { field: "locked", eq: true },
      disabledReason: { key: "reasons.inUse", params: { apps: "appNames" } },
    },
    translate,
  );
  const row = { id: "r1", values: { locked: true, appNames: "Shop, Blog" } };
  expect(isDisabled?.(row)).toBe(true);
  if (typeof disabledReason !== "function") throw new Error("the reason ignores the row");
  expect(disabledReason(row)).toBe("t(reasons.inUse,Shop, Blog)");
});

describe("toolbar actions", () => {
  const caseFile = { id: "p1", name: "Case 7", status: "open" };
  const addNote = {
    kind: "drawer",
    id: "add-note",
    label: "actions.addNote",
    screen: "note-form",
  } as const;
  const closeCase = {
    kind: "writeHandler",
    id: "close-case",
    label: "actions.closeCase",
    handler: "cases:write:case:close",
    payload: { reason: "manual", caseId: "static" },
  } as const;
  const openDetail = { kind: "navigate", id: "open", label: "open", screen: "detail" } as const;
  const mappedNote = { ...addNote, params: { map: { caseName: "name" } } };
  const mappedClose = { ...closeCase, params: { map: { caseId: "id" } } };

  test("a drawer opens with values of the parent record as prefill", () => {
    const openDrawer = mock((..._args: unknown[]) => {});
    toolbarActions([mappedNote], { record: caseFile, openDrawer })?.[0]?.onTrigger();
    expect(openDrawer.mock.calls.map((args) => args.slice(0, 2))).toEqual([
      [mappedNote, { caseName: "Case 7" }],
    ]);
  });

  test.each([
    ["overlaid with values of the parent record", mappedClose, "p1"],
    ["alone without params", closeCase, "static"],
  ])("a write sends its static payload %s", async (_what, action, caseId) => {
    const { dispatcher, writes } = stubDispatcher();
    await toolbarActions([action], { record: caseFile, dispatcher })?.[0]?.onTrigger();
    expect(writes).toEqual([
      { type: "cases:write:case:close", payload: { reason: "manual", caseId } },
    ]);
  });

  test("actions with params stay hidden without a parent record", () => {
    const openDrawer = () => {};
    expect(toolbarActions([mappedNote, mappedClose], { openDrawer })).toBeUndefined();
  });

  test.each([
    ["the parent record", { record: caseFile }, { name: "Case 7", missing: "" }],
    ["nothing without a parent record", {}, undefined],
  ])("headingFields of a drawer are filled from %s", (_what, options, heading) => {
    const headed = { ...addNote, subtitle: "{name}", headingFields: ["name", "missing"] };
    const openDrawer = mock((..._args: unknown[]) => {});
    toolbarActions([headed], { ...options, openDrawer })?.[0]?.onTrigger();
    expect(openDrawer.mock.calls).toEqual([[headed, undefined, undefined, heading]]);
  });

  test("a disabled action stays in the toolbar with its translated reason", () => {
    const [button] =
      toolbarActions([{ ...openDetail, disabled: true, disabledReason: "noPlan" }]) ?? [];
    expect(button?.disabled).toBe(true);
    expect(button?.disabledReason).toBe("t(noPlan)");
  });

  test.each<[string, RelatedListToolbarAction, "plus" | "lock" | undefined]>([
    ["declared, navigate", { ...openDetail, id: "notify", icon: "plus" }, "plus"],
    ["declared, drawer", { ...addNote, id: "notify", icon: "lock" }, "lock"],
    ["declared, write", { ...closeCase, id: "notify", icon: "lock" }, "lock"],
    ["derived from the id, navigate", { ...openDetail, id: "create" }, "plus"],
    ["derived from the id, write", { ...closeCase, id: "create" }, "plus"],
    ["none for an unknown id, navigate", { ...openDetail, id: "notify" }, undefined],
    ["none for an unknown id, write", { ...closeCase, id: "notify" }, undefined],
  ])("icon: %s", (_what, action, icon) => {
    const buttons = toolbarActions([action], { record: {}, openDrawer: () => {} });
    expect(buttons?.map((button) => button.icon)).toStrictEqual([icon]);
  });

  test.each([
    ["there is no record to check", {}, undefined],
    ["the record meets it", { record: { status: "open" } }, ["open"]],
    ["the record fails it", { record: { status: "closed" } }, undefined],
  ])("a visible condition when %s", (_what, options, ids) => {
    const conditional = { ...openDetail, visible: { field: "status", eq: "open" } };
    expect(toolbarActions([conditional], options)?.map(({ id }) => id)).toEqual(ids);
  });

  test.each([
    ["User", ["orders"]],
    ["Admin", ["audit", "orders"]],
  ])("%s sees only actions whose target screen is open to them", (role, ids) => {
    const list = { type: "projectionList", query: "q", columns: [] } as const;
    const shop: FeatureSchema = {
      featureName: "shop",
      entities: {},
      screens: [
        { ...list, id: "shop:screen:audit", access: { roles: ["Admin"] } },
        { ...list, id: "shop:screen:orders" },
      ],
    };
    const links = ["audit", "orders"].map((id) => ({ ...openDetail, id, screen: id }));
    const access = { appFeatures: [shop], userRoles: [role] };
    expect(toolbarActions(links, { access })?.map(({ id }) => id)).toEqual(ids);
  });
});
