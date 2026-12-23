import { describe, expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, mountScreen, screen, waitFor } from "./test-utils.tsx";

type Screen = ProjectionDetailScreenDefinition;

const USER_SECTION = { title: "Session", fields: ["userId"] };
const NOTE_SECTION = {
  kind: "writeForm",
  title: "Add note",
  fieldDefs: { body: { type: "text" } },
  fields: ["body"],
  handler: "sessions:write:add-note",
} as const;
const SEND_SECTION = {
  kind: "writeForm",
  title: "Note to send",
  fieldDefs: { message: { type: "text" } },
  fields: ["message"],
  handler: "sessions:write:save-note",
  submitWith: "save-note",
} as const;
const SAVE_NOTE = {
  kind: "writeHandler",
  id: "save-note",
  label: "Save note",
  handler: "sessions:write:save-note",
} as const;

/** Mounts the session detail and returns the handlers written to, in order. */
function renderSession(
  actions: NonNullable<Screen["actions"]>,
  sections: Screen["layout"]["sections"],
): string[] {
  const writes: string[] = [];
  mountScreen(
    {
      id: "session-detail",
      type: "projectionDetail",
      query: "sessions:query:user-session:detail",
      idParam: "id",
      actions,
      layout: { sections },
    },
    {
      data: { id: "sess-1", userId: "user-42" },
      server: {
        write: async (type) => {
          writes.push(type);
          return { isSuccess: true, data: null };
        },
      },
      feature: { featureName: "sessions" },
      appFeatures: [],
      entityId: "sess-1",
    },
  );
  return writes;
}

function inputOf(fieldName: string): HTMLInputElement {
  const input = screen.queryByTestId(`field-${fieldName}`)?.querySelector("input");
  if (!(input instanceof HTMLInputElement)) throw new Error(`${fieldName} input not rendered yet`);
  return input;
}

async function typeInto(fieldName: string, value: string): Promise<void> {
  fireEvent.change(await waitFor(() => inputOf(fieldName)), { target: { value } });
}

async function clickAction(id: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId(`render-edit-action-${id}`));
    await Promise.resolve();
  });
}

describe("KumikoScreen / projectionDetail actions with unsaved writeForm input", () => {
  const close = {
    kind: "writeHandler",
    id: "close",
    label: "Close",
    handler: "sessions:write:close",
  } as const;
  const renderNoteScreen = () =>
    renderSession([close, SAVE_NOTE], [USER_SECTION, NOTE_SECTION, SEND_SECTION]);

  test("an action that does not submit the typed note asks before discarding it", async () => {
    const writes = renderNoteScreen();
    await typeInto("body", "Typed, not saved");
    await clickAction("close");

    const dialog = await screen.findByTestId("render-edit-action-close-dialog");
    expect(dialog.textContent).toContain("You have unsaved changes in this form.");
    expect(writes).toEqual([]);
  });

  test("without unsaved input the action runs directly", async () => {
    const writes = renderNoteScreen();
    await waitFor(() => screen.getByTestId("render-edit-action-close"));
    await clickAction("close");

    await waitFor(() => expect(writes).toEqual(["sessions:write:close"]));
    expect(screen.queryByTestId("render-edit-action-close-dialog")).toBeNull();
  });

  test("the action that submits the typed form sends it without a discard question", async () => {
    const writes = renderNoteScreen();
    await typeInto("message", "Send this");
    await clickAction("save-note");

    await waitFor(() => expect(writes).toEqual(["sessions:write:save-note"]));
    expect(screen.queryByTestId("render-edit-action-save-note-dialog")).toBeNull();
  });
});

describe("KumikoScreen / projectionDetail submitWith action beside another typed form", () => {
  test("the submitting action still asks when a different form holds unsaved input", async () => {
    const writes = renderSession([SAVE_NOTE], [NOTE_SECTION, SEND_SECTION]);
    await typeInto("body", "Typed note");
    fireEvent.change(inputOf("message"), { target: { value: "Send this" } });
    await clickAction("save-note");

    await screen.findByTestId("render-edit-action-save-note-dialog");
    expect(writes).toEqual([]);
  });
});
