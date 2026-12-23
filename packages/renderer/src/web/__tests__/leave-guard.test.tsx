import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import {
  DispatcherProvider,
  type ExtensionSectionProps,
  ExtensionSectionsProvider,
  type FeatureSchema,
  KumikoScreen,
  LeaveGuardDialog,
  NavProvider,
  navigateWithReturnTo,
  RenderEdit,
  useExtensionFormSubmit,
  useNav,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { KumikoLink, useBrowserNavApi } from "../app/nav.tsx";
import { act, createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const taskEntity = {
  fields: { title: { type: "text", required: true } },
} as unknown as EntityDefinition;

const taskScreen: EntityEditScreenDefinition = {
  id: "tasks:screen:task-edit",
  type: "entityEdit",
  entity: "task",
  layout: { sections: [{ title: "Basics", columns: 1, fields: ["title"] }] },
};

type TaskValues = { title: string };

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  return <NavProvider value={useBrowserNavApi()}>{children}</NavProvider>;
}

/** Runs `before`, then navigates to the list. */
function LeaveButton({
  testId,
  before,
}: {
  readonly testId: string;
  readonly before?: () => void;
}): ReactNode {
  const nav = useNav();
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => {
        before?.();
        nav.navigate({ screenId: "list" });
      }}
    >
      go
    </button>
  );
}

const writingDispatcher = () =>
  createMockDispatcher({ write: async () => ({ isSuccess: true, data: { id: "1" } }) });

function TaskForm(
  props: Partial<Parameters<typeof RenderEdit<TaskValues>>[0]> & { readonly onSubmit?: () => void },
): ReactNode {
  return (
    <RenderEdit<TaskValues>
      screen={taskScreen}
      entity={taskEntity}
      featureName="tasks"
      initial={{ title: "" }}
      writeCommand="task:create"
      {...props}
    />
  );
}

function Harness({ onSubmit }: { readonly onSubmit?: () => void }): ReactNode {
  const nav = useNav();
  return (
    <>
      <KumikoLink to={{ screenId: "list" }} data-testid="link-list">
        List
      </KumikoLink>
      <LeaveButton testId="go-list" />
      <DispatcherProvider dispatcher={writingDispatcher()}>
        <TaskForm
          onSubmit={() => {
            onSubmit?.();
            nav.navigate({ screenId: "list" });
          }}
        />
      </DispatcherProvider>
    </>
  );
}

function renderGuarded(children: ReactNode) {
  return render(
    <BrowserNav>
      {children}
      <LeaveGuardDialog />
    </BrowserNav>,
  );
}

const inputOf = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;
const typeTitle = (value: string) => fireEvent.change(inputOf("title"), { target: { value } });
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const clickButton = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const dialog = () => screen.queryByTestId("leave-guard-dialog");
const awaitDialog = () => waitFor(() => screen.getByTestId("leave-guard-dialog"));
const awaitPath = (path: string) => waitFor(() => expect(window.location.pathname).toBe(path));
const urlWithSearch = () => window.location.pathname + window.location.search;

async function expectAsksOnTasks(): Promise<void> {
  await awaitDialog();
  expect(window.location.pathname).toBe("/tasks");
}

async function expectLeavesSilently(): Promise<void> {
  await awaitPath("/list");
  expect(dialog()).toBeNull();
}

function popTo(path: string): void {
  act(() => {
    window.history.replaceState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

function beforeUnloadEvent(): Event {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tasks");
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

/** History is /previous then /tasks, with a dirty form on top. */
function renderDirtyAfterPrevious(): void {
  window.history.replaceState(null, "", "/previous");
  window.history.pushState(null, "", "/tasks");
  renderGuarded(<Harness />);
  typeTitle("draft");
}

describe("leave guard", () => {
  test("a clean form navigates without asking", () => {
    renderGuarded(<Harness />);
    click("link-list");
    expect(window.location.pathname).toBe("/list");
    expect(dialog()).toBeNull();
  });

  test("link click on a dirty form asks first; keeping the form stays on the page", async () => {
    renderGuarded(<Harness />);
    typeTitle("draft");
    click("link-list");
    await expectAsksOnTasks();

    clickButton("Keep editing");
    await waitFor(() => expect(dialog()).toBeNull());
    expect(window.location.pathname).toBe("/tasks");
  });

  test("confirming the dialog navigates", async () => {
    renderGuarded(<Harness />);
    typeTitle("draft");
    click("go-list");

    await awaitDialog();
    clickButton("Discard");
    await awaitPath("/list");
  });

  test("a successful submit clears the form before navigating, so nothing asks", async () => {
    const onSubmit = mock(() => {});
    renderGuarded(<Harness onSubmit={onSubmit} />);
    typeTitle("done");

    await act(async () => {
      fireEvent.submit(screen.getByTestId("render-edit-form"));
      await Promise.resolve();
    });

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(window.location.pathname).toBe("/list");
    expect(dialog()).toBeNull();
  });

  test("browser back on a dirty form restores the URL and asks; confirming goes there", async () => {
    renderDirtyAfterPrevious();

    popTo("/previous");
    await expectAsksOnTasks();

    clickButton("Discard");
    await awaitPath("/previous");
  });

  test("a second Back while asking stacks no entry; confirming steps back once", async () => {
    renderDirtyAfterPrevious();
    popTo("/previous");
    await awaitDialog();
    const lengthWithDialog = window.history.length;

    popTo("/elsewhere");
    expect(window.location.pathname).toBe("/tasks");
    expect(window.history.length).toBe(lengthWithDialog);
    screen.getByTestId("leave-guard-dialog");

    const back = mock(() => {
      window.history.replaceState(null, "", "/previous");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const originalBack = window.history.back.bind(window.history);
    window.history.back = back;
    try {
      clickButton("Discard");
      await awaitPath("/previous");
      expect(back).toHaveBeenCalledTimes(1);
      expect(window.history.length).toBe(lengthWithDialog);
    } finally {
      window.history.back = originalBack;
    }
  });

  test("browser Back is undone by stepping forward; Discard replays it, no extra entry", async () => {
    renderGuarded(<Harness />);
    typeTitle("draft");
    click("go-list");
    await awaitDialog();
    clickButton("Discard");
    await awaitPath("/list");
    const lengthBefore = window.history.length;

    window.history.back();

    await awaitDialog();
    await awaitPath("/list");
    expect(window.history.length).toBe(lengthBefore);

    clickButton("Discard");
    await awaitPath("/tasks");
    expect(window.history.length).toBe(lengthBefore);
    expect(dialog()).toBeNull();
  });

  test("beforeunload is only prevented while the form holds unsaved input", () => {
    renderGuarded(<Harness />);
    expect(beforeUnloadEvent().defaultPrevented).toBe(false);
    typeTitle("draft");
    expect(beforeUnloadEvent().defaultPrevented).toBe(true);
  });

  test("unmounting the form releases the guard", () => {
    const view = renderGuarded(<Harness />);
    typeTitle("draft");
    view.unmount();
    expect(beforeUnloadEvent().defaultPrevented).toBe(false);
  });
});

function SelfSaver({ patch, markSaved }: ExtensionSectionProps): ReactNode {
  return (
    <>
      <button type="button" data-testid="patch-host" onClick={() => patch?.({ title: "changed" })}>
        patch
      </button>
      <LeaveButton testId="save-and-leave" before={() => markSaved?.()} />
      <LeaveButton testId="save-title-and-leave" before={() => markSaved?.(["title"])} />
      <LeaveButton testId="save-other-and-leave" before={() => markSaved?.(["unrelated"])} />
      <LeaveButton testId="leave-without-mark" />
    </>
  );
}

function FooterSaver({ markSaved }: ExtensionSectionProps): ReactNode {
  return (
    <>
      <LeaveButton testId="footer-save-and-leave" before={() => markSaved?.()} />
      <LeaveButton testId="footer-leave-without-mark" />
    </>
  );
}

function DirtySection(): ReactNode {
  useExtensionFormSubmit({ dirty: true, onSubmit: async () => ({ isSuccess: true }) });
  return null;
}

describe("leave guard with an extension section that saves host values itself", () => {
  const publishSection = {
    kind: "extension",
    title: "Publish",
    component: { react: { __component: "SelfSaver" } },
  } as const;
  const otherSection = {
    kind: "extension",
    title: "Other",
    component: { react: { __component: "DirtySection" } },
  } as const;
  const extensionScreen: EntityEditScreenDefinition = {
    ...taskScreen,
    id: "tasks:screen:task-edit-ext",
    layout: { sections: [...taskScreen.layout.sections, publishSection] },
  };
  const footerScreen: EntityEditScreenDefinition = {
    ...taskScreen,
    id: "tasks:screen:task-edit-footer",
    slots: { footer: { react: { __component: "FooterSaver" } } },
  };

  function renderSavingForm(screenDef: EntityEditScreenDefinition): void {
    renderGuarded(
      <DispatcherProvider dispatcher={writingDispatcher()}>
        <ExtensionSectionsProvider value={{ SelfSaver, DirtySection, FooterSaver }}>
          <TaskForm screen={screenDef} writeCommand="task:update" entityId="t-1" />
        </ExtensionSectionsProvider>
      </DispatcherProvider>,
    );
  }

  test.each([
    ["markSaved after patching host values", "save-and-leave"],
    ["markSaved with the written fields", "save-title-and-leave"],
  ])("%s lets the next navigation pass without asking", async (_name, button) => {
    renderSavingForm(extensionScreen);
    click("patch-host");
    click(button);

    await expectLeavesSilently();
  });

  test.each([
    ["markSaved for other fields keeps the patched field unsaved", "save-other-and-leave"],
    ["without markSaved the same patched form", "leave-without-mark"],
  ])("%s: asks before leaving", async (_name, button) => {
    renderSavingForm(extensionScreen);
    click("patch-host");
    click(button);

    await expectAsksOnTasks();
  });

  test("markSaved from one section keeps another section's unsaved input guarded", async () => {
    const sections = [...extensionScreen.layout.sections, otherSection];
    renderSavingForm({ ...extensionScreen, layout: { sections } });
    click("patch-host");
    click("save-and-leave");

    await expectAsksOnTasks();
  });

  test("footer slot: markSaved after the host values changed passes without asking", async () => {
    renderSavingForm(footerScreen);
    typeTitle("changed");
    click("footer-save-and-leave");

    await expectLeavesSilently();
  });

  test("footer slot: without markSaved the dirty form asks before leaving", async () => {
    renderSavingForm(footerScreen);
    typeTitle("changed");
    click("footer-leave-without-mark");

    await expectAsksOnTasks();
  });
});

describe("leave guard on projectionDetail tabs", () => {
  test("switching away from a dirty writeForm tab asks before changing the tab", async () => {
    const noteSection = {
      id: "note",
      kind: "writeForm",
      title: "Add note",
      fieldDefs: { body: { type: "text" } },
      fields: ["body"],
      handler: "sessions:write:add-note",
    } as const;
    const detailScreen: ProjectionDetailScreenDefinition = {
      id: "session-detail",
      type: "projectionDetail",
      query: "sessions:query:user-session:detail",
      idParam: "id",
      layout: {
        mode: "tabs",
        sections: [{ id: "overview", title: "Session", fields: ["userId"] }, noteSection],
      },
    };
    const schema: FeatureSchema = {
      featureName: "sessions",
      entities: {},
      screens: [detailScreen],
    };
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { userId: "user-42" } }),
    });
    const setSearchParams = mock(() => {});
    render(
      <NavProvider value={createStubNav({ searchParams: { tab: "note" }, setSearchParams })}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen schema={schema} qn="sessions:screen:session-detail" entityId="sess-1" />
          <LeaveGuardDialog />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() => screen.getByTestId("write-form-section-submit"));
    fireEvent.change(inputOf("body"), { target: { value: "unsent note" } });

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Session" }), { button: 0 });
    await awaitDialog();
    expect(setSearchParams).not.toHaveBeenCalled();

    clickButton("Discard");
    await waitFor(() => expect(setSearchParams).toHaveBeenCalledWith({ tab: "overview" }));
  });
});

function ReturnToButton(): ReactNode {
  const nav = useNav();
  const goWithReturn = () =>
    navigateWithReturnTo(
      nav,
      { screenId: "list" },
      { screenId: "tasks:screen:task-edit" },
      { flag: "1" },
    );
  return (
    <button type="button" data-testid="go-with-return" onClick={goWithReturn}>
      go
    </button>
  );
}

describe("leave guard on setSearchParams-based navigation", () => {
  function renderWithReturnButton(): void {
    renderGuarded(
      <>
        <ReturnToButton />
        <DispatcherProvider dispatcher={writingDispatcher()}>
          <TaskForm />
        </DispatcherProvider>
      </>,
    );
  }

  const returnFlag = () => new URLSearchParams(window.location.search).get("flag");

  test("a dirty form asks once; keeping the input leaves URL and field untouched", async () => {
    renderWithReturnButton();
    typeTitle("draft");
    click("go-with-return");

    await awaitDialog();
    expect(urlWithSearch()).toBe("/tasks");

    clickButton("Keep editing");
    await waitFor(() => expect(dialog()).toBeNull());
    expect(urlWithSearch()).toBe("/tasks");
    expect(inputOf("title").value).toBe("draft");
  });

  test("confirming navigates and applies the params without a second question", async () => {
    renderWithReturnButton();
    typeTitle("draft");
    click("go-with-return");
    await awaitDialog();

    clickButton("Discard");
    await awaitPath("/list");
    expect(returnFlag()).toBe("1");
    expect(dialog()).toBeNull();
  });

  test("a clean form navigates with params right away", () => {
    renderWithReturnButton();
    click("go-with-return");
    expect(window.location.pathname).toBe("/list");
    expect(returnFlag()).toBe("1");
  });
});

describe("leave guard during an upload", () => {
  const uploadEntity = {
    fields: { title: { type: "text" }, belege: { type: "files", display: "dropzone" } },
  } as unknown as EntityDefinition;
  const plainLayoutScreen: EntityEditScreenDefinition = {
    id: "tasks:screen:task-files",
    type: "entityEdit",
    entity: "task",
    layout: { sections: [{ fields: ["title", "belege"] }] },
  };
  const draftWizardScreen: EntityEditScreenDefinition = {
    ...plainLayoutScreen,
    id: "tasks:screen:task-files-wizard",
    layout: { mode: "wizard", draft: true, sections: [{ fields: ["title", "belege"] }] },
  };

  test.each([
    ["", plainLayoutScreen],
    [" in a draft wizard too", draftWizardScreen],
  ])("a running file upload counts as unsaved input%s", async (_name, screenWithFile) => {
    let resolveUpload: (id: string) => void = () => {};
    let uploadStarted = false;
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
      (() =>
        new Promise<Response>((resolve) => {
          uploadStarted = true;
          resolveUpload = (id) => resolve(new Response(JSON.stringify({ id }), { status: 201 }));
        })) as unknown as typeof fetch,
    );
    try {
      renderGuarded(
        <>
          <LeaveButton testId="go-list" />
          <RenderEdit
            screen={screenWithFile}
            entity={uploadEntity}
            featureName="tasks"
            initial={{ title: "", belege: [] }}
            customSubmit={async () => ({
              isSuccess: true,
              validationBlocked: false,
              data: undefined,
            })}
          />
        </>,
      );
      const fileInput = screen
        .getByTestId("field-belege")
        .querySelector('input[type="file"]') as HTMLInputElement;
      Object.defineProperty(fileInput, "files", {
        value: [new File(["%PDF"], "a.pdf", { type: "application/pdf" })],
        configurable: true,
      });
      fireEvent.change(fileInput);
      await waitFor(() => expect(uploadStarted).toBe(true));

      click("go-list");
      await expectAsksOnTasks();

      clickButton("Keep editing");
      resolveUpload("file-1");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
