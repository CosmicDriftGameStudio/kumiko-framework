// Unit tests for the projectionDetail screen type (read-only single-row inspector), which the
// E2E generator skips explicitly because it has no CRUD.

import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
  SecretMintScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import type { QueryResult } from "../../headless/index.ts";
import { isRecord } from "../../headless/is-record.ts";
import type { ExtensionSectionProps, FeatureSchema, NavApi, NavTarget } from "../../index.ts";
import {
  DispatcherProvider,
  ExtensionSectionsProvider,
  KumikoScreen,
  NavProvider,
  useDispatcher,
  usePrimitives,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import { BareFormProvider } from "../primitives/index.tsx";
import {
  act,
  createMockDispatcher,
  fireEvent,
  type MockQueryHandler,
  type MockWriteHandler,
  type MountScreenOptions,
  mountScreen,
  render,
  renderWithSidebar,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

type DetailScreen = ProjectionDetailScreenDefinition;
type Section = DetailScreen["layout"]["sections"][number];

const detailScreen: DetailScreen = {
  id: "session-detail",
  type: "projectionDetail",
  query: "sessions:query:user-session:detail",
  idParam: "id",
  layout: { sections: [{ title: "Session", fields: ["userId", "createdAt"] }] },
  fieldLabels: {
    userId: "sessions.detail.field.userId",
    createdAt: "sessions.detail.field.createdAt",
  },
};

const record = { userId: "user-42", createdAt: "2026-07-01T00:00:00Z" };
const paymentsQuery = "sessions:query:user-session:payments";
const paymentRows = [{ id: "pay-1", amount: "42" }];
const openUser = {
  kind: "navigate" as const,
  id: "open-user",
  label: "sessions.detail.action.openUser",
  screen: "user-detail",
};
const overviewTab: Section = { id: "overview", title: "Session", fields: ["userId"] };
const metaTab: Section = { id: "meta", title: "Meta", fields: ["createdAt"] };
const paymentsSection = {
  kind: "relatedList" as const,
  title: "Payments",
  query: paymentsQuery,
  columns: [{ field: "amount", label: "Amount" }],
};
const notesExtension = {
  kind: "extension" as const,
  title: "Notes",
  component: { react: { __component: "SessionNotes" } },
  entityName: "user-session",
};

const detail = (overrides: Partial<DetailScreen>): DetailScreen => ({
  ...detailScreen,
  ...overrides,
});
const withSections = (...extra: Section[]): DetailScreen =>
  detail({ layout: { sections: [...detailScreen.layout.sections, ...extra] } });
const tabbed = (...sections: Section[]): DetailScreen =>
  detail({ layout: { mode: "tabs", sections } });

/** mountScreen on record "sess-1" of feature `sessions`, every query answering with `record`. */
function mount(
  definition: ScreenDefinition = detailScreen,
  { screens = [], ...options }: MountScreenOptions & { screens?: FeatureSchema["screens"] } = {},
) {
  return mountScreen(definition, {
    data: record,
    entityId: "sess-1",
    feature: { featureName: "sessions", screens },
    appFeatures: [],
    ...options,
  });
}

const formLoaded = () => screen.findByTestId("render-edit-form");
const cards = (container: HTMLElement) => container.querySelectorAll('[data-slot="card"]');

function inputIn(container: HTMLElement, testId: string): HTMLInputElement {
  const input = within(container).getByTestId(testId).querySelector("input");
  if (input === null) throw new Error(`expected an <input> inside ${testId}`);
  return input;
}

function expectBefore(first: HTMLElement, second: HTMLElement): void {
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe("KumikoScreen / projectionDetail", () => {
  test("fetches the row via idParam and renders it read-only, no submit button", async () => {
    mount(detailScreen, {
      server: {
        query: async (_qn, payload) => {
          expect(payload).toEqual({ id: "sess-1" });
          return { isSuccess: true, data: record };
        },
      },
    });

    await formLoaded();
    // Text display by default: a readOnly field renders plain text, not a disabled Input.
    expect(screen.getByTestId("field-userId").textContent).toContain("user-42");
    expect(screen.getByTestId("field-userId").querySelector("input")).toBeNull();
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });

  // The shim stamps every field as type:"text", so field.renderer is the only per-type format.
  test("field.renderer formats a value past the shim's synthesized type:'text' field", async () => {
    mount(
      detail({
        layout: {
          sections: [
            {
              title: "Session",
              fields: ["userId", { field: "createdAt", renderer: { format: "timestamp" } }],
            },
          ],
        },
      }),
    );

    await formLoaded();
    const rendered = screen.getByTestId("field-value-createdAt").textContent;
    expect(rendered).not.toBe("2026-07-01T00:00:00Z");
    expect(rendered).not.toBe("");
  });

  // The shim rebuilds `layout` from `sections`; a naive rebuild would drop `width`.
  test("layout.width survives the projectionDetail → entityEdit shim", async () => {
    mount(detail({ layout: { ...detailScreen.layout, width: "full" } }));
    expect((await formLoaded()).querySelector(".max-w-full")).not.toBeNull();
  });

  test("missing entityId shows an error banner instead of crashing", async () => {
    let resolveQuery: (value: QueryResult) => void = () => {};
    mount(detailScreen, {
      entityId: undefined,
      server: {
        query: () =>
          new Promise<QueryResult>((resolve) => {
            resolveQuery = resolve;
          }),
      },
    });

    screen.getByTestId("kumiko-screen-projection-detail-missing-id");

    // useQuery's effect fired anyway (unconditional hook): settle it before unmount.
    await act(async () => {
      resolveQuery({ isSuccess: true, data: {} });
      await Promise.resolve();
    });
  });

  test("record not found shows the not-found empty state", async () => {
    mount(detailScreen, { data: null, entityId: "sess-missing" });
    await screen.findByTestId("kumiko-screen-record-missing");
  });

  const listed = detail({ listScreenId: "session-list" });
  const caller: DetailScreen = {
    id: "account-detail",
    type: "projectionDetail",
    query: "sessions:query:account:detail",
    idParam: "id",
    layout: { sections: [{ title: "Account", fields: ["name"] }] },
  };
  const toCaller = { screenId: "account-detail", entityId: "acc-1" };
  const returnTo = { returnTo: "account-detail/acc-1" };

  test.each<[string, DetailScreen, Record<string, string>, NavTarget]>([
    ["with returnTo it goes to the caller, not the list", listed, returnTo, toCaller],
    ["with returnTo and no list screen it still offers it", detailScreen, returnTo, toCaller],
    ["without returnTo it goes to the listScreenId", listed, {}, { screenId: "session-list" }],
  ])("record-not-found back button: %s", async (_name, definition, searchParams, target) => {
    const navigated: NavTarget[] = [];
    mount(definition, {
      data: null,
      entityId: "sess-missing",
      screens: [caller],
      // Inside an app, unlike the other cases: the button checks which targets the app knows.
      appFeatures: undefined,
      nav: {
        route: { screenId: "session-detail" },
        navigate: (to) => navigated.push(to),
        searchParams,
      },
    });
    fireEvent.click(await screen.findByTestId("kumiko-screen-record-missing-back"));
    expect(navigated).toEqual([target]);
  });

  // No write path means nothing to discard; back navigation is the breadcrumb's job. Declared
  // actions once disappeared along with a footer hidden to get rid of Cancel.
  test.each<[string, Partial<DetailScreen>, string]>([
    ["even when listScreenId is set", {}, "render-edit-form"],
    [
      "while declared actions still render",
      { actions: [openUser] },
      "render-edit-action-open-user",
    ],
  ])("never shows Cancel, %s", async (_name, overrides, loadedTestId) => {
    mount(detail({ listScreenId: "session-list", ...overrides }));
    await screen.findByTestId(loadedTestId);
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
  });

  test("valueDisplay:'form' opts back into the disabled-Input look", async () => {
    mount(detail({ valueDisplay: "form" }));
    await formLoaded();
    const userIdInput = screen.getByTestId("field-userId").querySelector("input");
    expect(userIdInput?.value).toBe("user-42");
    expect(userIdInput?.disabled).toBe(true);
  });
});

// relatedList sections run their own query against the record's id, apart from the detail query.
describe("KumikoScreen / projectionDetail relatedList section", () => {
  const clickable = { ...paymentsSection, rowClick: { entity: "payment" } };

  function paymentsServer(rows: readonly Record<string, unknown>[]) {
    const calls: { type: string; payload: unknown }[] = [];
    const query: MockQueryHandler = async (type, payload) => {
      calls.push({ type, payload });
      const data = type === detailScreen.query ? record : { rows, nextCursor: null };
      return { isSuccess: true, data };
    };
    return { calls, query };
  }

  test("queries with the entityId as default parentParam `id`, parent stays read-only", async () => {
    const { calls, query } = paymentsServer(paymentRows);
    mount(withSections(clickable), { server: { query } });

    await screen.findByTestId("row-pay-1");

    // The shim's isFieldsEditSection flip must not regress the structural readOnly proof.
    expect(screen.getByTestId("field-userId").querySelector("input")).toBeNull();
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
    expect(calls.find((c) => c.type === paymentsQuery)?.payload).toEqual({ id: "sess-1" });
    expect(screen.getByTestId("cell-pay-1-amount").textContent).toBe("42");
  });

  test("a custom parentParam sends the entityId under that key instead of `id`", async () => {
    const { calls, query } = paymentsServer([]);
    mount(withSections({ ...clickable, parentParam: "sessionId" }), { server: { query } });

    await waitFor(() => expect(calls.some((c) => c.type === paymentsQuery)).toBe(true));
    expect(calls.find((c) => c.type === paymentsQuery)?.payload).toEqual({ sessionId: "sess-1" });
  });

  test.each<[string, Section, NavTarget | undefined]>([
    ["with rowClick navigates to the ObjectTarget", clickable, { entity: "payment", id: "pay-1" }],
    ["without rowClick does not navigate", paymentsSection, undefined],
  ])("clicking a row %s", async (_name, section, target) => {
    let navigated: NavTarget | undefined;
    mount(withSections(section), {
      server: { query: paymentsServer(paymentRows).query },
      nav: {
        navigate: (to) => {
          navigated = to;
        },
      },
    });

    fireEvent.click(await screen.findByTestId("row-pay-1"));

    expect(navigated).toEqual(target);
  });
});

function SessionNotes({ entityName, entityId }: ExtensionSectionProps): ReactNode {
  return (
    <div data-testid="session-notes">
      {entityName}:{entityId ?? "(none)"}
    </div>
  );
}

// Extension sections without contributesToFormSubmit persist themselves and are allowed here.
describe("KumikoScreen / projectionDetail extension section", () => {
  const extensions = { SessionNotes };
  const notesTabs = tabbed(overviewTab, { id: "notes", ...notesExtension });

  test("receives the entityId and the declared entityName, no submit button", async () => {
    mount(withSections(notesExtension), { extensions });

    await formLoaded();
    // The declared entityName must win over the shim's placeholder, or the section would
    // filter and write against the wrong entity.
    expect(screen.getByTestId("session-notes").textContent).toBe("user-session:sess-1");
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });

  // Zero fields synthesized: the same shape as a fieldless secretMint form, which has a submit.
  test("a layout of only extension sections still renders no submit button", async () => {
    mount(detail({ layout: { sections: [notesExtension] } }), { extensions });
    await screen.findByTestId("session-notes");
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });

  test("a fieldless secretMint form keeps its submit button enabled", async () => {
    const fieldlessMint: SecretMintScreenDefinition = {
      id: "mint-token",
      type: "secretMint",
      handler: "shop:write:token:mint",
      fields: {},
      layout: { sections: [{ title: "Mint", fields: [] }] },
      reveal: { fields: [{ field: "token", label: "Token" }] },
    };
    mountScreen(fieldlessMint, { feature: { featureName: "shop" }, appFeatures: [] });

    const submit = await screen.findByTestId("render-edit-submit");
    expect((submit as HTMLButtonElement).disabled).toBe(false);
  });

  test("tabs: mounts only while its tab is active", async () => {
    const { unmount } = mount(notesTabs, { extensions, nav: {} });
    await formLoaded();
    expect(screen.queryByTestId("session-notes")).toBeNull();
    unmount();

    mount(notesTabs, { extensions, nav: { searchParams: { tab: "notes" } } });
    await screen.findByTestId("session-notes");
    expect(screen.getByTestId("session-notes").textContent).toBe("user-session:sess-1");
    expect(screen.queryByTestId("field-userId")).toBeNull();
    // The tab strip already labels the panel; the section must not repeat it.
    expect(within(screen.getByTestId("section-extension-Notes")).queryByText("Notes")).toBeNull();
  });

  test("tabs: the active extension tab renders in an unframed padded panel", async () => {
    const { container } = mount(notesTabs, {
      extensions,
      nav: { searchParams: { tab: "notes" } },
    });
    await screen.findByTestId("session-notes");
    const panel = screen.getByTestId("session-notes").closest('[data-slot="card"]');
    expect(panel).not.toBeNull();
    expect(panel?.className).not.toContain("bg-card");
    expect(panel?.className).not.toContain("shadow");
    expect(panel?.innerHTML).toContain("p-[var(--card-padding)]");
    expect(cards(container)).toHaveLength(1);
    // The tab strip already labels the panel (only one "Notes" on screen).
    expect(screen.getAllByText("Notes")).toHaveLength(1);
  });
});

describe("KumikoScreen / projectionDetail tabs layout", () => {
  const noteCountBadge = "kumiko-screen-projection-detail-tabs-notes-count";
  const countedNotes = tabbed(
    { id: "overview", title: "Overview", fields: ["userId"] },
    {
      id: "notes",
      kind: "relatedList",
      title: "Notes",
      query: "sessions:query:note:list",
      columns: ["id"],
      count: true,
    },
  );
  const noteTotal = (total: number) => ({
    isSuccess: true as const,
    data: { rows: [], nextCursor: null, total },
  });

  test("with a header: the head card plus one card for the active tab's fields", async () => {
    const definition = tabbed({ id: "overview", title: "Overview", fields: ["userId"] }, metaTab);
    const { container } = mount({ ...definition, header: { title: "userId" } });
    await formLoaded();
    expect(cards(container)).toHaveLength(2);
  });

  test("the active relatedList tab runs full-bleed without a Card frame", async () => {
    const { container } = mount(tabbed(overviewTab, { id: "payments", ...paymentsSection }), {
      nav: { searchParams: { tab: "payments" } },
      server: {
        query: async (type) =>
          type === detailScreen.query
            ? { isSuccess: true, data: record }
            : { isSuccess: true, data: { rows: paymentRows, nextCursor: null } },
      },
    });
    await screen.findByTestId("row-pay-1");
    expect(container.querySelector('[data-slot="card"]')).toBeNull();
    expect(screen.getByTestId("row-pay-1").closest(".p-6")).toBeNull();
  });

  test("the active writeForm tab renders inside the same Card frame as other tabs", async () => {
    const noteTab: Section = {
      id: "note",
      kind: "writeForm",
      title: "Add note",
      fieldDefs: { body: { type: "text" } },
      fields: ["body"],
      handler: "sessions:write:add-note",
    };
    const { container } = mount(tabbed(overviewTab, noteTab), {
      nav: { searchParams: { tab: "note" } },
    });
    const submit = await screen.findByTestId("write-form-section-submit");
    expect(cards(container)).toHaveLength(1);
    // The tab is the whole page, so its submit sits in the form footer, not the title row.
    expect(submit.closest('[data-testid^="render-edit-form-actions"]')).not.toBeNull();
  });

  test("countField: the tab label carries the record's count, other tabs stay unchanged", async () => {
    mount(
      tabbed(
        { id: "overview", title: "Overview", fields: ["userId"], countField: "openCount" },
        metaTab,
      ),
      { data: { ...record, openCount: 3 } },
    );
    await formLoaded();
    expect(
      screen.getByTestId("kumiko-screen-projection-detail-tabs-overview-count").textContent,
    ).toBe("3");
    expect(screen.queryByTestId("kumiko-screen-projection-detail-tabs-meta-count")).toBeNull();
  });

  test("relatedList count: badge is the query's total, asked with limit 1 and totalCount", async () => {
    const noteCountPayloads: unknown[] = [];
    mount(countedNotes, {
      server: {
        query: async (qn, payload) => {
          if (qn !== "sessions:query:note:list") return { isSuccess: true, data: record };
          noteCountPayloads.push(payload);
          return noteTotal(5);
        },
      },
    });

    await waitFor(() => expect(screen.getByTestId(noteCountBadge).textContent).toBe("5"));
    expect(noteCountPayloads[0]).toEqual({ id: "sess-1", limit: 1, totalCount: true });
    expect(screen.queryByTestId("kumiko-screen-projection-detail-tabs-overview-count")).toBeNull();
  });

  test("relatedList count badge of the previous record disappears on the next record", async () => {
    let resolveSecondRecord: () => void = () => {};
    const view = mount(countedNotes, {
      server: {
        query: async (qn, payload) => {
          if (qn !== "sessions:query:note:list") return { isSuccess: true, data: record };
          if (!isRecord(payload) || payload["id"] !== "sess-2") return noteTotal(5);
          await new Promise<void>((resolve) => {
            resolveSecondRecord = resolve;
          });
          return noteTotal(2);
        },
      },
    });
    await waitFor(() => expect(screen.getByTestId(noteCountBadge).textContent).toBe("5"));

    view.update({ entityId: "sess-2" });
    await waitFor(() => expect(screen.queryByTestId(noteCountBadge)).toBeNull());
    await act(async () => {
      resolveSecondRecord();
    });
    await waitFor(() => expect(screen.getByTestId(noteCountBadge).textContent).toBe("2"));
  });

  test("no sections left (all relatedList tabs stripped) renders without crashing", async () => {
    mount(tabbed());
    await formLoaded();
    expect(screen.queryAllByTestId(/^kumiko-screen-projection-detail-tabs-/)).toHaveLength(0);
  });
});

async function typeNoteAndSubmit(drawer: HTMLElement): Promise<void> {
  const noteInput = inputIn(drawer, "field-note");
  await act(async () => {
    fireEvent.change(noteInput, { target: { value: "hello" } });
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId("render-edit-submit"));
  });
}

function noteForm(id: string, recordField: string): ActionFormScreenDefinition {
  return {
    id,
    type: "actionForm",
    handler: `sessions:write:${id}`,
    fields: { [recordField]: { type: "text" }, note: { type: "text", required: true } },
    layout: { sections: [{ fields: [recordField, "note"] }] },
  };
}

describe("KumikoScreen / projectionDetail drawer actions", () => {
  test("a screen action opens the Drawer prefilled, submit closes it and reloads", async () => {
    let queryCallCount = 0;
    const definition = detail({
      actions: [
        {
          kind: "drawer",
          id: "add-note",
          label: "actions.addNote",
          screen: "session-note-drawer",
          params: { pick: ["userId"] },
        },
      ],
    });
    mount(definition, {
      screens: [noteForm("session-note-drawer", "userId")],
      server: {
        query: async () => {
          queryCallCount += 1;
          return { isSuccess: true, data: record };
        },
      },
    });
    await formLoaded();
    expect(screen.queryByTestId("field-note")).toBeNull();

    fireEvent.click(screen.getByTestId("render-edit-action-add-note"));
    // Outer RenderEdit and the drawer's own are both mounted, so queries are scoped.
    const drawer = () => screen.getByTestId("toolbar-drawer-add-note");
    await waitFor(() => within(drawer()).getByTestId("field-note"));
    expect(inputIn(drawer(), "field-userId").value).toBe("user-42");
    const queryCallsBeforeSubmit = queryCallCount;

    await typeNoteAndSubmit(drawer());

    await waitFor(() => expect(screen.queryByTestId("field-note")).toBeNull());
    await waitFor(() => expect(queryCallCount).toBeGreaterThan(queryCallsBeforeSubmit));
    expect(screen.getByTestId("field-userId").textContent).toContain("user-42");
  });

  test("a relatedList row action opens it prefilled from the row and refetches", async () => {
    let paymentsQueryCount = 0;
    const annotatable = withSections({
      ...paymentsSection,
      rowActions: [
        {
          kind: "drawer" as const,
          id: "annotate",
          label: "actions.annotate",
          screen: "payment-note",
          params: { map: { paymentId: "id" } },
        },
      ],
    });
    mount(annotatable, {
      screens: [noteForm("payment-note", "paymentId")],
      server: {
        query: async (type) => {
          if (type === paymentsQuery) paymentsQueryCount += 1;
          return type === detailScreen.query
            ? { isSuccess: true, data: record }
            : { isSuccess: true, data: { rows: paymentRows, nextCursor: null } };
        },
      },
    });
    await screen.findByTestId("row-pay-1");

    fireEvent.click(screen.getByTestId("row-pay-1-action-annotate"));

    const drawer = await screen.findByTestId("toolbar-drawer-annotate");
    expect(inputIn(drawer, "field-paymentId").value).toBe("pay-1");
    screen.getByTestId("row-pay-1");
    const queriesBeforeSubmit = paymentsQueryCount;

    await typeNoteAndSubmit(drawer);

    await waitFor(() => expect(screen.queryByTestId("toolbar-drawer-annotate")).toBeNull());
    expect(screen.queryByTestId("drawer-discard-dialog")).toBeNull();
    await waitFor(() => expect(paymentsQueryCount).toBeGreaterThan(queriesBeforeSubmit));
  });
});

// Extension sections mount inside RenderEdit's <form>, so a section with its own <Form> would
// nest forms: browsers then degrade the inner submit to a GET of the outer form (a password
// once leaked into a URL). DefaultForm degrades to a <div> and preventDefaults its own submit.
function FormExtensionSection({ entityId }: ExtensionSectionProps): ReactNode {
  const dispatcher = useDispatcher();
  const { Form, Button } = usePrimitives();
  const onSubmit = (): void => {
    void dispatcher.write("sessions:write:user-session:update", { id: entityId, note: "updated" });
  };
  return (
    <BareFormProvider>
      <Form
        testId="nested-section-form"
        onSubmit={onSubmit}
        actions={
          <Button type="submit" testId="nested-section-submit">
            Save note
          </Button>
        }
      >
        <div data-testid="nested-section-marker" />
      </Form>
    </BareFormProvider>
  );
}

describe("KumikoScreen / projectionDetail extension section with its own <form>", () => {
  function mountFormSection(write?: MockWriteHandler) {
    const section: Section = {
      kind: "extension",
      title: "Note",
      component: { react: { __component: "FormExtensionSection" } },
      entityName: "user-session",
    };
    return mount(withSections(section), {
      extensions: { FormExtensionSection },
      server: { write },
    });
  }

  test("the section's own form degrades to a <div>, only one <form> in the DOM", async () => {
    const { container } = mountFormSection();
    await screen.findByTestId("nested-section-form");
    expect(container.querySelectorAll("form")).toHaveLength(1);
  });

  test("the nested section's submit button still dispatches its write", async () => {
    const writes: { type: string; payload: unknown }[] = [];
    mountFormSection(async (type, payload) => {
      writes.push({ type, payload });
      return { isSuccess: true, data: {} };
    });

    fireEvent.click(await screen.findByTestId("nested-section-submit"));

    await waitFor(() => {
      if (writes.length === 0) throw new Error("no write dispatched yet");
    });
    expect(writes[0]).toEqual({
      type: "sessions:write:user-session:update",
      payload: { id: "sess-1", note: "updated" },
    });
  });

  // The dispatch test cannot see this: the outer handleSubmit is a no-op on a readOnly screen.
  test("the nested submit button does not also fire a native submit on the host <form>", async () => {
    const { container } = mountFormSection();
    await screen.findByTestId("nested-section-submit");
    const outerForm = container.querySelector('[data-testid="render-edit-form"]');
    expect(outerForm).not.toBeNull();
    let outerSubmitFired = false;
    outerForm?.addEventListener("submit", () => {
      outerSubmitFired = true;
    });

    fireEvent.click(screen.getByTestId("nested-section-submit"));

    expect(outerSubmitFired).toBe(false);
  });
});

describe("KumikoScreen / projectionDetail section actions", () => {
  test("renders in the section's title row and navigates with record params", async () => {
    const definition = detail({
      layout: {
        sections: [
          {
            title: "Session",
            fields: ["userId", "createdAt"],
            actions: [
              {
                kind: "navigate",
                id: "open-user",
                label: "sessions.detail.action.openUser",
                entity: "user",
                entityId: "userId",
                params: { pick: ["createdAt"] },
              },
            ],
          },
        ],
      },
    });
    let navigated: NavTarget | undefined;
    let searchParams: Record<string, string | null> | undefined;
    mount(definition, {
      nav: {
        navigate: (target) => {
          navigated = target;
        },
        setSearchParams: (params) => {
          searchParams = params;
        },
      },
    });

    const button = await screen.findByTestId("render-edit-action-open-user");
    // Inside the section's own Card, not in the screen-level head region.
    const card = button.closest('[data-slot="card"]');
    expect(card?.querySelector('[data-testid="field-userId"]')).not.toBeNull();

    fireEvent.click(button);
    expect(navigated).toEqual({ entity: "user", id: "user-42" });
    expect(searchParams).toEqual({ createdAt: "2026-07-01T00:00:00Z" });
  });
});

const HubHeader = (): ReactNode => <div data-testid="hub-header">hub</div>;

function StatefulTabNav({ children }: { readonly children: ReactNode }): ReactNode {
  const [tab, setTab] = useState<string | undefined>("overview");
  const navApi: NavApi = createStubNav({
    searchParams: tab !== undefined ? { tab } : {},
    setSearchParams: (updates) => setTab(updates["tab"] ?? undefined),
  });
  return <NavProvider value={navApi}>{children}</NavProvider>;
}

// Record-header actions once rendered below the active tab and moved with its length; they
// belong to the head region in both layout modes.
describe("KumikoScreen / projectionDetail header actions placement", () => {
  const slotted = detail({
    layout: { mode: "tabs", sections: detailScreen.layout.sections },
    slots: { header: { react: { __component: "HubHeader" } } },
  });
  const headed = detail({ header: { title: "userId" }, actions: [openUser] });
  const headedTabs: DetailScreen = {
    ...headed,
    layout: { mode: "tabs", sections: [overviewTab, metaTab] },
  };

  async function renderInShell(screens: FeatureSchema["screens"]): Promise<HTMLElement> {
    const schema: FeatureSchema = { featureName: "sessions", entities: {}, screens };
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: record }),
    });
    const nav = createStubNav({ route: { screenId: "session-detail", entityId: "sess-1" } });
    renderWithSidebar(
      <NavProvider value={nav}>
        <DispatcherProvider dispatcher={dispatcher}>
          <ExtensionSectionsProvider value={{ HubHeader }}>
            <PageHeaderSlotProvider>
              <ShellHeader schema={{ features: [schema] }} />
              <KumikoScreen schema={schema} qn="sessions:screen:session-detail" entityId="sess-1" />
            </PageHeaderSlotProvider>
          </ExtensionSectionsProvider>
        </DispatcherProvider>
      </NavProvider>,
    );
    return screen.findByTestId("hub-header");
  }

  test("slots.header shares one card with the header actions", async () => {
    mount({ ...slotted, actions: [openUser] }, { extensions: { HubHeader } });

    const slot = await screen.findByTestId("hub-header");
    const actionButton = screen.getByTestId("render-edit-action-open-user");
    const slotCard = slot.closest('[data-slot="card"]');
    expect(slotCard).not.toBeNull();
    expect(actionButton.closest('[data-slot="card"]')).toBe(slotCard);
  });

  test("tabs: a fields tab renders as a padded panel without card frame", async () => {
    const { container } = mount(tabbed(overviewTab));
    const panel = (await screen.findByTestId("field-userId")).closest('[data-slot="card"]');
    expect(panel).not.toBeNull();
    expect(panel?.className).not.toContain("bg-card");
    expect(panel?.innerHTML).toContain("p-[var(--card-padding)]");
    expect(cards(container)).toHaveLength(1);
  });

  describe("recordTitleField breadcrumb", () => {
    const list: ScreenDefinition = {
      id: "session-list",
      type: "entityList",
      entity: "session",
      columns: ["userId"],
    };
    const listedSlotted: DetailScreen = { ...slotted, listScreenId: "session-list" };

    function breadcrumbTitles(): string[] {
      const items = document.querySelectorAll(
        "[data-kumiko-layout='shell-header'] [data-slot='breadcrumb-item']",
      );
      return [...items].map((item) => item.textContent ?? "");
    }

    test("the record's field value is the last breadcrumb, after the list crumb", async () => {
      await renderInShell([list, { ...listedSlotted, recordTitleField: "userId" }]);
      // The record title arrives with the query result, after the static hub header is up.
      await waitFor(() => expect(breadcrumbTitles()).toEqual([expect.any(String), "user-42"]));
    });

    test("without recordTitleField the screen title is the last breadcrumb", async () => {
      await renderInShell([list, listedSlotted]);
      // Only meaningful once the record is loaded; before that no crumb could show it anyway.
      await waitFor(() =>
        expect(screen.getByTestId("field-userId").textContent).toContain("user-42"),
      );
      expect(breadcrumbTitles()).toEqual([expect.any(String), "screen:session-detail.title"]);
    });
  });

  test("in the shell header slot: title and actions move up, slot content is unframed", async () => {
    const slot = await renderInShell([
      { ...slotted, header: { title: "userId" }, actions: [openUser] },
    ]);

    const headerActions = document.querySelector("[data-kumiko-layout='page-header-actions']");
    expect(headerActions?.contains(screen.getByTestId("render-edit-action-open-user"))).toBe(true);
    // The body title block holds the only h1; the shell header names the record as a plain crumb.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("user-42");
    const shellHeader = document.querySelector("header") as HTMLElement;
    expect(within(shellHeader).queryByRole("heading", { level: 1 })).toBeNull();
    expect(slot.closest('[data-slot="card"]')).toBeNull();
    // The metric band owns the horizontal inset; the slot must sit inside it.
    expect(slot.closest('[data-testid="kumiko-screen-projection-detail-metrics"]')).not.toBeNull();
    // Own unstyled row, not inside the muted subtitle line.
    const lead = slot.closest("[data-kumiko-layout='metric-band-lead']");
    expect(lead).not.toBeNull();
    expect(lead?.className ?? "").toBe("");
  });

  test("with actions: the button is in the head region, not in the form footer", async () => {
    mount({ ...headed, layout: { mode: "tabs", sections: detailScreen.layout.sections } });

    const button = await screen.findByTestId("render-edit-action-open-user");
    // Record-header actions are text-only (board layout).
    expect(button.querySelector("svg")).toBeNull();
    // The action moved out of the footer, it did not just gain a second home.
    expect(screen.queryByTestId("render-edit-form-actions")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-actions-secondary")).toBeNull();
    expectBefore(button, screen.getByTestId("field-userId"));
  });

  test("without actions: no action area, no empty strip, no leftover footer", async () => {
    mount();
    await formLoaded();
    expect(screen.queryByTestId("kumiko-screen-projection-detail-actions")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-actions")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-actions-secondary")).toBeNull();
  });

  test.each([
    ["overview", "field-userId"],
    ["meta", "field-createdAt"],
  ])("initial tab %s: same head placement of the action", async (tab, fieldTestId) => {
    mount(headedTabs, { nav: { searchParams: { tab } } });
    const button = await screen.findByTestId("render-edit-action-open-user");
    expect(button.textContent).toBe("sessions.detail.action.openUser");
    expectBefore(button, screen.getByTestId(fieldTestId));
  });

  test("switching tabs keeps the same action node and an open action error", async () => {
    const archive = {
      id: "archive",
      label: "sessions.detail.action.archive",
      handler: "sessions:write:archive",
    };
    const schema: FeatureSchema = {
      featureName: "sessions",
      entities: {},
      screens: [{ ...headedTabs, actions: [openUser, archive] }],
    };
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: record }),
      write: async () => ({
        isSuccess: false,
        error: { code: "BOOM", httpStatus: 500, i18nKey: "errors.boom", message: "archive failed" },
      }),
    });
    const user = userEvent.setup();

    render(
      <StatefulTabNav>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen schema={schema} qn="sessions:screen:session-detail" entityId="sess-1" />
        </DispatcherProvider>
      </StatefulTabNav>,
    );
    const buttonBefore = await screen.findByTestId("render-edit-action-open-user");
    expect(screen.queryByTestId("field-createdAt")).toBeNull();

    await user.click(screen.getByTestId("render-edit-action-archive"));
    const banner = await screen.findByTestId("render-edit-action-error");
    expect(banner.textContent).toContain("archive failed");

    await user.click(screen.getByTestId("kumiko-screen-projection-detail-tabs-meta"));
    const fieldOnMeta = await screen.findByTestId("field-createdAt");
    expect(screen.queryByTestId("field-userId")).toBeNull();

    expect(screen.getByTestId("render-edit-action-open-user")).toBe(buttonBefore);
    expectBefore(buttonBefore, fieldOnMeta);
    expect(screen.getByTestId("render-edit-action-error").textContent).toContain("archive failed");
  });
});
