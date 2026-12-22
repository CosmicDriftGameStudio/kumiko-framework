import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactElement, type ReactNode, useEffect } from "react";
import {
  type ExtensionSectionProps,
  ExtensionSectionsProvider,
} from "../../app/extension-sections.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
} from "../../index.ts";
import {
  act,
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../web/__tests__/test-utils.tsx";
import type { HeaderSpec } from "../header-bridge.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { Alert, Platform, Text } = await import("react-native");
const { COLORS } = await import("../palette.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeProjectionDetail } = await import("../projection-detail.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { OpenDetailSectionContext } = await import("../detail-section-context.ts");
const { returnSubscriptionOf, ScreenReturnContext } = await import("../screen-return.ts");
const { NativeThemeProvider } = await import("../theme.tsx");

afterEach(cleanup);

function isShown(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node !== null; node = node.parentElement) {
    if (getComputedStyle(node).display === "none") return false;
  }
  return true;
}

function StubNotes({ entityId, initialValues }: ExtensionSectionProps): ReactNode {
  return <Text testID="stub-notes">{`${entityId}|${String(initialValues?.["email"])}`}</Text>;
}

function QuietSection({ reportEmpty }: ExtensionSectionProps): ReactNode {
  useEffect(() => {
    reportEmpty?.(true);
  }, [reportEmpty]);
  return <Text testID="quiet-body">quiet</Text>;
}

let reportQuietEmpty: ((empty: boolean) => void) | undefined;

function RevivingSection({ reportEmpty }: ExtensionSectionProps): ReactNode {
  reportQuietEmpty = reportEmpty;
  return <Text testID="quiet-body">quiet</Text>;
}

const detailScreen: ProjectionDetailScreenDefinition = {
  id: "contact-detail",
  type: "projectionDetail",
  query: "contacts:query:contact:detail",
  idParam: "id",
  header: { title: "name", status: "status", subtitle: "company" },
  metrics: [{ field: "total", label: "Total" }],
  actions: [
    { kind: "navigate", id: "open-account", label: "Open account", screen: "account-detail" },
    { kind: "navigate", id: "edit", label: "Edit contract", screen: "account-detail" },
  ],
  layout: {
    sections: [
      { title: "Contact", fields: ["email"] },
      {
        id: "positions",
        kind: "relatedList",
        title: "Positions",
        query: "contacts:query:position:list",
        columns: ["name"],
        countField: "positionCount",
        rowActions: [
          { kind: "navigate", id: "open-position", label: "Open", screen: "account-detail" },
        ],
        toolbarActions: [
          { kind: "navigate", id: "add-position", label: "Add position", screen: "account-detail" },
        ],
      },
    ],
  },
  fieldLabels: { email: "Email" },
};

const accountScreen: ProjectionDetailScreenDefinition = {
  id: "account-detail",
  type: "projectionDetail",
  query: "contacts:query:account:detail",
  idParam: "id",
  layout: { sections: [{ title: "Account", fields: ["name"] }] },
};

const phasedScreen: ProjectionDetailScreenDefinition = {
  id: "phased-detail",
  type: "projectionDetail",
  query: "contacts:query:phased:detail",
  idParam: "id",
  layout: {
    sections: [
      {
        kind: "relatedList",
        title: "Drafts",
        query: "contacts:query:draft:list",
        columns: ["name"],
        visibleWhen: { field: "phase", eq: "draft" },
      },
      {
        kind: "relatedList",
        title: "Tasks",
        query: "contacts:query:task:list",
        columns: ["name"],
      },
    ],
  },
};

const privacyScreen: ProjectionDetailScreenDefinition = {
  id: "privacy-detail",
  type: "projectionDetail",
  query: "contacts:query:privacy:detail",
  idParam: "id",
  layout: {
    sections: [
      {
        title: "Your data",
        fields: ["email"],
        actions: [
          {
            kind: "writeHandler",
            id: "delete-account",
            label: "Delete account",
            handler: "contacts:write:account:delete",
            style: "danger",
            confirm: "All data is gone for good",
          },
        ],
      },
    ],
  },
  fieldLabels: { email: "Email" },
};

const privacyEmptyScreen: ProjectionDetailScreenDefinition = {
  ...privacyScreen,
  id: "privacy-empty-detail",
  query: "contacts:query:privacy-empty:detail",
};

const describedScreen: ProjectionDetailScreenDefinition = {
  id: "described-detail",
  type: "projectionDetail",
  query: "contacts:query:described:detail",
  idParam: "id",
  description: "What we hold about you",
  layout: {
    sections: [
      { title: "Your data", description: "Shown only to you", fields: ["email"] },
      { title: "Other", fields: ["email"] },
    ],
  },
  fieldLabels: { email: "Email" },
};

const sectionsScreen: ProjectionDetailScreenDefinition = {
  id: "sections-detail",
  type: "projectionDetail",
  query: "contacts:query:sections:detail",
  idParam: "id",
  layout: {
    sections: [
      {
        title: "Your data",
        description: "Shown only to you",
        fields: ["email"],
        actions: [
          {
            kind: "writeHandler",
            id: "delete-account",
            label: "Delete account",
            handler: "contacts:write:account:delete",
            style: "danger",
            confirm: "All data is gone for good",
          },
        ],
      },
      { title: "Notes", kind: "extension", component: { react: { __component: "Stub" } } },
      { title: "Quiet", kind: "extension", component: { react: { __component: "Quiet" } } },
      {
        id: "tasks",
        kind: "relatedList",
        title: "Tasks",
        query: "contacts:query:task:list",
        columns: ["name"],
        readOnly: true,
        showHeader: false,
      },
    ],
  },
  fieldLabels: { email: "Email" },
};

const usageScreen: ProjectionDetailScreenDefinition = {
  id: "usage-detail",
  type: "projectionDetail",
  query: "contacts:query:usage:detail",
  idParam: "id",
  layout: {
    sections: [
      {
        kind: "chart",
        title: "Usage",
        subtitle: "Per month",
        field: "usage",
        chart: { chart: "timeseries" },
        actions: [
          { kind: "navigate", id: "resize", label: "Change size", screen: "account-detail" },
        ],
      },
      { kind: "stepList", title: "Next steps", field: "steps" },
      { kind: "stepList", title: "No steps", field: "noSteps" },
    ],
  },
};

const ownedScreen: ProjectionDetailScreenDefinition = {
  id: "owned-detail",
  type: "projectionDetail",
  query: "contacts:query:owned:detail",
  idParam: "id",
  metrics: [
    { field: "total", label: "Total" },
    { field: "unpaid", label: "Unpaid" },
  ],
  layout: {
    sections: [
      {
        fields: [
          // Unqualified on purpose: the screen's own feature owns the entity, as on the web.
          { field: "accountId", refEntity: "account", refLabelField: "name" },
          { field: "formerAccountId", refEntity: "account", refLabelField: "name" },
        ],
      },
    ],
  },
};

const translatedListScreen: ProjectionDetailScreenDefinition = {
  id: "translated-list-detail",
  type: "projectionDetail",
  query: "contacts:query:phased:detail",
  idParam: "id",
  layout: {
    sections: [
      {
        kind: "relatedList",
        title: "contacts.tasks",
        query: "contacts:query:task:list",
        columns: ["name"],
      },
    ],
  },
};

const restrictedScreen: ProjectionDetailScreenDefinition = {
  ...accountScreen,
  id: "restricted-detail",
  access: { roles: ["Admin"] },
};

const schema: FeatureSchema = {
  featureName: "contacts",
  entities: {},
  screens: [
    detailScreen,
    accountScreen,
    phasedScreen,
    privacyScreen,
    privacyEmptyScreen,
    describedScreen,
    ownedScreen,
    translatedListScreen,
    restrictedScreen,
  ],
};

let changedStatus: string | undefined;
afterEach(() => {
  changedStatus = undefined;
});

const dispatcher: Dispatcher = createMockDispatcher({
  query: async (qn: string) => {
    if (qn === "contacts:query:position:list") {
      return {
        isSuccess: true,
        data: { rows: [{ id: "p-1", name: "Grundmiete" }], nextCursor: null, total: 4 },
      };
    }
    if (qn === "contacts:query:task:list") {
      return {
        isSuccess: true,
        data: { rows: [{ id: "t-1", name: "Call back" }], nextCursor: null, total: 1 },
      };
    }
    if (qn === "contacts:query:owned:detail") {
      return {
        isSuccess: true,
        data: {
          id: "o-1",
          accountId: "acc-7",
          formerAccountId: "acc-gone",
          total: 3,
          unpaid: null,
        },
      };
    }
    if (qn === "contacts:query:account:list") {
      return {
        isSuccess: true,
        data: { rows: [{ id: "acc-7", name: "Harbour Lofts" }], nextCursor: null },
      };
    }
    if (qn === "contacts:query:privacy-empty:detail") {
      return { isSuccess: true, data: { id: "c-1", email: "" } };
    }
    if (qn === "contacts:query:phased:detail") {
      return { isSuccess: true, data: { id: "c-1", phase: "done" } };
    }
    if (qn === "contacts:query:usage:detail") {
      return {
        isSuccess: true,
        data: {
          id: "c-1",
          usage: {
            points: [
              { atMs: 1_780_000_000_000, value: 3 },
              { atMs: 1_782_600_000_000, value: 8 },
            ],
          },
          steps: [{ title: "Sign the contract", status: "Done", statusTone: "ok" }],
          noSteps: [],
        },
      };
    }
    return {
      isSuccess: true,
      data: {
        id: "c-1",
        name: "Ada Lovelace",
        status: changedStatus ?? "active",
        company: "Analytical Engines",
        email: "ada@example.com",
        total: 12,
        positionCount: 7,
      },
    };
  },
});

type Calls = {
  titles: string[];
  navigations: unknown[];
  sections: unknown[];
  specs: HeaderSpec[];
  rowDetails: unknown[];
};

function inNativeDetail(
  calls: Calls,
  node: ReactNode,
  withHeader = true,
  resolver = createStaticLocaleResolver(),
): ReactElement {
  const nav: NavApi = {
    route: undefined,
    navigate: (target) => {
      calls.navigations.push(target);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  return (
    <LocaleProvider resolver={resolver}>
      <AppFeaturesProvider features={[schema]}>
        <NavProvider value={nav}>
          <DispatcherProvider dispatcher={dispatcher}>
            <ScreenHeaderContext
              value={
                withHeader
                  ? {
                      setSpec: (spec) => calls.specs.push(spec),
                      enableLargeTitle: () => {},
                      setTitle: (title) => calls.titles.push(title),
                    }
                  : undefined
              }
            >
              <OpenDetailSectionContext value={(target) => calls.sections.push(target)}>
                <RowDetailContext value={(detail) => calls.rowDetails.push(detail)}>
                  {node}
                </RowDetailContext>
              </OpenDetailSectionContext>
            </ScreenHeaderContext>
          </DispatcherProvider>
        </NavProvider>
      </AppFeaturesProvider>
    </LocaleProvider>
  );
}

describe("NativeProjectionDetail", () => {
  test("a subtitle part with a target opens it, the others stay text", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    const linked: ProjectionDetailScreenDefinition = {
      ...detailScreen,
      header: {
        title: "name",
        subtitle: [
          { field: "email" },
          {
            field: "company",
            prefix: "Company",
            navigate: { screen: "account-detail", entityId: "id" },
          },
        ],
      },
    };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={linked} entityId="c-1" />,
      ),
    );

    const subtitle = await waitFor(() => screen.getByTestId("projection-detail-subtitle"));
    expect(subtitle.textContent).toBe("ada@example.com · Company Analytical Engines");
    expect(screen.queryByTestId("projection-detail-subtitle-email")).toBeNull();
    fireEvent.click(screen.getByTestId("projection-detail-subtitle-company"));
    expect(calls.navigations).toEqual([
      expect.objectContaining({ screenId: "account-detail", entityId: "c-1" }),
    ]);
  });

  test("shows the record as grouped rows under a large navigation title", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={detailScreen} entityId="c-1" />,
      ),
    );

    // The scroll view is there before the record is, so the system can tie the large title to it.
    screen.getByTestId("projection-detail");
    await waitFor(() => screen.getByTestId("projection-detail-status"));
    expect(calls.titles).toContain("Ada Lovelace");
    expect(screen.getByTestId("projection-detail-status").textContent).toBe("active");
    expect(screen.getByTestId("projection-detail-subtitle").textContent).toBe("Analytical Engines");
    expect(screen.getByTestId("projection-detail-metric-total").textContent).toContain("12");
    expect(screen.getByTestId("projection-detail-field-email").textContent).toContain(
      "ada@example.com",
    );
    expect(screen.getByTestId("projection-detail-field-email").textContent).toContain("Email");
  });

  test("shows what changed while a sheet covered the page", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    const listeners = new Map<string, () => void>();
    const navigation = {
      addListener: (event: "focus" | "blur", listener: () => void) => {
        listeners.set(event, listener);
        return () => listeners.delete(event);
      },
    };
    const onReturn = returnSubscriptionOf(navigation);
    render(
      inNativeDetail(
        calls,
        <ScreenReturnContext value={onReturn}>
          <NativeProjectionDetail schema={schema} screen={detailScreen} entityId="c-1" />
        </ScreenReturnContext>,
      ),
    );
    await waitFor(() => screen.getByTestId("projection-detail-status"));
    listeners.get("blur")?.();
    changedStatus = "resolved";
    listeners.get("focus")?.();
    await waitFor(() =>
      expect(screen.getByTestId("projection-detail-status").textContent).toBe("resolved"),
    );
  });

  test("a related list is one row with its count; tapping it opens the section page", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={detailScreen} entityId="c-1" />,
      ),
    );

    const row = await waitFor(() => screen.getByTestId("projection-detail-section-positions"));
    await waitFor(() => expect(row.textContent).toContain("7"));
    expect(row.textContent).toContain("Positions");
    fireEvent.click(row);

    expect(calls.sections).toEqual([
      { screenId: "contact-detail", entityId: "c-1", sectionId: "positions", title: "Positions" },
    ]);
  });

  test("a header action is a row and runs when pressed", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={detailScreen} entityId="c-1" />,
      ),
    );

    const action = await waitFor(() => screen.getByTestId("row-detail-action-open-account"));
    expect(action.textContent).toContain("Open account");
    fireEvent.click(action);

    await waitFor(() => expect(calls.navigations.length).toBe(1));
  });

  test("in the brand look the primary and inline actions are buttons, the rest stay rows", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    const branded: ProjectionDetailScreenDefinition = {
      ...detailScreen,
      primaryAction: "open-account",
      inlineActions: ["close"],
      actions: [
        { kind: "navigate", id: "open-account", label: "Open account", screen: "account-detail" },
        { kind: "navigate", id: "close", label: "Close", screen: "account-detail" },
        { kind: "navigate", id: "other", label: "Other", screen: "account-detail" },
      ],
    };
    render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        <PrimitivesProvider value={createNativePrimitives()}>
          {inNativeDetail(
            calls,
            <NativeProjectionDetail schema={schema} screen={branded} entityId="c-1" />,
          )}
        </PrimitivesProvider>
      </NativeThemeProvider>,
    );

    const main = await waitFor(() => screen.getByTestId("projection-detail-main-actions"));
    expect(main.textContent).toBe("Open accountClose");
    expect(screen.queryByTestId("row-detail-action-open-account")).toBeNull();
    screen.getByTestId("row-detail-action-other");
    fireEvent.click(within(main).getByText("Close"));
    await waitFor(() => expect(calls.navigations.length).toBe(1));
  });

  test("Edit sits in the navigation bar and is no longer a row", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={detailScreen} entityId="c-1" />,
      ),
    );

    await waitFor(() => screen.getByTestId("projection-detail-status"));
    const button = calls.specs.at(-1)?.buttons?.[0];
    expect(button?.key).toBe("edit");
    expect(button?.label).toBeTruthy();
    expect(screen.queryByTestId("row-detail-action-edit")).toBeNull();
    expect(screen.getByTestId("row-detail-action-open-account").textContent).toContain(
      "Open account",
    );
    button?.onPress();
    await waitFor(() => expect(calls.navigations.length).toBe(1));
  });

  test("the related list page lists its rows", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        {inNativeDetail(
          calls,
          <NativeProjectionDetail
            schema={schema}
            screen={detailScreen}
            entityId="c-1"
            sectionId="positions"
          />,
        )}
      </PrimitivesProvider>,
    );

    await waitFor(() => screen.getByText("Grundmiete"));
    // The create action moves into the navigation bar as the list's own screens do.
    await waitFor(() =>
      expect(calls.specs.at(-1)?.buttons?.[0]).toMatchObject({ key: "create", symbol: "plus" }),
    );
    fireEvent.click(screen.getByText("Grundmiete"));
    await waitFor(() => expect(calls.rowDetails.length).toBe(1));
  });

  test("an action of a field section sits under its fields and a danger action asks first", async () => {
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={privacyScreen} entityId="c-1" />,
      ),
    );

    const action = await waitFor(() => screen.getByTestId("row-detail-action-delete-account"));
    const field = screen.getByTestId("projection-detail-field-email");
    expect(field.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(action);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]?.[1]).toBe("All data is gone for good");
    alert.mockRestore();
  });

  test("header actions come after the related list rows", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={detailScreen} entityId="c-1" />,
      ),
    );

    const action = await waitFor(() => screen.getByTestId("row-detail-action-open-account"));
    const sectionRow = screen.getByTestId("projection-detail-section-positions");
    expect(
      sectionRow.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test("without a navigation header (a sheet) Edit stays a row", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={detailScreen} entityId="c-1" />,
        false,
      ),
    );

    fireEvent.click(await waitFor(() => screen.getByTestId("row-detail-action-edit")));
    await waitFor(() => expect(calls.navigations.length).toBe(1));
  });

  test("a section page is addressed by the section, not its position, when an earlier list is hidden", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        {inNativeDetail(
          calls,
          <NativeProjectionDetail
            schema={schema}
            screen={phasedScreen}
            entityId="c-1"
            sectionId="contacts:query:task:list||||Tasks"
          />,
        )}
      </PrimitivesProvider>,
    );

    await waitFor(() => screen.getByText("Call back"));
  });

  describe("a related list without an id whose title is an i18n key", () => {
    const germanResolver = {
      ...createStaticLocaleResolver(),
      translate: (key: string) => (key === "contacts.tasks" ? "Aufgaben" : key),
    };
    const listKey = "contacts:query:task:list||||contacts.tasks";

    test("its row shows the count under the translated title", async () => {
      const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
      render(
        inNativeDetail(
          calls,
          <NativeProjectionDetail schema={schema} screen={translatedListScreen} entityId="c-1" />,
          true,
          germanResolver,
        ),
      );
      const row = await waitFor(() => screen.getByTestId(`projection-detail-section-${listKey}`));
      expect(row.textContent).toContain("Aufgaben");
      await waitFor(() => expect(row.textContent).toContain("1"));
      fireEvent.click(row);
      expect(calls.sections).toEqual([
        {
          screenId: "translated-list-detail",
          entityId: "c-1",
          sectionId: listKey,
          title: "Aufgaben",
        },
      ]);
    });

    test("its section page is found by the same key", async () => {
      const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
      render(
        <PrimitivesProvider value={createNativePrimitives()}>
          {inNativeDetail(
            calls,
            <NativeProjectionDetail
              schema={schema}
              screen={translatedListScreen}
              entityId="c-1"
              sectionId={listKey}
            />,
            true,
            germanResolver,
          )}
        </PrimitivesProvider>,
      );
      await waitFor(() => screen.getByText("Call back"));
    });
  });

  test("a section page whose list is gone says so instead of rendering nothing", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        {inNativeDetail(
          calls,
          <NativeProjectionDetail
            schema={schema}
            screen={phasedScreen}
            entityId="c-1"
            sectionId="contacts:query:draft:list||||Drafts"
          />,
        )}
      </PrimitivesProvider>,
    );

    await waitFor(() => screen.getByTestId("kumiko-screen-record-missing"));
  });

  test("shows the screen description above and a section description under its group", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={describedScreen} entityId="c-1" />,
      ),
    );

    const screenText = await waitFor(() => screen.getByTestId("projection-detail-description"));
    expect(screenText.textContent).toBe("What we hold about you");
    const footnotes = screen.getAllByTestId("projection-detail-section-description");
    expect(footnotes).toHaveLength(1);
    expect(footnotes[0]?.textContent).toBe("Shown only to you");
    const firstField = screen.getAllByTestId("projection-detail-field-email")[0] as HTMLElement;
    expect(firstField.compareDocumentPosition(footnotes[0] as HTMLElement)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  test("an explained section is one card: heading, text, rows, then full-width action buttons", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <ExtensionSectionsProvider value={{ Stub: StubNotes, Quiet: QuietSection }}>
          <NativeProjectionDetail schema={schema} screen={sectionsScreen} entityId="c-1" />
        </ExtensionSectionsProvider>,
      ),
    );

    const card = await waitFor(() => screen.getByTestId("projection-detail-card-Your data"));
    expect(within(card).getByRole("heading").textContent).toBe("Your data");
    expect(screen.getAllByText("Your data")).toHaveLength(1);
    expect(screen.getAllByText("Shown only to you")).toHaveLength(1);
    const description = within(card).getByTestId("projection-detail-section-description");
    const row = within(card).getByTestId("projection-detail-field-email");
    expect(
      description.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const button = within(card).getByTestId("render-edit-action-delete-account");
    expect(row.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("an explained section keeps the titles of its field groups", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    const groupedScreen: ProjectionDetailScreenDefinition = {
      ...describedScreen,
      layout: {
        sections: [
          {
            title: "Your data",
            description: "Shown only to you",
            groups: [{ title: "Reachable at", fields: ["email"] }],
          },
        ],
      },
    };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={groupedScreen} entityId="c-1" />,
      ),
    );
    const card = await waitFor(() => screen.getByTestId("projection-detail-card-Your data"));
    const groupTitle = within(card).getByText("Reachable at");
    const row = within(card).getByTestId("projection-detail-field-email");
    expect(groupTitle.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const titleBox = getComputedStyle(groupTitle);
    expect(titleBox.marginLeft).toBe(getComputedStyle(row).paddingLeft);
    expect(Number.parseFloat(titleBox.marginBottom)).toBeGreaterThanOrEqual(0);
  });

  test("an extension section gets the record and sits in a card; one that reports itself empty vanishes with its title", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <ExtensionSectionsProvider value={{ Stub: StubNotes, Quiet: QuietSection }}>
          <NativeProjectionDetail schema={schema} screen={sectionsScreen} entityId="c-1" />
        </ExtensionSectionsProvider>,
      ),
    );

    const card = await waitFor(() => screen.getByTestId("projection-detail-extension-Notes"));
    expect(within(card).getByRole("heading").textContent).toBe("Notes");
    expect(within(card).getByTestId("stub-notes").textContent).toBe("c-1|ada@example.com");
    await waitFor(() =>
      expect(isShown(screen.getByTestId("projection-detail-extension-Quiet"))).toBe(false),
    );
    expect(isShown(screen.getByTestId("quiet-body"))).toBe(false);
  });

  test("an extension section that reported itself empty comes back when it reports content again", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    reportQuietEmpty = undefined;
    render(
      inNativeDetail(
        calls,
        <ExtensionSectionsProvider value={{ Stub: StubNotes, Quiet: RevivingSection }}>
          <NativeProjectionDetail schema={schema} screen={sectionsScreen} entityId="c-1" />
        </ExtensionSectionsProvider>,
      ),
    );
    await waitFor(() => screen.getByTestId("quiet-body"));
    act(() => reportQuietEmpty?.(true));
    expect(isShown(screen.getByTestId("quiet-body"))).toBe(false);
    act(() => reportQuietEmpty?.(false));
    expect(isShown(screen.getByTestId("quiet-body"))).toBe(true);
    expect(isShown(screen.getByTestId("projection-detail-extension-Quiet"))).toBe(true);
  });

  test("a short read-only list stands on the page with its rows instead of behind a row", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <ExtensionSectionsProvider value={{ Stub: StubNotes, Quiet: QuietSection }}>
          <NativeProjectionDetail schema={schema} screen={sectionsScreen} entityId="c-1" />
        </ExtensionSectionsProvider>,
      ),
    );

    await waitFor(() => screen.getByText("Call back"));
    expect(screen.queryByTestId("projection-detail-section-tasks")).toBeNull();
    expect(screen.getAllByText("Tasks").length).toBeGreaterThan(0);
  });

  test("a chart and a step list stand on the page with their heading, an empty step list is gone", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        {inNativeDetail(
          calls,
          <NativeProjectionDetail schema={schema} screen={usageScreen} entityId="c-1" />,
        )}
      </PrimitivesProvider>,
    );

    const chart = await waitFor(() => screen.getByTestId("chart-section"));
    expect(chart.textContent).toContain("Usage");
    expect(chart.textContent).toContain("Per month");
    expect(within(chart).getByTestId("chart-plot").getAttribute("aria-label")).toContain("8");
    expect(screen.getByTestId("step-list-section").textContent).toContain("Sign the contract");
    expect(screen.queryByText("No steps")).toBeNull();
    fireEvent.click(screen.getByText("Change size"));
    expect(calls.navigations).toHaveLength(1);
  });
});

describe("NativeProjectionDetail reference fields and metrics", () => {
  test("a reference shows the name, never the stored id, and an empty metric is left out", async () => {
    const calls: Calls = { titles: [], navigations: [], sections: [], specs: [], rowDetails: [] };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={ownedScreen} entityId="o-1" />,
      ),
    );
    const reference = await waitFor(() => screen.getByTestId("projection-detail-field-accountId"));
    expect(reference.textContent).not.toContain("acc-7");
    await waitFor(() => expect(reference.textContent).toContain("Harbour Lofts"));
    // A record the lookup cannot find still says there is a value, without its id.
    const former = screen.getByTestId("projection-detail-field-formerAccountId");
    await waitFor(() => expect(former.textContent).toContain("kumiko.reference.unknown"));
    expect(former.textContent).not.toContain("acc-gone");
    screen.getByTestId("projection-detail-metric-total");
    expect(screen.queryByTestId("projection-detail-metric-unpaid")).toBeNull();
  });
});

describe("NativeProjectionDetail in the iPhone system look", () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });
  const setPlatformOs = (os: "ios" | "android"): void => {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  };

  type Bar = { key: string; label: string; symbol: string; onPress: () => void };
  function withBar(calls: Calls, bars: Bar[][], node: ReactNode): ReactElement {
    return inNativeDetail(
      calls,
      <ScreenHeaderContext
        value={{
          setSpec: (spec) => calls.specs.push(spec),
          enableLargeTitle: () => {},
          setTitle: (title) => calls.titles.push(title),
          setExtraButtons: (buttons) => bars.push([...buttons] as Bar[]),
        }}
      >
        {node}
      </ScreenHeaderContext>,
    );
  }
  const newCalls = (): Calls => ({
    titles: [],
    navigations: [],
    sections: [],
    specs: [],
    rowDetails: [],
  });

  test("the page description is help in the bar, not a paragraph; the group description is a footer after the fields", async () => {
    setPlatformOs("ios");
    const calls = newCalls();
    const bars: Bar[][] = [];
    render(
      withBar(
        calls,
        bars,
        <NativeProjectionDetail schema={schema} screen={describedScreen} entityId="c-1" />,
      ),
    );

    const footnote = await waitFor(() =>
      screen.getByTestId("projection-detail-section-description"),
    );
    expect(screen.queryByTestId("projection-detail-description")).toBeNull();
    const help = bars.flat().find((button) => button.key === "help");
    expect(help?.symbol).toBe("questionmark.circle");
    const firstField = screen.getAllByTestId("projection-detail-field-email")[0] as HTMLElement;
    expect(
      firstField.compareDocumentPosition(footnote) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(footnote.textContent).toBe("Shown only to you");
  });

  test("the help opens a sheet with the description", async () => {
    setPlatformOs("ios");
    const calls = newCalls();
    const bars: Bar[][] = [];
    render(
      withBar(
        calls,
        bars,
        <NativeProjectionDetail schema={schema} screen={describedScreen} entityId="c-1" />,
      ),
    );
    await waitFor(() => screen.getByTestId("projection-detail-section-description"));
    expect(screen.queryByTestId("description-help-drawer")).toBeNull();
    act(() =>
      bars
        .flat()
        .find((button) => button.key === "help")
        ?.onPress(),
    );
    const sheet = await waitFor(() => screen.getByTestId("description-help-drawer"));
    expect(sheet.textContent).toContain("What we hold about you");
  });

  test("a subtitle part with a target is a navigation cell under the header, not a link in the line", async () => {
    setPlatformOs("ios");
    const calls = newCalls();
    const linked: ProjectionDetailScreenDefinition = {
      ...detailScreen,
      header: {
        title: "name",
        subtitle: [
          { field: "email" },
          {
            field: "company",
            prefix: "Company",
            navigate: { screen: "account-detail", entityId: "id" },
          },
        ],
      },
    };
    render(
      inNativeDetail(
        calls,
        <NativeProjectionDetail schema={schema} screen={linked} entityId="c-1" />,
      ),
    );
    const cell = await waitFor(() => screen.getByTestId("projection-detail-subtitle-company"));
    expect(cell.textContent).toContain("Company");
    expect(cell.textContent).toContain("Analytical Engines");
    expect(screen.getByTestId("projection-detail-subtitle").textContent).toBe("ada@example.com");
    fireEvent.click(cell);
    expect(calls.navigations).toEqual([
      expect.objectContaining({ screenId: "account-detail", entityId: "c-1" }),
    ]);
  });

  const recordScreen: ProjectionDetailScreenDefinition = {
    id: "record-detail",
    type: "projectionDetail",
    query: "contacts:query:contact:detail",
    idParam: "id",
    header: { title: "name", status: "status", subtitle: "company" },
    layout: {
      sections: [
        {
          title: "Master data",
          description: "What we hold",
          groups: [
            { title: "Contact", fields: ["email", "company", "status", "fax"] },
            { title: "Assignment", fields: ["total"] },
          ],
        },
      ],
    },
    fieldLabels: {
      email: "Email",
      company: "Company",
      status: "Status",
      fax: "Fax",
      total: "Total",
    },
  };

  function renderRecord(theme?: typeof COLORS): void {
    const node = <NativeProjectionDetail schema={schema} screen={recordScreen} entityId="c-1" />;
    render(
      inNativeDetail(
        newCalls(),
        theme === undefined ? (
          node
        ) : (
          <NativeThemeProvider theme={theme}>{node}</NativeThemeProvider>
        ),
      ),
    );
  }

  test("a record leaves out empty fields and what the header says, and gives every titled block its own group", async () => {
    setPlatformOs("ios");
    renderRecord();
    await waitFor(() => screen.getByTestId("projection-detail-field-email"));
    expect(screen.queryByTestId("projection-detail-field-fax")).toBeNull();
    expect(screen.queryByTestId("projection-detail-field-company")).toBeNull();
    expect(screen.queryByTestId("projection-detail-field-status")).toBeNull();
    expect(screen.queryByTestId("projection-detail-card-Master data")).toBeNull();
    screen.getByText("Contact");
    screen.getByText("Assignment");
    screen.getByTestId("projection-detail-field-total");
    screen.getByText("What we hold");
  });

  test("an email the header only repeats as text keeps its row with the mail link, plain text does not", async () => {
    setPlatformOs("ios");
    const repeated: ProjectionDetailScreenDefinition = {
      ...recordScreen,
      header: { title: "name", subtitle: [{ field: "email" }, { field: "company" }] },
      layout: {
        sections: [{ title: "Contact", fields: [{ field: "email", format: "email" }, "company"] }],
      },
    };
    render(
      inNativeDetail(
        newCalls(),
        <NativeProjectionDetail schema={schema} screen={repeated} entityId="c-1" />,
      ),
    );
    const row = await waitFor(() => screen.getByTestId("projection-detail-field-email"));
    expect(row.getAttribute("role")).toBe("link");
    expect(row.textContent).toContain("ada@example.com");
    expect(screen.queryByTestId("projection-detail-field-company")).toBeNull();
  });

  test("an email whose header part opens a screen keeps its row with the mail link", async () => {
    setPlatformOs("ios");
    const linkedEmail: ProjectionDetailScreenDefinition = {
      ...recordScreen,
      header: {
        title: "name",
        subtitle: [{ field: "email", navigate: { screen: "account-detail", entityId: "id" } }],
      },
      layout: { sections: [{ title: "Contact", fields: [{ field: "email", format: "email" }] }] },
    };
    render(
      inNativeDetail(
        newCalls(),
        <NativeProjectionDetail schema={schema} screen={linkedEmail} entityId="c-1" />,
      ),
    );
    const row = await waitFor(() => screen.getByTestId("projection-detail-field-email"));
    expect(row.getAttribute("role")).toBe("link");
    screen.getByTestId("projection-detail-subtitle-email");
  });

  test("a reference row goes only when its header part really is a link for this role", async () => {
    setPlatformOs("ios");
    const referencing = (target: string): ProjectionDetailScreenDefinition => ({
      ...recordScreen,
      header: {
        title: "name",
        subtitle: [{ field: "company", navigate: { screen: target, entityId: "id" } }],
      },
      layout: {
        sections: [
          {
            title: "Contact",
            fields: ["email", { field: "company", refEntity: "account", refLabelField: "name" }],
          },
        ],
      },
    });
    const show = (target: string): void => {
      render(
        inNativeDetail(
          newCalls(),
          <NativeProjectionDetail schema={schema} screen={referencing(target)} entityId="c-1" />,
        ),
      );
    };

    show("restricted-detail");
    await waitFor(() => screen.getByTestId("projection-detail-field-company"));
    cleanup();

    show("account-detail");
    await waitFor(() => screen.getByTestId("projection-detail-field-email"));
    screen.getByTestId("projection-detail-subtitle-company");
    expect(screen.queryByTestId("projection-detail-field-company")).toBeNull();
  });

  test("a field a metric tile already shows is left out, and its group goes with it", async () => {
    setPlatformOs("ios");
    const withMetric: ProjectionDetailScreenDefinition = {
      ...recordScreen,
      metrics: [{ field: "total", label: "Total" }],
    };
    render(
      inNativeDetail(
        newCalls(),
        <NativeProjectionDetail schema={schema} screen={withMetric} entityId="c-1" />,
      ),
    );
    await waitFor(() => screen.getByTestId("projection-detail-field-email"));
    expect(screen.queryByTestId("projection-detail-field-total")).toBeNull();
    expect(screen.queryByText("Assignment")).toBeNull();
    screen.getByTestId("projection-detail-metric-total");
  });

  test("a field whose metric tile is hidden on the phone stays in its section", async () => {
    setPlatformOs("ios");
    const hiddenTile: ProjectionDetailScreenDefinition = {
      ...recordScreen,
      metrics: [{ field: "total", label: "Total", hideOnNarrow: true }],
    };
    render(
      inNativeDetail(
        newCalls(),
        <NativeProjectionDetail schema={schema} screen={hiddenTile} entityId="c-1" />,
      ),
    );
    await waitFor(() => screen.getByTestId("projection-detail-field-total"));
    expect(screen.queryByTestId("projection-detail-metric-total")).toBeNull();
  });

  test("a visible section whose fields are all empty keeps its title above its actions", async () => {
    setPlatformOs("ios");
    render(
      inNativeDetail(
        newCalls(),
        <NativeProjectionDetail schema={schema} screen={privacyEmptyScreen} entityId="c-1" />,
      ),
    );
    await waitFor(() => screen.getByTestId("row-detail-action-delete-account"));
    expect(screen.queryByTestId("projection-detail-field-email")).toBeNull();
    screen.getByText("Your data");
  });

  test("the status is a grey line without a coloured badge or dot for a settled state", async () => {
    setPlatformOs("ios");
    renderRecord();
    const status = await waitFor(() => screen.getByTestId("projection-detail-status"));
    expect(status.textContent).toBe("active");
    expect(screen.queryByTestId("projection-detail-status-dot")).toBeNull();
  });

  test("the brand look keeps the card, the empty field and the duplicate", async () => {
    setPlatformOs("ios");
    renderRecord({ ...COLORS, brandLook: true });
    await waitFor(() => screen.getByTestId("projection-detail-card-Master data"));
    screen.getByTestId("projection-detail-field-fax");
    screen.getByTestId("projection-detail-field-company");
  });

  test("Android keeps the card, the empty field and the duplicate", async () => {
    setPlatformOs("android");
    renderRecord();
    await waitFor(() => screen.getByTestId("projection-detail-card-Master data"));
    screen.getByTestId("projection-detail-field-fax");
    screen.getByTestId("projection-detail-field-company");
  });

  test("the brand look keeps the description paragraph", async () => {
    setPlatformOs("ios");
    const calls = newCalls();
    const bars: Bar[][] = [];
    render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        {withBar(
          calls,
          bars,
          <NativeProjectionDetail schema={schema} screen={describedScreen} entityId="c-1" />,
        )}
      </NativeThemeProvider>,
    );
    await waitFor(() => screen.getByTestId("projection-detail-description"));
    expect(bars.flat().find((button) => button.key === "help")).toBeUndefined();
  });

  test("Android keeps the description paragraph", async () => {
    setPlatformOs("android");
    const calls = newCalls();
    const bars: Bar[][] = [];
    render(
      withBar(
        calls,
        bars,
        <NativeProjectionDetail schema={schema} screen={describedScreen} entityId="c-1" />,
      ),
    );
    await waitFor(() => screen.getByTestId("projection-detail-description"));
    expect(bars.flat().find((button) => button.key === "help")).toBeUndefined();
  });
});
