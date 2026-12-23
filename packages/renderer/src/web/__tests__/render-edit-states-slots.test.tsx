import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import * as z from "zod";
import type { RenderEditProps } from "../../components/render-edit.tsx";
import type { Dispatcher, FormSnapshot, SubmitResult } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  DraftStorageProvider,
  ExtensionSectionsProvider,
  LocaleProvider,
  RenderEdit,
  type RenderEditChangeState,
  type RenderEditControls,
} from "../../index.ts";
import {
  makeDispatcher,
  makeScreen,
  orderEntity,
  type TestValues,
} from "./_render-edit-helpers.tsx";
import {
  act,
  createFakeDraftStorage,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

type Layout = EntityEditScreenDefinition["layout"];

function renderEdit(
  overrides: Partial<RenderEditProps<TestValues>> = {},
  options: {
    readonly dispatcher?: Dispatcher;
    readonly slots?: Parameters<typeof ExtensionSectionsProvider>[0]["value"];
  } = {},
) {
  return render(
    <DispatcherProvider dispatcher={options.dispatcher ?? makeDispatcher()}>
      <ExtensionSectionsProvider value={options.slots ?? {}}>
        <RenderEdit<TestValues>
          screen={makeScreen()}
          entity={orderEntity}
          featureName="orders"
          initial={{ title: "Acme", count: 1, isUrgent: false }}
          {...(overrides.customSubmit === undefined && { writeCommand: "order:create" })}
          {...overrides}
        />
      </ExtensionSectionsProvider>
    </DispatcherProvider>,
  );
}

const editScreen = (
  id: string,
  layout: Layout,
  extra: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: `orders:screen:${id}`,
  type: "entityEdit",
  entity: "order",
  layout,
  ...extra,
});
const section = (title: string, ...fields: string[]) => ({
  title,
  columns: 1 as const,
  fields: fields.map((field) => ({ field })),
});
const oneSection: Layout = { sections: [section("Basics", "title")] };
const wizardLayout: Layout = {
  mode: "wizard",
  sections: [section("Basics", "title"), section("Details", "count")],
};

const succeedingWrite = () => mock(async () => ({ isSuccess: true, data: { id: "1" } }) as never);
const submitForm = () =>
  act(async () => {
    fireEvent.submit(screen.getByTestId("render-edit-form"));
    await Promise.resolve();
  });
const inputOf = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;
const switchOf = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector('[role="switch"]');
const hiddenAncestor = (field: string) => screen.getByTestId(`field-${field}`).closest("[hidden]");
const submitButton = () => screen.getByTestId("render-edit-submit") as HTMLButtonElement;
const precedes = (first: HTMLElement, second: HTMLElement) =>
  Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("RenderEdit locked state", () => {
  test("disabled renders every field inactive and the submit button inactive", () => {
    renderEdit({ disabled: true });

    expect(inputOf("title").disabled).toBe(true);
    expect(inputOf("count").disabled).toBe(true);
    expect((switchOf("isUrgent") as HTMLButtonElement).disabled).toBe(true);
    expect(submitButton().disabled).toBe(true);
  });

  test("disabled blocks the write even on a direct form submit (Enter key)", async () => {
    const write = succeedingWrite();
    renderEdit({ disabled: true }, { dispatcher: makeDispatcher(write) });

    await submitForm();

    expect(write).not.toHaveBeenCalled();
  });

  test("without disabled, fields and submit stay active (existing behaviour unchanged)", () => {
    renderEdit();

    expect(inputOf("title").disabled).toBe(false);
  });

  test("disabled prevents the Delete button from invoking onDelete", async () => {
    const onDelete = mock(async () => {});
    renderEdit({ onDelete, disabled: true });

    const deleteButton = screen.getByTestId("render-edit-delete") as HTMLButtonElement;
    expect(deleteButton.disabled).toBe(true);
    fireEvent.click(deleteButton);
    expect(screen.queryByTestId("render-edit-delete-dialog")).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
  });

  test("Delete is in the secondary group, Submit in the primary group", () => {
    renderEdit({ onDelete: async () => {} });

    const deleteButton = screen.getByTestId("render-edit-delete");
    expect(deleteButton.closest('[data-testid$="-actions-secondary"]')).not.toBeNull();
    expect(submitButton().closest('[data-testid$="-actions-secondary"]')).toBeNull();
  });

  test("disabled prevents picking a draft candidate from adopting it", async () => {
    const screenDef = editScreen("order-wizard-locked-draftpicker", {
      ...wizardLayout,
      draft: true,
    });
    const candidate = (name: string, savedAt: string) => ({
      id: `${screenDef.id}:new:${name}`,
      draftKey: `${screenDef.id}:new:${name}`,
      stepIndex: 0,
      savedAt,
    });
    const drafts = [
      candidate("draft-1", "2026-01-01T00:00:00Z"),
      candidate("draft-2", "2026-01-02T00:00:00Z"),
    ];
    const dispatcher = createMockDispatcher({
      query: (async (type: string) => {
        if (type === "form-draft:query:list") return { isSuccess: true, data: { drafts } };
        return { isSuccess: true, data: {} };
      }) as Dispatcher["query"],
      write: (async () => ({ isSuccess: true, data: { id: "1" } })) as Dispatcher["write"],
    });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <DraftStorageProvider value={createFakeDraftStorage()}>
          <RenderEdit<TestValues>
            screen={screenDef}
            entity={orderEntity}
            featureName="orders"
            initial={{ title: "", count: 0 }}
            writeCommand="order:create"
            disabled
          />
        </DraftStorageProvider>
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-draft-picker"));
    fireEvent.click(screen.getByTestId(`render-edit-draft-pick-${screenDef.id}:new:draft-2`));

    screen.getByTestId("render-edit-draft-picker");
    expect(inputOf("title").value).toBe("");
  });
});

const submitted: SubmitResult<unknown> = {
  validationBlocked: false,
  isSuccess: true,
  data: { id: "42" },
};

function controlsProbe() {
  let controls: RenderEditControls<TestValues> | undefined;
  return {
    onControlsReady: (ready: RenderEditControls<TestValues>) => {
      controls = ready;
    },
    submit: () => controls?.submit(),
  };
}

/** A customSubmit that stays in flight until `resolve` is called. */
function pendingSubmit() {
  let resolveSubmit: (() => void) | undefined;
  const customSubmit = mock(
    (_snapshot: FormSnapshot<TestValues>): Promise<SubmitResult<unknown>> =>
      new Promise((resolve) => {
        resolveSubmit = () => resolve(submitted);
      }),
  );
  return { customSubmit, resolve: () => resolveSubmit?.() };
}

const resolvedSubmit = () =>
  mock((_snapshot: FormSnapshot<TestValues>) => Promise.resolve(submitted));

describe("RenderEdit hideActions (host-driven action bar)", () => {
  test("hideActions renders the fields but drops RenderEdit's own action bar", () => {
    renderEdit({ hideActions: true });

    expect(screen.getByTestId("field-title").querySelector("input")).toBeTruthy();
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });

  test("without hideActions, the submit button stays (existing behaviour unchanged)", () => {
    renderEdit();

    screen.getByTestId("render-edit-submit");
  });

  test("controls.submit() writes an unchanged, pre-filled form through customSubmit", async () => {
    const customSubmit = resolvedSubmit();
    const onSubmit = mock((_result: SubmitResult<unknown>) => {});
    const probe = controlsProbe();
    renderEdit({ customSubmit, onSubmit, onControlsReady: probe.onControlsReady });

    // Unlike the built-in button, which stays disabled while unchanged, controls.submit()
    // has no such guard and must still write.
    expect(submitButton().disabled).toBe(true);

    await act(async () => {
      await probe.submit();
    });

    expect(customSubmit).toHaveBeenCalledTimes(1);
    const values = { title: "Acme", count: 1, isUrgent: false };
    expect(customSubmit.mock.calls[0]?.[0]?.values).toEqual(values);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      validationBlocked: false,
      isSuccess: true,
      data: { id: "42" },
    });
  });

  test("onChange's submitting is false on mount", () => {
    const seen: RenderEditChangeState<TestValues>[] = [];
    renderEdit({ onChange: (state) => seen.push(state) });

    expect(seen.at(-1)?.submitting).toBe(false);
  });

  test("onChange's submitting is true while a customSubmit is in flight, then false", async () => {
    const { customSubmit, resolve } = pendingSubmit();
    const seen: RenderEditChangeState<TestValues>[] = [];
    const probe = controlsProbe();
    renderEdit({
      customSubmit,
      onChange: (state) => seen.push(state),
      onControlsReady: probe.onControlsReady,
    });

    expect(seen.at(-1)?.submitting).toBe(false);

    let submitPromise: Promise<void> | undefined;
    act(() => {
      submitPromise = probe.submit();
    });

    expect(seen.at(-1)?.submitting).toBe(true);

    await act(async () => {
      resolve();
      await submitPromise;
    });

    expect(seen.at(-1)?.submitting).toBe(false);
  });

  test("a validation-blocked customSubmit never emits submitting: true", () => {
    const customSubmit = resolvedSubmit();
    const seen: RenderEditChangeState<TestValues>[] = [];
    const probe = controlsProbe();
    renderEdit({
      initial: { title: "", count: 1, isUrgent: false },
      schema: z.object({ title: z.string().min(1), count: z.number(), isUrgent: z.boolean() }),
      customSubmit,
      onChange: (state) => seen.push(state),
      onControlsReady: probe.onControlsReady,
    });

    act(() => {
      void probe.submit();
    });

    expect(seen.some((state) => state.submitting)).toBe(false);
    expect(customSubmit).not.toHaveBeenCalled();
  });

  test("a second submit while a customSubmit is in flight is ignored", async () => {
    const { customSubmit, resolve } = pendingSubmit();
    const probe = controlsProbe();
    renderEdit({ customSubmit, onControlsReady: probe.onControlsReady });

    let firstSubmit: Promise<void> | undefined;
    let secondSubmit: Promise<void> | undefined;
    act(() => {
      firstSubmit = probe.submit();
      secondSubmit = probe.submit();
    });

    await act(async () => {
      resolve();
      await Promise.all([firstSubmit, secondSubmit]);
    });

    expect(customSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("RenderEdit fields filter", () => {
  const filterEntity = {
    fields: {
      title: { type: "text", required: true },
      count: { type: "number" },
      notes: { type: "text" },
    },
  } as unknown as EntityDefinition;
  const twoSections = editScreen("order-edit-filter", {
    sections: [
      { title: "Basics", columns: 1, fields: ["title"] },
      { title: "Extra", columns: 2, fields: ["count", "notes"] },
    ],
  });
  const titleAndNotes = z.object({ title: z.string().min(1), notes: z.string().min(1) });

  function renderFiltered(fields: string[], title: string, write = succeedingWrite()) {
    renderEdit(
      {
        screen: twoSections,
        entity: filterEntity,
        initial: { title, count: 0, notes: "" },
        fields,
        ...(title !== "" && { schema: titleAndNotes }),
      },
      { dispatcher: makeDispatcher(write) },
    );
    return write;
  }

  test("fields prop renders only the listed fields; others are absent from the DOM", () => {
    renderFiltered(["title"], "");

    screen.getByTestId("field-title");
    expect(screen.queryByTestId("field-count")).toBeNull();
    expect(screen.queryByTestId("field-notes")).toBeNull();
  });

  test("a section with no fields left after filtering renders no section container", () => {
    renderFiltered(["title"], "");

    screen.getByTestId("section-Basics");
    expect(screen.queryByTestId("section-Extra")).toBeNull();
  });

  test("a schema-required field outside `fields` does not block submit", async () => {
    const write = renderFiltered(["title"], "Acme");

    // `notes` is required and empty but not rendered: the user could not fix it.
    expect(screen.queryByTestId("field-notes")).toBeNull();
    await submitForm();

    expect(write).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
  });

  test("a schema-required field inside `fields` still blocks submit", async () => {
    const write = renderFiltered(["title", "notes"], "Acme");

    screen.getByTestId("field-notes");
    await submitForm();

    expect(write).not.toHaveBeenCalled();
    screen.getByTestId("field-notes-errors");
  });

  // A typo or renamed field must not collapse the validation scope to an empty array, which
  // would filter out all issues and let submit through unvalidated.
  test("fields naming only unknown names falls back to unscoped and blocks submit", async () => {
    const write = renderFiltered(["doesNotExist"], "Acme");

    await submitForm();

    expect(write).not.toHaveBeenCalled();
  });
});

/** An existing order, as the edit screens below load it. */
const storedOrder = {
  initial: { title: "Acme", count: 0, isUrgent: false },
  writeCommand: "order:update",
  entityId: "order-1",
};
const newOrder = { initial: { title: "Acme", count: 0 } };

function TitleChips({ entityId }: { readonly entityId: string | null }): ReactNode {
  return (
    <span data-testid="title-chips" data-entity-id={entityId ?? "(create)"}>
      3 left
    </span>
  );
}

describe("RenderEdit — slots.titleAction", () => {
  function renderTitled(id: string, extra: Partial<RenderEditProps<TestValues>> = {}) {
    const screenDef = editScreen(id, oneSection, {
      description: "Edit the order",
      slots: { titleAction: { react: { __component: "TitleChips" } } },
    });
    renderEdit({ ...storedOrder, screen: screenDef, ...extra }, { slots: { TitleChips } });
    const titleAction = screen.getByTestId("render-edit-form-title-action");
    const chips = screen.getByTestId("title-chips");
    expect(titleAction.contains(chips)).toBe(true);
    expect(chips.getAttribute("data-entity-id")).toBe("order-1");
    return titleAction;
  }

  test("titleAction renders in the title row, next to the title and outside the actions", () => {
    const titleAction = renderTitled("order-edit-title-action");

    const titleRow = titleAction.parentElement;
    expect(titleRow?.contains(screen.getByTestId("render-edit-form-title"))).toBe(true);
    expect(
      screen.getByTestId("render-edit-form-actions").querySelector('[data-testid="title-chips"]'),
    ).toBeNull();
  });

  test("titleAction also renders in the chromeless layout (hideSectionTitles)", () => {
    const titleAction = renderTitled("order-edit-title-action-chromeless", {
      hideSectionTitles: true,
    });

    // Chromeless shell is full-width; the card layout would be max-w-4xl.
    expect(titleAction.closest('[class*="max-w-full"]')).not.toBeNull();
    expect(titleAction.closest('[class*="max-w-4xl"]')).toBeNull();
  });

  test("without titleAction the title row has no action container", () => {
    const screenDef = editScreen("order-edit-plain-title", oneSection, {
      description: "Edit the order",
    });
    renderEdit({ ...storedOrder, screen: screenDef });

    expect(screen.queryByTestId("render-edit-form-title-action")).toBeNull();
  });
});

function HeaderExtra({ entityId }: { readonly entityId: string | null }): ReactNode {
  return (
    <div data-testid="header-extra" data-entity-id={entityId ?? "(create)"}>
      header extra
    </div>
  );
}

describe("RenderEdit — slots.header", () => {
  const slots = { header: { react: { __component: "HeaderExtra" } } };
  const headerScreen = editScreen("order-edit-header", oneSection, { slots });
  const renderHeader = (props: Partial<RenderEditProps<TestValues>>) =>
    renderEdit(props, { slots: { HeaderExtra } });

  test("header slot renders above the section content, not in the actions container", () => {
    renderHeader({ ...storedOrder, screen: headerScreen });

    const header = screen.getByTestId("header-extra");
    expect(precedes(header, screen.getByTestId("field-title"))).toBe(true);
    expect(header.getAttribute("data-entity-id")).toBe("order-1");
    expect(
      screen.getByTestId("render-edit-form-actions").querySelector('[data-testid="header-extra"]'),
    ).toBeNull();
  });

  test("header slot stays visible across wizard steps", async () => {
    const wizard = editScreen("order-wizard-header", wizardLayout, { slots });
    renderHeader({ ...newOrder, screen: wizard });

    screen.getByTestId("header-extra");
    await submitForm();
    screen.getByTestId("header-extra");
  });

  test("header slot renders before a caller-supplied headerRegion", () => {
    renderHeader({
      ...storedOrder,
      screen: headerScreen,
      headerRegion: <div data-testid="host-header-region">host header</div>,
    });

    const header = screen.getByTestId("header-extra");
    expect(precedes(header, screen.getByTestId("host-header-region"))).toBe(true);
  });
});

function FooterExtra({
  entityId,
  hasUnsavedChanges,
  wizardStep,
}: {
  readonly entityId: string | null;
  readonly hasUnsavedChanges?: boolean;
  readonly wizardStep?: { readonly index: number; readonly isLast: boolean };
}): ReactNode {
  return (
    <button
      type="button"
      data-testid="footer-extra"
      data-entity-id={entityId ?? "(create)"}
      data-dirty={String(hasUnsavedChanges === true)}
      data-step={wizardStep !== undefined ? String(wizardStep.index) : "undefined"}
      data-last={wizardStep !== undefined ? String(wizardStep.isLast) : "undefined"}
    >
      extra
    </button>
  );
}

describe("RenderEdit — slots.footer", () => {
  const slots = { footer: { react: { __component: "FooterExtra" } } };
  const footerScreen = editScreen("order-edit-footer", oneSection, { slots });
  const wizardScreen = editScreen("order-wizard-footer", wizardLayout, { slots });
  const renderFooter = (props: Partial<RenderEditProps<TestValues>> = {}) =>
    renderEdit({ ...storedOrder, screen: footerScreen, ...props }, { slots: { FooterExtra } });
  const renderWizard = (screenDef: EntityEditScreenDefinition) =>
    renderEdit({ ...newOrder, screen: screenDef }, { slots: { FooterExtra } });
  const footerAttr = (name: string) => screen.getByTestId("footer-extra").getAttribute(name);

  // The wizard pins only its submit button above the mobile keyboard; a footer-slot mount has
  // no type="submit" of its own, so `footerPrimary` is how it opts into the pinned group.
  test("footerPrimary pins the footer-slot action into the sticky primary group", async () => {
    renderWizard({
      ...wizardScreen,
      slots: { ...wizardScreen.slots, footerPrimary: true },
    });

    await submitForm();
    expect(footerAttr("data-last")).toBe("true");

    const primary = screen.getByTestId("render-edit-form-actions");
    const secondary = screen.getByTestId("render-edit-form-actions-secondary");
    within(primary).getByTestId("footer-extra");
    within(primary).getByTestId("render-edit-submit");
    expect(within(secondary).queryByTestId("footer-extra")).toBeNull();
    within(secondary).getByTestId("render-edit-wizard-back");
    expect(primary.className).toContain("max-sm:fixed");
  });

  test("without footerPrimary the footer-slot action stays in the secondary group", async () => {
    renderWizard(wizardScreen);

    await submitForm();
    expect(footerAttr("data-last")).toBe("true");

    within(screen.getByTestId("render-edit-form-actions-secondary")).getByTestId("footer-extra");
    expect(
      within(screen.getByTestId("render-edit-form-actions")).queryByTestId("footer-extra"),
    ).toBeNull();
  });

  test("renders inside the form actions container, before the submit button", () => {
    renderFooter();

    const actions = screen.getByTestId("render-edit-form-actions");
    const footer = within(actions).getByTestId("footer-extra");
    expect(precedes(footer, within(actions).getByTestId("render-edit-submit"))).toBe(true);
  });

  test("hasUnsavedChanges starts false and flips true after a field change", () => {
    renderFooter();

    expect(footerAttr("data-dirty")).toBe("false");
    fireEvent.change(inputOf("title"), { target: { value: "Acme Corp" } });
    expect(footerAttr("data-dirty")).toBe("true");
  });

  test("entityId is passed through", () => {
    renderFooter({ entityId: "order-77" });

    expect(footerAttr("data-entity-id")).toBe("order-77");
  });

  test("wizardStep reflects the current step and last-step flag, advancing on Next", async () => {
    renderWizard(wizardScreen);

    expect(footerAttr("data-step")).toBe("0");
    expect(footerAttr("data-last")).toBe("false");

    await submitForm();

    expect(footerAttr("data-step")).toBe("1");
    expect(footerAttr("data-last")).toBe("true");
  });

  test("wizardStep is undefined on a non-wizard form", () => {
    renderFooter();

    expect(footerAttr("data-step")).toBe("undefined");
    expect(footerAttr("data-last")).toBe("undefined");
  });

  test("a declared but unregistered footer slot renders nothing; submit stays", () => {
    renderEdit({ ...storedOrder, screen: footerScreen }, { slots: {} });

    expect(screen.queryByTestId("footer-extra")).toBeNull();
    screen.getByTestId("render-edit-submit");
  });

  test("an unregistered footer slot on a read-only screen draws no empty footer strip", () => {
    const readOnlySection = {
      title: "Basics",
      columns: 1 as const,
      fields: [{ field: "title", readOnly: true }],
    };
    const readOnly = { ...footerScreen, layout: { sections: [readOnlySection] } };
    renderEdit({ ...storedOrder, screen: readOnly }, { slots: {} });

    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-actions")).toBeNull();
  });

  test("a screen without slots renders only the pre-existing actions (no extra element)", () => {
    renderEdit({ ...storedOrder, screen: editScreen("order-edit-no-footer", oneSection) });

    const actions = screen.getByTestId("render-edit-form-actions");
    expect(actions.children.length).toBe(1);
    expect(actions.children[0]?.getAttribute("data-testid")).toBe("render-edit-submit");
  });
});

// Tabs mode is safe with required fields on hidden tabs not through per-tab scoping (that would
// skip the field) but because everything is validated and the user is moved to the first error.
describe("RenderEdit tabs mode", () => {
  // Radix Tabs default to activationMode "automatic": the trigger activates on
  // focus, and a synthetic click never moves focus in happy-dom.
  function selectTab(id: string): void {
    const trigger = screen.getByTestId(`render-edit-tabs-${id}`);
    act(() => {
      trigger.focus();
      fireEvent.focus(trigger);
    });
  }

  const tab = (id: string, title: string, ...fields: string[]) => ({
    id,
    ...section(title, ...fields),
  });
  const tabsScreen = editScreen("order-tabs", {
    mode: "tabs",
    sections: [tab("basics", "Basics", "title"), tab("details", "Details", "count")],
  });
  const renderTabs = (props: Partial<RenderEditProps<TestValues>> = {}, dispatcher?: Dispatcher) =>
    renderEdit(
      { screen: tabsScreen, initial: { title: "", count: 0 }, ...props },
      { ...(dispatcher !== undefined && { dispatcher }) },
    );
  const acmeWithoutCount = { initial: { title: "Acme", count: 0 } };

  describe("a section emptied by a create exclusion", () => {
    const excluded = editScreen(
      "order-tabs",
      {
        mode: "tabs",
        sections: [
          tab("basics", "Basics", "title"),
          tab("extra", "Extra", "notes"),
          tab("review", "Review"),
        ],
      },
      { writeExcludedFields: { create: ["notes"], update: ["notes"] } },
    );
    const renderExcluded = (entityId: string | undefined) =>
      renderEdit({
        screen: excluded,
        initial: { title: "T", notes: "stored" },
        writeCommand: "order:write",
        ...(entityId !== undefined && { entityId }),
      });

    test("create renders no tab for it, but keeps a declared-empty review tab", () => {
      renderExcluded(undefined);
      screen.getByTestId("render-edit-tabs-basics");
      expect(screen.queryByTestId("render-edit-tabs-extra")).toBeNull();
      screen.getByTestId("render-edit-tabs-review");
    });

    test("update keeps the tab with the excluded field read-only", () => {
      renderExcluded("42");
      screen.getByTestId("render-edit-tabs-extra");
      const notesInput = inputOf("notes");
      expect(notesInput.disabled || notesInput.readOnly).toBe(true);
    });
  });

  test("renders a tab strip and keeps the inactive tab's fields mounted but hidden", () => {
    renderTabs();

    screen.getByTestId("render-edit-tabs");
    screen.getByTestId("render-edit-tabs-basics");
    screen.getByTestId("render-edit-tabs-details");
    expect(hiddenAncestor("title")).toBeNull();
    // Mounted but inert: that is what lets one submit carry a tab the user never opened.
    expect(hiddenAncestor("count")).not.toBeNull();
  });

  test("the submit button shows on every tab, and there is no wizard Next", () => {
    renderTabs(acmeWithoutCount);

    screen.getByTestId("render-edit-submit");
    expect(screen.queryByTestId("render-edit-wizard-next")).toBeNull();
    expect(screen.queryByTestId("render-edit-wizard-step-label")).toBeNull();
  });

  test("selecting a tab swaps which section is visible", () => {
    renderTabs();

    selectTab("details");

    expect(hiddenAncestor("count")).toBeNull();
    expect(hiddenAncestor("title")).not.toBeNull();
  });

  test("the active tab stays put when a field change hides an earlier tab", () => {
    const conditionalCount = { field: "count", visible: { field: "isUrgent", eq: true } };
    const screenDef = editScreen("order-tabs", {
      mode: "tabs",
      sections: [
        tab("basics", "Basics", "title"),
        { id: "details", title: "Details", columns: 1, fields: [conditionalCount] },
        tab("extra", "Extra", "isUrgent"),
        tab("tail", "Tail", "notes"),
      ],
    });
    renderTabs({ screen: screenDef, initial: { title: "", count: 0, isUrgent: true } });

    selectTab("extra");
    expect(hiddenAncestor("isUrgent")).toBeNull();

    fireEvent.click(switchOf("isUrgent") as HTMLElement);

    expect(screen.queryByTestId("render-edit-tabs-details")).toBeNull();
    expect(hiddenAncestor("isUrgent")).toBeNull();
    expect(hiddenAncestor("notes")).not.toBeNull();
  });

  test("a root-level refine issue blocks submit visibly in a scoped form", async () => {
    const schema = z
      .object({ title: z.string(), count: z.number().optional() })
      .refine((v) => v.title !== "bad", { message: "title must not be bad" });
    renderEdit({ initial: { title: "bad", count: 0, isUrgent: false }, schema });

    await submitForm();

    expect(screen.getAllByTestId("render-edit-root-issue").length).toBeGreaterThan(0);
  });

  test("one submit carries the values of every tab, including one never opened", async () => {
    const writes: { type: string; payload: unknown }[] = [];
    renderTabs(
      {},
      makeDispatcher((async (type: string, payload: unknown) => {
        writes.push({ type, payload });
        return { isSuccess: true, data: { id: "1" } };
      }) as Dispatcher["write"]),
    );

    fireEvent.change(inputOf("title"), { target: { value: "Acme" } });
    selectTab("details");
    fireEvent.change(inputOf("count"), { target: { value: "7" } });
    // Submitting from "basics": "details" is hidden then, its value has to travel anyway.
    selectTab("basics");
    await submitForm();

    expect(writes).toHaveLength(1);
    expect(writes[0]?.payload).toMatchObject({ title: "Acme", count: 7 });
  });

  const rejecting = (...fields: { path: string; code: string; i18nKey: string }[]) =>
    makeDispatcher((async () => ({
      isSuccess: false,
      error: {
        code: "validation_failed",
        httpStatus: 422,
        i18nKey: "kumiko.errors.validation",
        message: "Validation failed",
        details: { fields },
      },
    })) as Dispatcher["write"]);
  const required = "kumiko.errors.required";

  test("a server error on an unopened tab jumps there, banner for a fieldless issue", async () => {
    const dispatcher = rejecting(
      { path: "count", code: "too_small", i18nKey: required },
      { path: "version", code: "custom", i18nKey: "kumiko.errors.stale" },
    );
    renderTabs(acmeWithoutCount, dispatcher);

    await submitForm();

    expect(hiddenAncestor("count")).toBeNull();
    screen.getByTestId("field-count-errors");
    screen.getByTestId("render-edit-form-error");
  });

  test("a server error whose issues all have a rendered field shows no form banner", async () => {
    const dispatcher = rejecting({ path: "count", code: "unique", i18nKey: required });
    renderTabs(acmeWithoutCount, dispatcher);
    expect(hiddenAncestor("count")).not.toBeNull();

    await submitForm();

    expect(hiddenAncestor("count")).toBeNull();
    screen.getByTestId("field-count-errors");
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
  });

  test("a required field on an unopened tab activates that tab, not a silent block", async () => {
    const schema = z.object({ title: z.string().min(1), count: z.number().min(1) });
    const writes: unknown[] = [];
    const dispatcher = makeDispatcher((async (type: string, payload: unknown) => {
      writes.push({ type, payload });
      return { isSuccess: true, data: { id: "1" } };
    }) as Dispatcher["write"]);
    renderTabs({ ...acmeWithoutCount, schema }, dispatcher);

    // The offending field sits on a tab never opened: its error would have nowhere to show.
    expect(hiddenAncestor("count")).not.toBeNull();

    await submitForm();

    expect(writes).toHaveLength(0);
    expect(hiddenAncestor("count")).toBeNull();
    screen.getByTestId("field-count-errors");
    expect(hiddenAncestor("title")).not.toBeNull();
  });

  // Only projectionDetail sets hideSectionTitles and gets one Card per tab; entityEdit tabs keep
  // the ONE head Card with plain Sections, neither per-tab Cards nor a titleless head Card.
  test("stays on the single shared head Card across tabs", () => {
    const { container } = renderTabs();

    expect(container.querySelectorAll('[data-slot="card"]').length).toBe(1);
    expect(container.querySelectorAll('[data-testid^="section-"]').length).toBe(2);
  });
});

describe("RenderEdit screen form (fillScreenHeight)", () => {
  const threeSections = editScreen("order-edit", {
    sections: [section("Basics", "title"), section("Numbers", "count"), section("Notes", "notes")],
  });
  const existing = { title: "Existing", count: 0, isUrgent: false };
  const wizard = (layout: Partial<Layout> = {}) =>
    editScreen("order-wizard", { ...wizardLayout, ...layout } as Layout);

  const renderScreenForm = (props: { entityId?: string; screenDef?: EntityEditScreenDefinition }) =>
    renderEdit({
      screen: props.screenDef ?? threeSections,
      initial: existing,
      writeCommand: props.entityId === undefined ? "order:create" : "order:update",
      fillScreenHeight: true,
      ...(props.entityId !== undefined && { entityId: props.entityId }),
    });
  const changedMarker = () => document.querySelector("[data-testid$='-changed']");
  const unsaved = () => document.querySelector("[data-testid$='-unsaved']");
  const changeTitle = (value: string) => fireEvent.change(inputOf("title"), { target: { value } });

  test("edit mode: changed marker only after a change; footer flips from clean to counted", () => {
    renderScreenForm({ entityId: "order-1" });
    expect(changedMarker()).toBeNull();
    const status = () => unsaved()?.textContent ?? "";
    expect(status()).toContain("No unsaved changes");
    expect(submitButton().disabled).toBe(true);
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();

    changeTitle("Changed");

    expect(changedMarker()).not.toBeNull();
    expect(status()).toContain("1 unsaved change");
    expect(submitButton().textContent).toBe("Save changes");
    expect(submitButton().disabled).toBe(false);
  });

  test("edit mode: Discard restores the loaded values without a server call", () => {
    renderScreenForm({ entityId: "order-1" });
    changeTitle("Changed");
    fireEvent.click(screen.getByTestId("render-edit-discard"));
    expect(inputOf("title").value).toBe("Existing");
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();
    expect(unsaved()?.textContent).toContain("No unsaved changes");
  });

  test("settings-list: section header column plus rows, accent line only on flagged fields", () => {
    const basics = { ...section("Basics", "title", "count"), description: "Core order data" };
    renderEdit({
      ...storedOrder,
      screen: editScreen("order-edit", { variant: "settings-list", sections: [basics] }),
      initial: existing,
      fillScreenHeight: true,
      fieldAccent: (name) => name === "title",
    });
    screen.getByText("Basics");
    screen.getByText("Core order data");
    screen.getByTestId("field-title-accent");
    expect(screen.queryByTestId("field-count-accent")).toBeNull();
  });

  test("settings-list without a shell header: form title moves into the section header", () => {
    const untitled = { columns: 1 as const, fields: [{ field: "title" }] };
    renderScreenForm({
      entityId: "order-1",
      screenDef: {
        ...threeSections,
        layout: { variant: "settings-list", sections: [untitled] },
      },
    });
    expect(document.querySelectorAll("h1, h2").length).toBe(1);
    expect(document.querySelector("section h2")?.textContent).toBe("orders:screen:order-edit");
  });

  test("create mode: no changed marker and no unsaved counter", () => {
    renderScreenForm({});
    changeTitle("Changed");
    expect(changedMarker()).toBeNull();
    expect(unsaved()).toBeNull();
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();
  });

  test("section nav appears from three titled sections", () => {
    renderScreenForm({ entityId: "order-1" });
    const nav = screen.getByTestId("form-section-nav");
    expect(nav.querySelectorAll("button").length).toBe(3);
    expect(nav.querySelector("[aria-current='true']")?.textContent).toBe("Basics");
  });

  test("section nav also lists extension sections and scrolls to them", () => {
    const extension = (title: string, component: string) => ({
      kind: "extension" as const,
      title,
      component: { react: { __component: component } },
    });
    const sections = [
      section("Basics", "title"),
      extension("History", "X"),
      extension("Audit", "Y"),
    ];
    renderScreenForm({
      entityId: "order-1",
      screenDef: editScreen("order-edit", { sections }),
    });
    const buttons = screen.getByTestId("form-section-nav").querySelectorAll("button");
    expect(Array.from(buttons).map((b) => b.textContent)).toEqual(["Basics", "History", "Audit"]);
    expect(document.getElementById("form-section-1")?.textContent).toContain("History");
    expect(document.getElementById("form-section-2")?.textContent).toContain("Audit");
  });

  test("no section nav with only two sections", () => {
    const twoSections = { sections: threeSections.layout.sections?.slice(0, 2) ?? [] };
    renderScreenForm({
      entityId: "order-1",
      screenDef: { ...threeSections, layout: twoSections },
    });
    expect(screen.queryByTestId("form-section-nav")).toBeNull();
  });

  const stepCurrent = (index: number) =>
    screen.getByTestId(`render-edit-wizard-steps-step-${index}`).getAttribute("aria-current");

  test("wizard: vertical step rail with current state and the next title on the button", () => {
    renderScreenForm({ screenDef: wizard() });
    expect(stepCurrent(0)).toBe("step");
    expect(stepCurrent(1)).toBeNull();
    expect(screen.getByTestId("render-edit-wizard-next").textContent).toContain("Details");
  });

  test("wizard: subtitle shows on inactive steps and aside.upNext announces the next", () => {
    const sections = [
      { ...section("Basics", "title"), subtitle: "Name it" },
      { ...section("Details", "count"), subtitle: "Count it" },
    ];
    renderScreenForm({ screenDef: wizard({ wizard: { aside: { upNext: true } }, sections }) });
    expect(screen.queryByTestId("render-edit-wizard-steps-subtitle-0")).toBeNull();
    expect(screen.getByTestId("render-edit-wizard-steps-subtitle-1").textContent).toBe("Count it");
    const upNext = screen.getByTestId("render-edit-wizard-steps-up-next");
    expect(upNext.textContent).toContain("Details");
    expect(upNext.textContent).toContain("Count it");
  });

  test("wizard: no up-next box on the last step or without aside", () => {
    renderScreenForm({ screenDef: wizard() });
    expect(screen.queryByTestId("render-edit-wizard-steps-up-next")).toBeNull();
  });

  test("titleTemplate follows the typed values, falls back to the plain title while empty", () => {
    const bundles = { en: { "orders.title.add": "Add {title}" } };
    render(
      <LocaleProvider resolver={createStaticLocaleResolver()} fallbackBundles={[bundles]}>
        <DispatcherProvider dispatcher={makeDispatcher()}>
          <RenderEdit<TestValues>
            screen={{ ...threeSections, titleTemplate: "orders.title.add" }}
            entity={orderEntity}
            featureName="orders"
            initial={{ title: "" }}
            writeCommand="order:create"
            fillScreenHeight
          />
        </DispatcherProvider>
      </LocaleProvider>,
    );
    const heading = () => screen.getByTestId("render-edit-form-title").textContent;
    expect(heading()).not.toContain("Add");

    changeTitle("Golf");
    expect(heading()).toBe("Add Golf");
  });
});
