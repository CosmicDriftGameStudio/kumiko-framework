import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import {
  DispatcherProvider,
  type ExtensionSectionProps,
  ExtensionSectionsProvider,
  LeaveGuardDialog,
  navigateWithReturnTo,
  RenderEdit,
  useExtensionFormSubmit,
  useNav,
  useUnsavedInputSource,
} from "../../index.ts";
import { KumikoLink } from "../app/nav.tsx";
import { BrowserNav, goTo, param, path, resetUrlAfterEach } from "./_browser-nav-stage.tsx";
import {
  type EditProps,
  editScreen,
  entityWith,
  extensionSection,
  section,
  submitForm,
  type TestValues,
} from "./_render-edit-stage.tsx";
import {
  act,
  createMockDispatcher,
  fireEvent,
  inputOf,
  mountScreen,
  render,
  screen,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

const taskEntity = entityWith({
  title: { type: "text", required: true },
  receipts: { type: "files", display: "dropzone" },
});

/** Runs `before`, then navigates to the list. */
function LeaveButton(props: { readonly testId: string; readonly before?: () => void }): ReactNode {
  const nav = useNav();
  const leave = () => {
    props.before?.();
    nav.navigate({ screenId: "list" });
  };
  return <button type="button" data-testid={props.testId} onClick={leave} />;
}

function LeaveWithParamsButton(): ReactNode {
  const nav = useNav();
  const leave = () =>
    navigateWithReturnTo(nav, { screenId: "list" }, { screenId: "task-edit" }, { flag: "1" });
  return <button type="button" data-testid="go-with-params" onClick={leave} />;
}

function SelfSaver({ patch, markSaved }: ExtensionSectionProps): ReactNode {
  return (
    <>
      <button type="button" data-testid="patch" onClick={() => patch?.({ title: "changed" })} />
      <LeaveButton testId="save-and-go" before={() => markSaved?.()} />
      <LeaveButton testId="save-title-and-go" before={() => markSaved?.(["title"])} />
      <LeaveButton testId="save-other-and-go" before={() => markSaved?.(["unrelated"])} />
    </>
  );
}

function DirtySection(): ReactNode {
  useExtensionFormSubmit({ dirty: true, onSubmit: async () => ({ isSuccess: true }) });
  return null;
}

function TaskForm({ onSubmit, ...props }: EditProps): ReactNode {
  const nav = useNav();
  return (
    <RenderEdit<TestValues>
      screen={editScreen()}
      entity={taskEntity}
      featureName="tasks"
      initial={{ title: "", receipts: [] }}
      writeCommand="task:create"
      onSubmit={(...result) => {
        onSubmit?.(...result);
        nav.navigate({ screenId: "list" });
      }}
      {...props}
    />
  );
}

const write = async () => ({ isSuccess: true as const, data: { id: "1" } });

const showForm = (props: EditProps = {}) =>
  render(
    <BrowserNav>
      <KumikoLink to={{ screenId: "list" }} data-testid="link-list">
        List
      </KumikoLink>
      <LeaveButton testId="go-list" />
      <LeaveWithParamsButton />
      <DispatcherProvider dispatcher={createMockDispatcher({ write })}>
        <ExtensionSectionsProvider value={{ SelfSaver, DirtySection }}>
          <TaskForm {...props} />
        </ExtensionSectionsProvider>
      </DispatcherProvider>
      <LeaveGuardDialog />
    </BrowserNav>,
  );

const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const answer = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const dialog = () => screen.queryByTestId("leave-guard-dialog");
const asked = () => screen.findByTestId("leave-guard-dialog");
const arriveAt = (url: string) => waitFor(() => expect(path()).toBe(url));

function popTo(url: string): void {
  act(() => {
    goTo(url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

function blocksUnload(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => goTo("/tasks"));
resetUrlAfterEach();

const stored = { entityId: "t-1", writeCommand: "task:update" };
const selfSaving = extensionSection("Publish", "SelfSaver");
const withSections = (...more: (typeof selfSaving)[]): EditProps => ({
  ...stored,
  screen: editScreen({ sections: [section("Basics", "title"), selfSaving, ...more] }),
});
const withFooter: EditProps = {
  ...stored,
  screen: editScreen(undefined, {
    slots: { footer: { react: { __component: "SelfSaver" } } },
  }),
};

const untouched = () => {};
const typeDraft = () => typeInto("title", "draft");
// The section writes host values itself, so only its markSaved tells the form they are stored.
const patch = () => click("patch");

type Flow = [name: string, form: EditProps, edit: () => void, leaveBy: string];

describe("leaving a form", () => {
  test.each<Flow>([
    ["clean", {}, untouched, "link-list"],
    ["patched by a section that marks all saved", withSections(), patch, "save-and-go"],
    ["patched and marked saved by field name", withSections(), patch, "save-title-and-go"],
    ["typed into and marked saved by the footer slot", withFooter, typeDraft, "save-and-go"],
  ])("%s: goes to the list without asking", (_name, form, edit, leaveBy) => {
    showForm(form);
    edit();
    click(leaveBy);
    expect([path(), dialog()]).toEqual(["/list", null]);
    expect(param("flag")).toBeNull();
  });

  test("clean, on a jump with params: goes to the list with them", () => {
    showForm();
    click("go-with-params");
    expect([path(), dialog(), param("flag")]).toEqual(["/list", null, "1"]);
  });

  test("a successful submit clears the form before navigating, so nothing asks", async () => {
    const onSubmit = mock(() => {});
    showForm({ onSubmit });
    typeDraft();
    await submitForm();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect([path(), dialog()]).toEqual(["/list", null]);
  });

  const otherDirty = extensionSection("Other", "DirtySection");
  test.each<Flow>([
    ["typed into, by link", {}, typeDraft, "link-list"],
    ["typed into, by a jump with params", {}, typeDraft, "go-with-params"],
    ["patched, only other fields marked saved", withSections(), patch, "save-other-and-go"],
    ["patched, nothing marked saved", withSections(), patch, "go-list"],
    ["marked saved beside a dirty section", withSections(otherDirty), patch, "save-and-go"],
    ["typed into, footer slot marks nothing saved", withFooter, typeDraft, "go-list"],
  ])("%s: asks; Keep editing leaves URL and input alone", async (_name, form, edit, leaveBy) => {
    showForm(form);
    edit();
    const value = inputOf("title").value;
    click(leaveBy);
    await asked();
    expect(path() + window.location.search).toBe("/tasks");

    answer("Keep editing");
    await waitFor(() => expect(dialog()).toBeNull());
    expect(path() + window.location.search).toBe("/tasks");
    expect(inputOf("title").value).toBe(value);
  });

  test.each([
    ["go-list", null],
    ["go-with-params", "1"],
  ])("Discard after %s navigates without a second question", async (leaveBy, flag) => {
    showForm();
    typeDraft();
    click(leaveBy);
    await asked();
    answer("Discard");
    await arriveAt("/list");
    expect(param("flag")).toBe(flag);
    expect(dialog()).toBeNull();
  });

  test("beforeunload is only prevented while the form holds unsaved input", () => {
    const view = showForm();
    expect(blocksUnload()).toBe(false);
    typeDraft();
    expect(blocksUnload()).toBe(true);
    view.unmount();
    expect(blocksUnload()).toBe(false);
  });
});

describe("browser Back on a dirty form", () => {
  /** History is /previous then /tasks, Back leads to /previous. */
  async function goBackFromDraft(): Promise<void> {
    goTo("/previous");
    window.history.pushState(null, "", "/tasks");
    showForm();
    typeDraft();
    popTo("/previous");
    await asked();
    expect(path()).toBe("/tasks");
  }

  test("restores the URL and asks; confirming goes there", async () => {
    await goBackFromDraft();
    answer("Discard");
    await arriveAt("/previous");
  });

  test("a second Back while asking stacks no entry; confirming steps back once", async () => {
    await goBackFromDraft();
    const lengthWithDialog = window.history.length;

    popTo("/elsewhere");
    expect(path()).toBe("/tasks");
    expect(window.history.length).toBe(lengthWithDialog);
    expect(dialog()).not.toBeNull();

    const back = spyOn(window.history, "back").mockImplementation(() => popTo("/previous"));
    try {
      answer("Discard");
      await arriveAt("/previous");
      expect(back).toHaveBeenCalledTimes(1);
      expect(window.history.length).toBe(lengthWithDialog);
    } finally {
      back.mockRestore();
    }
  });

  test("is undone by stepping forward; Discard replays it, no extra entry", async () => {
    showForm();
    typeDraft();
    click("go-list");
    await asked();
    answer("Discard");
    await arriveAt("/list");
    const lengthBefore = window.history.length;

    window.history.back();
    await asked();
    await arriveAt("/list");
    expect(window.history.length).toBe(lengthBefore);

    answer("Discard");
    await arriveAt("/tasks");
    expect(window.history.length).toBe(lengthBefore);
    expect(dialog()).toBeNull();
  });
});

function UncopiedValue(): ReactNode {
  useUnsavedInputSource(() => true, {
    question: {
      title: "Not copied yet",
      body: "The value is gone once you leave.",
      confirm: "Leave anyway",
      cancel: "Back",
    },
  });
  return null;
}

test("a source with its own question shows those texts instead of the discard ones", async () => {
  render(
    <BrowserNav>
      <LeaveButton testId="go-list" />
      <DispatcherProvider dispatcher={createMockDispatcher({ write })}>
        <UncopiedValue />
      </DispatcherProvider>
      <LeaveGuardDialog />
    </BrowserNav>,
  );
  click("go-list");
  await asked();
  screen.getByText("Not copied yet");
  screen.getByText("The value is gone once you leave.");
  screen.getByRole("button", { name: "Back" });
  expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  answer("Leave anyway");
  await arriveAt("/list");
});

test("switching away from a dirty writeForm tab asks before changing the tab", async () => {
  const { searched } = mountScreen(
    {
      id: "session-detail",
      type: "projectionDetail",
      query: "sessions:query:user-session:detail",
      idParam: "id",
      layout: {
        mode: "tabs",
        sections: [
          { id: "overview", title: "Session", fields: ["userId"] },
          {
            id: "note",
            kind: "writeForm",
            title: "Add note",
            fieldDefs: { body: { type: "text" } },
            fields: ["body"],
            handler: "sessions:write:add-note",
          },
        ],
      },
    },
    {
      data: { userId: "user-42" },
      entityId: "sess-1",
      nav: { searchParams: { tab: "note" } },
      frame: (view) => (
        <>
          {view}
          <LeaveGuardDialog />
        </>
      ),
    },
  );
  await screen.findByTestId("write-form-section-submit");
  typeInto("body", "unsent note");

  fireEvent.mouseDown(screen.getByRole("tab", { name: "Session" }), { button: 0 });
  await asked();
  expect(searched).toStrictEqual([]);

  answer("Discard");
  await waitFor(() => expect(searched).toEqual([{ tab: "overview" }]));
});

const fileSection = section("Files", "title", "receipts");
test.each<[string, EntityEditScreenDefinition]>([
  ["", editScreen({ sections: [fileSection] })],
  [" in a draft wizard too", editScreen({ mode: "wizard", draft: true, sections: [fileSection] })],
])("a running file upload counts as unsaved input%s", async (_name, screenWithFile) => {
  const upload = Promise.withResolvers<Response>();
  const fetchSpy = spyOn(globalThis, "fetch").mockReturnValue(upload.promise);
  try {
    showForm({ screen: screenWithFile });
    const field = screen.getByTestId("field-receipts");
    const files = [new File(["%PDF"], "a.pdf", { type: "application/pdf" })];
    const input = field.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files } });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    click("go-list");
    await asked();
    expect(path()).toBe("/tasks");

    answer("Keep editing");
    upload.resolve(Response.json({ id: "file-1" }, { status: 201 }));
  } finally {
    fetchSpy.mockRestore();
  }
});
