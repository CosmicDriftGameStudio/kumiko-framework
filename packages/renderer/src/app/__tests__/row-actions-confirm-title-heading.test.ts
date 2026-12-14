import { describe, expect, mock, test } from "bun:test";
import type { RelatedListToolbarAction } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher, ListRowViewModel } from "../../headless/index.ts";
import type { ActionNotice, ActionNotifier } from "../client-actions.tsx";
import { buildListBulkActions } from "../list-bulk-actions.ts";
import type { NavApi } from "../nav.tsx";
import { buildProjectionRowActions, buildRecordActions } from "../row-actions.ts";
import { buildProjectionToolbarActions } from "../toolbar-actions.ts";

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

const translate = (key: string): string => `t(${key})`;
const dispatcher = {} as Dispatcher;

const writeWithTitle = {
  kind: "writeHandler",
  id: "cancel-sub",
  label: "actions.cancel",
  handler: "subs:write:sub:cancel",
  confirm: "confirm.text",
  confirmTitle: "confirm.title",
} as const;

describe("successMessage on a writeHandler row action", () => {
  const row = { id: "r1", values: { id: "r1" } } as unknown as ListRowViewModel;
  const okDispatcher = {
    write: async () => ({ isSuccess: true, data: {} }),
  } as unknown as Dispatcher;

  function triggerDelete(
    successMessage: string | { key: string; params: Record<string, string> } | undefined,
    notify: ActionNotifier,
    rowValues: Record<string, unknown> = {},
    translateText: (key: string, params?: Readonly<Record<string, unknown>>) => string = translate,
  ) {
    const actions = buildProjectionRowActions({
      rowActions: [
        {
          kind: "writeHandler",
          id: "delete",
          label: "actions.delete",
          handler: "subs:write:sub:delete",
          ...(successMessage !== undefined && { successMessage }),
        },
      ],
      translate: translateText,
      dispatcher: okDispatcher,
      nav,
      refetch: async () => {},
      host: undefined,
      clientActions: { handlers: undefined, notify },
    });
    return actions
      ?.find((a) => a.id === "delete")
      ?.onTrigger({ ...row, values: { ...row.values, ...rowValues } });
  }

  test("the translated message goes to the notifier as a success after the write", async () => {
    const notify = mock((_notice: ActionNotice) => {});
    await triggerDelete("actions.deleted", notify);
    expect(notify).toHaveBeenCalledWith({ tone: "success", text: "t(actions.deleted)" });
  });

  test("a message with row params names the row it acted on", async () => {
    const notify = mock((_notice: ActionNotice) => {});
    await triggerDelete(
      { key: "actions.deleted", params: { name: "name" } },
      notify,
      { name: "n8n Wachstumsteam" },
      (key, params) => `${key}:${String(params?.["name"] ?? "")}`,
    );
    expect(notify).toHaveBeenCalledWith({
      tone: "success",
      text: "actions.deleted:n8n Wachstumsteam",
    });
  });

  test("without a message nothing is announced", async () => {
    const notify = mock((_notice: ActionNotice) => {});
    await triggerDelete(undefined, notify);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("confirmTitle", () => {
  test("a row action carries the translated dialog heading, without it the field is absent", () => {
    const actions = buildProjectionRowActions({
      rowActions: [
        writeWithTitle,
        { kind: "writeHandler", id: "plain", label: "actions.plain", handler: "subs:write:sub:x" },
      ],
      translate,
      dispatcher,
      nav,
      refetch: async () => {},
      host: undefined,
    });
    expect(actions?.find((a) => a.id === "cancel-sub")?.confirmTitle).toBe("t(confirm.title)");
    expect(actions?.find((a) => a.id === "plain")?.confirmTitle).toBeUndefined();
  });

  test("a { key, params } confirmTitle on a row action resolves with the row values", () => {
    const actions = buildProjectionRowActions({
      rowActions: [
        {
          ...writeWithTitle,
          confirmTitle: { key: "confirm.named", params: { name: "title" } },
        },
      ],
      translate: (key, params) => `t(${key},${String(params?.["name"])})`,
      dispatcher,
      nav,
      refetch: async () => {},
      host: undefined,
    });
    const title = actions?.[0]?.confirmTitle;
    expect(typeof title === "function" && title({ id: "r1", values: { title: "Alte" } })).toBe(
      "t(confirm.named,Alte)",
    );
  });

  test("a toolbar writeHandler action carries the translated dialog heading", () => {
    const buttons = buildProjectionToolbarActions({
      toolbarActions: [
        {
          kind: "writeHandler",
          id: "sync",
          label: "actions.sync",
          handler: "subs:write:sub:sync",
          confirm: "confirm.text",
          confirmTitle: "confirm.title",
        },
      ],
      translate,
      dispatcher,
      nav,
      refetch: async () => {},
      host: undefined,
    });
    expect(buttons?.[0]?.confirmTitle).toBe("t(confirm.title)");
  });

  test("a record (header) action carries the translated dialog heading", () => {
    const actions = buildRecordActions({
      actions: [writeWithTitle],
      record: { id: "r1" },
      translate,
      nav,
      host: undefined,
      dispatcher,
      openDrawer: () => {},
      onWriteSuccess: async () => {},
    });
    expect(actions?.[0]?.confirmTitle).toBe("t(confirm.title)");
  });

  test("a record action with a { key, params } confirmTitle fills the placeholders from the record", () => {
    const actions = buildRecordActions({
      actions: [
        { ...writeWithTitle, confirmTitle: { key: "confirm.named", params: { name: "title" } } },
      ],
      record: { id: "r1", title: "Alte" },
      translate: (key, params) => `t(${key},${String(params?.["name"])})`,
      nav,
      host: undefined,
      dispatcher,
      openDrawer: () => {},
      onWriteSuccess: async () => {},
    });
    expect(actions?.[0]?.confirmTitle).toBe("t(confirm.named,Alte)");
  });

  test("a bulk action takes the heading of its row action", () => {
    const bulk = buildListBulkActions({
      bulkActions: [{ id: "bulk-cancel", rowAction: "cancel-sub" }],
      rowActions: [writeWithTitle],
      translate,
      dispatcher,
    });
    expect(bulk[0]?.confirmTitle).toBe("t(confirm.title)");
  });

  test("a bulk action leaves the heading out for a { key, params } title, so the dialog falls back to the label", () => {
    const bulk = buildListBulkActions({
      bulkActions: [{ id: "bulk-cancel", rowAction: "cancel-sub" }],
      rowActions: [
        { ...writeWithTitle, confirmTitle: { key: "confirm.named", params: { name: "title" } } },
      ],
      translate,
      dispatcher,
    });
    expect(bulk[0]?.confirmTitle).toBeUndefined();
  });
});

describe("toolbar drawer headingFields", () => {
  const drawer: RelatedListToolbarAction = {
    kind: "drawer",
    id: "add-note",
    label: "actions.addNote",
    screen: "note-form",
    subtitle: "{caseName}",
    headingFields: ["caseName", "missing"],
  };

  function press(record: Readonly<Record<string, unknown>> | undefined) {
    const openDrawer = mock(() => {});
    const buttons = buildProjectionToolbarActions({
      toolbarActions: [drawer],
      translate,
      dispatcher,
      nav,
      refetch: async () => {},
      host: undefined,
      openDrawer,
      ...(record !== undefined && { record }),
    });
    void buttons?.[0]?.onTrigger();
    return openDrawer;
  }

  test("the parent record feeds the heading values, a missing field becomes an empty string", () => {
    const openDrawer = press({ id: "p1", caseName: "Akte 7" });
    expect(openDrawer).toHaveBeenCalledWith(drawer, undefined, undefined, {
      caseName: "Akte 7",
      missing: "",
    });
  });

  test("without a parent record the drawer opens without heading values", () => {
    const openDrawer = press(undefined);
    expect(openDrawer).toHaveBeenCalledWith(drawer, undefined, undefined, undefined);
  });
});
