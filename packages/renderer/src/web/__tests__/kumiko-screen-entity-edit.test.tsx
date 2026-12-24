import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import {
  clickSubmitOnceEnabled,
  defaultEnText,
  editScreen,
  failure,
  mountTasks,
  openTasks,
  press,
  storedTask,
  taskEdit,
  taskList,
} from "./_kumiko-screen-helpers.tsx";
import { act, fireEvent, inputOf, screen, typeInto, waitFor } from "./test-utils.tsx";

const stored = { entityId: "task-1", data: storedTask };
const detailQuery = "tasks:query:task:detail";
const listQuery = "tasks:query:task:list";

const TaskCustomFields = (props: {
  entityName: string;
  entityId: string | null;
  initialValues?: Readonly<Record<string, unknown>>;
}) => (
  <div data-testid="task-custom-fields">
    {`${props.entityName}:${props.entityId}:${props.initialValues?.["vendor"]}`}
  </div>
);

describe("KumikoScreen entityEdit: update", () => {
  test("prefills the form and submits {id, version, changes}", async () => {
    const { writes } = await openTasks(editScreen, stored);
    expect(inputOf("title").value).toBe("loaded");

    typeInto("title", "edited-title");
    await clickSubmitOnceEnabled();

    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]).toEqual({
      type: "tasks:write:task:update",
      payload: { id: "task-1", version: 7, changes: { title: "edited-title" } },
    });
  });

  // `id` is not a declared field, so only the forwarded route entityId tells the section it is
  // not in create mode; a hand-made `initial.id` would not cover the real detail path.
  test("an extension section receives the real entity id and the customFields", async () => {
    const customFields = {
      kind: "extension" as const,
      title: "Custom Fields",
      component: { react: { __component: "TaskCustomFields" } },
    };
    await openTasks(
      taskEdit({ layout: { sections: [{ title: "Basics", fields: ["title"] }, customFields] } }),
      {
        entityId: "task-1",
        data: { ...storedTask, customFields: { vendor: "Hetzner" } },
        extensions: { TaskCustomFields },
      },
    );
    expect(screen.getByTestId("task-custom-fields").textContent).toBe("task:task-1:Hetzner");
  });

  test("saving the second record of the same screen sends its own version", async () => {
    // The first record has the higher version.
    const records = [
      { ...storedTask, id: "task-a", version: 7, title: "Alpha" },
      { ...storedTask, id: "task-b", version: 2, title: "Beta" },
    ];
    const { writes, update } = await openTasks(editScreen, {
      entityId: "task-a",
      answers: { [detailQuery]: ({ id }) => records.find((record) => record.id === id) },
    });
    await waitFor(() => expect(inputOf("title").value).toBe("Alpha"));

    update({ entityId: "task-b" });
    await waitFor(() => expect(inputOf("title").value).toBe("Beta"));
    typeInto("title", "Beta 2");
    await clickSubmitOnceEnabled();

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toMatchObject({ id: "task-b", version: 2 });
  });

  test("version_conflict → refetch and merge, input stays, no reload offer", async () => {
    let version = 0;
    await openTasks(editScreen, {
      entityId: "task-1",
      answers: {
        [detailQuery]: () => {
          version += 1;
          return { ...storedTask, version, title: `v${version}` };
        },
      },
      write: () => failure({ code: "version_conflict", httpStatus: 409, message: "stale" }),
    });
    typeInto("title", "edited");
    expect(version).toBe(1);
    await clickSubmitOnceEnabled();

    // The refetch runs by itself; the user keeps the input and is told which field changed.
    await waitFor(() => expect(version).toBe(2));
    await waitFor(() => expect(screen.queryByTestId("render-edit-live-notice")).toBeTruthy());
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-error-reload")).toBeNull();
    expect(inputOf("title").value).toBe("edited");
  });

  test("a server error on a field of an unopened tab opens that tab, no generic banner", async () => {
    const tabs = taskEdit({
      layout: {
        mode: "tabs",
        sections: [
          { id: "basics", title: "Basics", columns: 1, fields: [{ field: "title" }] },
          { id: "details", title: "Details", columns: 1, fields: [{ field: "count" }] },
        ],
      },
    });
    const tooSmall = {
      path: "changes.count",
      code: "too_small",
      i18nKey: "errors.validation.too_small",
    };
    await openTasks(tabs, {
      ...stored,
      write: () => failure({ code: "validation_error", details: { fields: [tooSmall] } }),
    });
    const closedTab = () => screen.getByTestId("field-count").closest("[hidden]");
    expect(closedTab()).not.toBeNull();

    await act(async () => {
      fireEvent.submit(screen.getByTestId("render-edit-form"));
      await Promise.resolve();
    });
    expect(closedTab()).toBeNull();
    screen.getByTestId("field-count-errors");
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
  });
});

describe("KumikoScreen entityEdit: delete and copy link", () => {
  test("Delete opens the confirm dialog, only confirming writes", async () => {
    const { writes } = await openTasks(editScreen, stored);

    await press("render-edit-delete");
    screen.getByTestId("render-edit-delete-dialog");
    expect(writes).toEqual([]);

    await press("render-edit-delete-dialog-confirm");
    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]).toEqual({ type: "tasks:write:task:delete", payload: { id: "task-1" } });
  });

  type Translate = (key: string, params?: Record<string, unknown>) => string;

  async function rejectDelete(
    fields?: { i18nKey: string; params?: Record<string, unknown> }[],
    translate?: Translate,
  ) {
    const view = await openTasks(editScreen, {
      ...stored,
      ...(translate !== undefined && { translate }),
      write: () =>
        failure({
          code: "validation_error",
          i18nKey: "errors.validation.failed",
          i18nParams: { limit: 3 },
          message: "Validation failed",
          ...(fields !== undefined && {
            details: { fields: fields.map((field) => ({ path: "id", code: "custom", ...field })) },
          }),
        }),
    });
    await press("render-edit-delete");
    await press("render-edit-delete-dialog-confirm");
    const key = await screen.findByTestId("render-edit-form-error-key");
    return { ...view, key };
  }

  test("a rejected Delete shows the field error, closes the dialog and does not navigate", async () => {
    const { key, navigated } = await rejectDelete([{ i18nKey: "tasks.errors.delete-blocked" }]);

    expect(key.textContent).toContain("tasks.errors.delete-blocked");
    await waitFor(() => expect(screen.queryByTestId("render-edit-delete-dialog")).toBeNull());
    expect(navigated).toStrictEqual([]);
    expect(screen.queryByTestId("render-edit-delete")).not.toBeNull();
  });

  test("a rejected Delete with several field errors lists all of them", async () => {
    const { key } = await rejectDelete([
      { i18nKey: "tasks.errors.blocked-by-a" },
      { i18nKey: "tasks.errors.blocked-by-b" },
    ]);

    expect(key.textContent).toBe("tasks.errors.blocked-by-a");
    const extras = screen.getAllByTestId("render-edit-form-error-extra");
    expect(extras.map((extra) => extra.textContent)).toEqual(["tasks.errors.blocked-by-b"]);
    const banner = screen.getByTestId("render-edit-form-error");
    expect([key, ...extras].every((line) => banner.contains(line))).toBe(true);
  });

  test("a rejected Delete without field errors shows the top-level message", async () => {
    const { key } = await rejectDelete();
    expect(key.textContent).toContain("Validation failed");
  });

  test("a rejected Delete interpolates its params in the banner", async () => {
    const { key } = await rejectDelete(
      [{ i18nKey: "tasks.errors.too-many", params: { max: 5 } }],
      (text, params) => `${text}|${JSON.stringify(params ?? {})}`,
    );
    expect(key.textContent).toContain('tasks.errors.too-many|{"max":5}');
  });

  // Only the wiring: URL build and clipboard live in renderer/web's RoutedScreen.
  test("Copy-Link fires onCopyLink and shows 'Copied!'", async () => {
    const onCopyLink = mock(() => Promise.resolve());
    await openTasks(editScreen, { ...stored, onCopyLink });

    const button = screen.getByTestId("render-edit-copy-link");
    // Icon + visible label; the accessible name comes from the label text itself.
    expect(button.textContent).toBe("Copy link");
    expect(button.querySelector("svg")).toBeTruthy();
    await press("render-edit-copy-link");
    expect(onCopyLink).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button.textContent).toBe("Copied!"));
  });

  const onCopyLink = () => Promise.resolve();

  test.each([
    ["create mode has nothing to delete", "delete", editScreen, {}],
    ["allowDelete: false removes Delete", "delete", taskEdit({ allowDelete: false }), stored],
    ["create mode has no permalink", "copy-link", editScreen, { onCopyLink }],
    ["without onCopyLink there is no Copy-Link", "copy-link", editScreen, stored],
  ])("%s", async (_name, button, definition, options) => {
    await openTasks(definition, options);
    screen.getByTestId("render-edit-form");
    expect(screen.queryByTestId(`render-edit-${button}`)).toBeNull();
  });
});

describe("KumikoScreen entityEdit: number fields start empty", () => {
  const item = {
    fields: {
      title: { type: "text", required: true },
      quantity: { type: "number" },
      pieces: { type: "number", required: true },
    },
  } as unknown as EntityDefinition;
  const itemEdit = taskEdit({
    layout: { sections: [{ title: "Basics", fields: ["title", "quantity", "pieces"] }] },
  });
  // What the HTTP dispatcher sends: JSON drops undefined values.
  const wireShape = (payload: unknown) => JSON.parse(JSON.stringify(payload));

  test("create: an untouched optional number is not sent, a required one as typed", async () => {
    const { writes } = await openTasks(itemEdit, { entity: item });
    expect(inputOf("quantity").value).toBe("");
    expect(inputOf("pieces").value).toBe("");

    typeInto("title", "Bolt");
    typeInto("pieces", "0");
    await clickSubmitOnceEnabled();

    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]?.type).toBe("tasks:write:task:create");
    expect(wireShape(writes[0]?.payload)).toStrictEqual({ title: "Bolt", pieces: 0 });
  });

  test("update: a stored null stays empty and is not sent with another field", async () => {
    const { writes } = await openTasks(itemEdit, {
      entity: item,
      entityId: "item-1",
      data: { id: "item-1", version: 3, title: "Bolt", quantity: null, pieces: 5 },
    });
    expect(inputOf("quantity").value).toBe("");

    typeInto("title", "Screw");
    await clickSubmitOnceEnabled();

    await waitFor(() => expect(writes.length).toBe(1));
    expect(wireShape(writes[0]?.payload)).toStrictEqual({
      id: "item-1",
      version: 3,
      changes: { title: "Screw" },
    });
  });
});

describe("KumikoScreen entityEdit: unknown record id", () => {
  const gone = { entityId: "gone-id", data: null };
  const translate = (key: string): string => localeDeBundle[key] ?? key;

  test("shows the localized empty state (de) and a way back to the list", async () => {
    const { navigated } = mountTasks(taskEdit(), { ...gone, translate, screens: [taskList()] });

    const state = await screen.findByTestId("kumiko-screen-record-missing");
    expect(state.textContent).toContain("Datensatz nicht gefunden.");
    expect(state.textContent).not.toContain("not found");
    expect(state.textContent).not.toContain("gone-id");

    await press("kumiko-screen-record-missing-back");
    expect(navigated).toEqual([{ screenId: "task-list" }]);
  });

  test("falls back to the English text; no way back without a list screen", async () => {
    mountTasks(taskEdit(), gone);
    const state = await screen.findByTestId("kumiko-screen-record-missing");
    expect(state.textContent).toContain("This record was not found.");
    expect(screen.queryByTestId("kumiko-screen-record-missing-back")).toBeNull();
  });
});

describe("KumikoScreen entityEdit: singleton", () => {
  const singleton: EntityEditScreenDefinition = taskEdit({ singleton: true });

  test("no record yet → empty Create form", async () => {
    const { queries } = await openTasks(singleton);
    expect(inputOf("title").value).toBe("");
    expect(queries).toEqual([{ type: listQuery, payload: { limit: 1 } }]);
  });

  test("an existing record is loaded by the id of the list query", async () => {
    const { queries } = mountTasks(singleton, {
      answers: { [listQuery]: [{ id: "task-1", title: "from-list" }], [detailQuery]: storedTask },
    });
    // Two loading cycles, list then detail; the form must not appear empty in between.
    await screen.findByTestId("render-edit-form");
    expect(inputOf("title").value).toBe("loaded");
    expect(queries).toContainEqual({ type: detailQuery, payload: { id: "task-1" } });
  });

  test.each([
    ["allowCreate: false, singleton", taskEdit({ singleton: true, allowCreate: false })],
    ["allowCreate: false, opened without an id", taskEdit({ allowCreate: false })],
  ])("%s → error banner instead of the Create form", async (_name, definition) => {
    await openTasks(definition);
    expect(screen.queryByTestId("kumiko-screen-create-disabled")).not.toBeNull();
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
  });

  // A `list` handler with stricter roles than `edit` used to go unnoticed here.
  test("a failing list query shows the error banner instead of the Create form", async () => {
    const denied = failure({ code: "access_denied", i18nKey: "errors.access.denied", message: "" });
    await openTasks(singleton, { answers: { [listQuery]: denied } });

    const banner = screen.getByTestId("kumiko-screen-error");
    expect(banner.textContent).toContain(defaultEnText("errors.access.denied"));
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
  });

  // Without a surrounding list the default "back to the list" is a no-op: the form used to stay
  // on the submitted values, and a second submit created a duplicate.
  test("a successful Create switches to the Update form of the new record", async () => {
    let created = false;
    const { writes, queries } = await openTasks(singleton, {
      answers: { [listQuery]: () => (created ? [storedTask] : []), [detailQuery]: storedTask },
      write: () => {
        created = true;
        return { isSuccess: true, data: { id: "task-1" } };
      },
    });
    typeInto("title", "Created title");
    await clickSubmitOnceEnabled();
    await waitFor(() => expect(inputOf("title").value).toBe("loaded"));
    expect(queries).toContainEqual({ type: detailQuery, payload: { id: "task-1" } });

    typeInto("title", "Edited again");
    await clickSubmitOnceEnabled();
    await waitFor(() => expect(writes.length).toBe(2));
    expect(writes.map((write) => write.type)).toEqual([
      "tasks:write:task:create",
      "tasks:write:task:update",
    ]);
  });
});
