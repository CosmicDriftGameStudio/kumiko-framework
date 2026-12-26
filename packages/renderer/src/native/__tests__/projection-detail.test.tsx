import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useEffect } from "react";
import {
  type ExtensionSectionProps,
  ExtensionSectionsProvider,
} from "../../app/extension-sections.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import type { FeatureSchema } from "../../index.ts";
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
import type { HeaderButtonSpec, HeaderSpec } from "../header-spec.ts";
import type { NativeTheme } from "../palette.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { Alert, Text } = await import("react-native");
const { COLORS } = await import("../palette.ts");
const { NativeProjectionDetail } = await import("../projection-detail.tsx");
const { isInlineList } = await import("../detail-inline-list.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { OpenDetailSectionContext } = await import("../detail-section-context.ts");
const { returnSubscriptionOf, ScreenReturnContext } = await import("../screen-return.ts");
const { onPlatform, setPlatform, withNative } = await import("./native-test-utils.tsx");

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

function detailOf(
  id: string,
  entity: string,
  sections: ProjectionDetailScreenDefinition["layout"]["sections"],
  rest: Partial<ProjectionDetailScreenDefinition> = {},
): ProjectionDetailScreenDefinition {
  return {
    id,
    type: "projectionDetail",
    query: `contacts:query:${entity}:detail`,
    idParam: "id",
    layout: { sections },
    ...rest,
  };
}

const goTo = (id: string, label: string) =>
  ({ kind: "navigate", id, label, screen: "account-detail" }) as const;

const relatedList = (title: string, entity: string) =>
  ({
    kind: "relatedList",
    title,
    query: `contacts:query:${entity}:list`,
    columns: ["name"],
  }) as const;

const deleteAccount = {
  kind: "writeHandler",
  id: "delete-account",
  label: "Delete account",
  handler: "contacts:write:account:delete",
  style: "danger",
  confirm: "All data is gone for good",
} as const;

const detailScreen = detailOf(
  "contact-detail",
  "contact",
  [
    { title: "Contact", fields: ["email"] },
    {
      ...relatedList("Positions", "position"),
      id: "positions",
      countField: "positionCount",
      rowActions: [goTo("open-position", "Open")],
      toolbarActions: [goTo("add-position", "Add position")],
    },
  ],
  {
    header: { title: "name", status: "status", subtitle: "company" },
    metrics: [{ field: "total", label: "Total" }],
    actions: [goTo("open-account", "Open account"), goTo("edit", "Edit contract")],
    fieldLabels: { email: "Email" },
  },
);

const linkedSubtitleScreen: ProjectionDetailScreenDefinition = {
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

const accountScreen = detailOf("account-detail", "account", [
  { title: "Account", fields: ["name"] },
]);

const phasedScreen = detailOf("phased-detail", "phased", [
  { ...relatedList("Drafts", "draft"), visibleWhen: { field: "phase", eq: "draft" } },
  relatedList("Tasks", "task"),
]);

const privacyScreen = detailOf(
  "privacy-detail",
  "privacy",
  [{ title: "Your data", fields: ["email"], actions: [deleteAccount] }],
  { fieldLabels: { email: "Email" } },
);

const privacyEmptyScreen: ProjectionDetailScreenDefinition = {
  ...privacyScreen,
  id: "privacy-empty-detail",
  query: "contacts:query:privacy-empty:detail",
};

const describedScreen = detailOf(
  "described-detail",
  "described",
  [
    { title: "Your data", description: "Shown only to you", fields: ["email"] },
    { title: "Other", fields: ["email"] },
  ],
  { description: "What we hold about you", fieldLabels: { email: "Email" } },
);

const sectionsScreen = detailOf(
  "sections-detail",
  "sections",
  [
    {
      title: "Your data",
      description: "Shown only to you",
      fields: ["email"],
      actions: [deleteAccount],
    },
    { title: "Notes", kind: "extension", component: { react: { __component: "Stub" } } },
    { title: "Quiet", kind: "extension", component: { react: { __component: "Quiet" } } },
    {
      kind: "relatedList",
      id: "tasks",
      title: "Tasks",
      query: "contacts:query:task:list",
      columns: ["name"],
      readOnly: true,
      showHeader: false,
    },
  ],
  { fieldLabels: { email: "Email" } },
);

const usageScreen = detailOf("usage-detail", "usage", [
  {
    kind: "chart",
    title: "Usage",
    subtitle: "Per month",
    field: "usage",
    chart: { chart: "timeseries" },
    actions: [goTo("resize", "Change size")],
  },
  { kind: "stepList", title: "Next steps", field: "steps" },
  { kind: "stepList", title: "No steps", field: "noSteps" },
]);

const ownedScreen = detailOf(
  "owned-detail",
  "owned",
  [
    {
      fields: [
        // Unqualified on purpose: the screen's own feature owns the entity, as on the web.
        { field: "accountId", refEntity: "account", refLabelField: "name" },
        { field: "formerAccountId", refEntity: "account", refLabelField: "name" },
      ],
    },
  ],
  {
    metrics: [
      { field: "total", label: "Total" },
      { field: "unpaid", label: "Unpaid" },
    ],
  },
);

const translatedListScreen = detailOf("translated-list-detail", "phased", [
  relatedList("contacts.tasks", "task"),
]);

const restrictedScreen: ProjectionDetailScreenDefinition = {
  ...accountScreen,
  id: "restricted-detail",
  access: { roles: ["Admin"] },
};

const recordScreen = detailOf(
  "record-detail",
  "contact",
  [
    {
      title: "Master data",
      description: "What we hold",
      groups: [
        { title: "Contact", fields: ["email", "company", "status", "fax"] },
        { title: "Assignment", fields: ["total"] },
      ],
    },
  ],
  {
    header: { title: "name", status: "status", subtitle: "company" },
    fieldLabels: {
      email: "Email",
      company: "Company",
      status: "Status",
      fax: "Fax",
      total: "Total",
    },
  },
);

const personScreen = {
  ...detailOf("person-detail", "person", [{ fields: ["name"] }]),
  detailFor: "person",
} as const;

const peopleOf = (id: string, entity: string) =>
  detailOf(id, "contact", [
    {
      ...relatedList("People", "account"),
      id: "people",
      showHeader: false as const,
      rowClick: { entity },
      rowActions: [goTo("open-account", "Open account")],
    },
  ]);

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
    personScreen,
  ],
};

let changedStatus: string | undefined;
afterEach(() => {
  changedStatus = undefined;
});

const page = (rows: object[], total?: number) => ({ rows, nextCursor: null, total });

const answers: Record<string, unknown> = {
  "contacts:query:position:list": page([{ id: "p-1", name: "Grundmiete" }], 4),
  "contacts:query:task:list": page([{ id: "t-1", name: "Call back" }], 1),
  "contacts:query:account:list": page([{ id: "acc-7", name: "Harbour Lofts" }]),
  "contacts:query:owned:detail": {
    id: "o-1",
    accountId: "acc-7",
    formerAccountId: "acc-gone",
    total: 3,
    unpaid: null,
  },
  "contacts:query:privacy-empty:detail": { id: "c-1", email: "" },
  "contacts:query:next:detail": {
    id: "c-1",
    status: "Call back",
    name: "Maren Petersen",
    phone: "+49 40 1234",
  },
  "contacts:query:phased:detail": { id: "c-1", phase: "done" },
  "contacts:query:usage:detail": {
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

const dispatcher: Dispatcher = createMockDispatcher({
  query: async (qn: string) => ({
    isSuccess: true,
    data: answers[qn] ?? {
      id: "c-1",
      name: "Ada Lovelace",
      status: changedStatus ?? "active",
      company: "Analytical Engines",
      email: "ada@example.com",
      total: 12,
      positionCount: 7,
    },
  }),
});

type RenderOptions = {
  readonly entityId?: string;
  readonly sectionId?: string;
  /** `false` is a sheet: no navigation header at all. */
  readonly header?: false;
  /** The bare header of most tests has no place for buttons that stay in the bar. */
  readonly extraButtons?: true;
  readonly resolver?: ReturnType<typeof createStaticLocaleResolver>;
  readonly theme?: NativeTheme;
  readonly nativePrimitives?: true;
  readonly sections?: Record<string, (props: ExtensionSectionProps) => ReactNode>;
  readonly onReturn?: ReturnType<typeof returnSubscriptionOf>;
};

function show(screenDef: ProjectionDetailScreenDefinition, options: RenderOptions = {}) {
  const calls = {
    titles: [] as string[],
    navigations: [] as unknown[],
    sections: [] as unknown[],
    specs: [] as HeaderSpec[],
    rowDetails: [] as unknown[],
    bars: [] as (readonly HeaderButtonSpec[])[],
  };
  let node: ReactNode = (
    <NativeProjectionDetail
      schema={schema}
      screen={screenDef}
      entityId={options.entityId ?? "c-1"}
      sectionId={options.sectionId}
    />
  );
  if (options.sections) {
    node = <ExtensionSectionsProvider value={options.sections}>{node}</ExtensionSectionsProvider>;
  }
  if (options.onReturn) {
    node = <ScreenReturnContext value={options.onReturn}>{node}</ScreenReturnContext>;
  }
  const headerControl = {
    setSpec: (spec: HeaderSpec) => void calls.specs.push(spec),
    enableLargeTitle: () => {},
    setTitle: (title: string) => void calls.titles.push(title),
    setExtraButtons: options.extraButtons
      ? (buttons: readonly HeaderButtonSpec[]) => void calls.bars.push(buttons)
      : undefined,
  };
  render(
    <LocaleProvider resolver={options.resolver ?? createStaticLocaleResolver()}>
      {withNative(
        <OpenDetailSectionContext value={(target) => calls.sections.push(target)}>
          <RowDetailContext value={(detail) => calls.rowDetails.push(detail)}>
            {node}
          </RowDetailContext>
        </OpenDetailSectionContext>,
        {
          appFeatures: [schema],
          nav: { navigate: (target) => void calls.navigations.push(target) },
          dispatcher,
          header: options.header === false ? undefined : headerControl,
          theme: options.theme,
          nativePrimitives: options.nativePrimitives,
        },
      )}
    </LocaleProvider>,
  );
  return calls;
}

const found = (testId: string) => waitFor(() => screen.getByTestId(testId));
const textOf = (testId: string) => screen.getByTestId(testId).textContent;
const absent = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();

function expectFollows(first: HTMLElement, later: HTMLElement): void {
  expect(first.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

const firstEmailField = () =>
  screen.getAllByTestId("projection-detail-field-email")[0] as HTMLElement;

const nextStepScreen = detailOf(
  "next-detail",
  "next",
  [{ title: "All details", collapsed: true, fields: ["email"] }],
  { nextStep: { field: "status", contact: { fields: ["name"], phoneField: "phone" } } },
);

const toAccount = [expect.objectContaining({ screenId: "account-detail", entityId: "c-1" })];

const brand: NativeTheme = { ...COLORS, brandLook: true };

describe("a row of a related list", () => {
  test.each([
    ["on the record", undefined],
    ["on the list's own page", "people"],
  ])("opens the detail screen of its record: %s", async (_place, sectionId) => {
    const calls = show(peopleOf("team-detail", "person"), { sectionId, nativePrimitives: true });
    fireEvent.click(await waitFor(() => screen.getByText("Harbour Lofts")));
    expect(calls.navigations).toEqual([expect.objectContaining({ entity: "person", id: "acc-7" })]);
    expect(calls.rowDetails).toEqual([]);
  });

  test("without such a screen it opens the page drawn from the row", async () => {
    const calls = show(peopleOf("team-detail", "account"), { nativePrimitives: true });
    fireEvent.click(await waitFor(() => screen.getByText("Harbour Lofts")));
    expect(calls.navigations).toEqual([]);
    expect(calls.rowDetails).toHaveLength(1);
  });
});

describe("NativeProjectionDetail", () => {
  test("shows the next-step box with its number and folds a collapsed section", async () => {
    show(nextStepScreen, { nativePrimitives: true });

    await waitFor(() => screen.getByRole("link", { name: "+49 40 1234" }));
    screen.getByText("Call back");
    const header = screen.getByRole("button", { name: /All details/ });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
  });

  test("a subtitle part with a target opens it, the others stay text", async () => {
    const calls = show(linkedSubtitleScreen);

    const subtitle = await found("projection-detail-subtitle");
    expect(subtitle.textContent).toBe("ada@example.com · Company Analytical Engines");
    absent("projection-detail-subtitle-email");
    fireEvent.click(screen.getByTestId("projection-detail-subtitle-company"));
    expect(calls.navigations).toEqual(toAccount);
  });

  test("shows the record as grouped rows under a large navigation title", async () => {
    const calls = show(detailScreen);

    // The scroll view is there before the record is, so the system can tie the large title to it.
    screen.getByTestId("projection-detail");
    await found("projection-detail-status");
    expect(calls.titles).toContain("Ada Lovelace");
    expect(textOf("projection-detail-status")).toBe("active");
    expect(textOf("projection-detail-subtitle")).toBe("Analytical Engines");
    expect(textOf("projection-detail-metric-total")).toContain("12");
    expect(textOf("projection-detail-field-email")).toContain("ada@example.com");
    expect(textOf("projection-detail-field-email")).toContain("Email");
  });

  test("shows what changed while a sheet covered the page", async () => {
    const listeners = new Map<string, () => void>();
    const onReturn = returnSubscriptionOf({
      addListener: (event: "focus" | "blur", listener: () => void) => {
        listeners.set(event, listener);
        return () => listeners.delete(event);
      },
    });
    show(detailScreen, { onReturn });
    await found("projection-detail-status");
    listeners.get("blur")?.();
    changedStatus = "resolved";
    listeners.get("focus")?.();
    await waitFor(() => expect(textOf("projection-detail-status")).toBe("resolved"));
  });

  test("a related list is one row with its count; tapping it opens the section page", async () => {
    const calls = show(detailScreen);

    const row = await found("projection-detail-section-positions");
    await waitFor(() => expect(row.textContent).toContain("7"));
    expect(row.textContent).toContain("Positions");
    fireEvent.click(row);

    expect(calls.sections).toEqual([
      { screenId: "contact-detail", entityId: "c-1", sectionId: "positions", title: "Positions" },
    ]);
  });

  test("a header action is a row and runs when pressed", async () => {
    const calls = show(detailScreen);

    const action = await found("row-detail-action-open-account");
    expect(action.textContent).toContain("Open account");
    fireEvent.click(action);

    await waitFor(() => expect(calls.navigations.length).toBe(1));
  });

  test("in the brand look the primary and inline actions are buttons, the rest stay rows", async () => {
    const branded: ProjectionDetailScreenDefinition = {
      ...detailScreen,
      primaryAction: "open-account",
      inlineActions: ["close"],
      actions: [
        goTo("open-account", "Open account"),
        goTo("close", "Close"),
        goTo("other", "Other"),
      ],
    };
    const calls = show(branded, { theme: brand, nativePrimitives: true });

    const main = await found("projection-detail-main-actions");
    expect(main.textContent).toBe("Open accountClose");
    absent("row-detail-action-open-account");
    screen.getByTestId("row-detail-action-other");
    fireEvent.click(within(main).getByText("Close"));
    await waitFor(() => expect(calls.navigations.length).toBe(1));
  });

  test("Edit sits in the navigation bar and is no longer a row", async () => {
    const calls = show(detailScreen);

    await found("projection-detail-status");
    const button = calls.specs.at(-1)?.buttons?.[0];
    expect(button?.key).toBe("edit");
    expect(button?.label).toBeTruthy();
    absent("row-detail-action-edit");
    expect(textOf("row-detail-action-open-account")).toContain("Open account");
    button?.onPress();
    await waitFor(() => expect(calls.navigations.length).toBe(1));
  });

  test("the related list page lists its rows", async () => {
    const calls = show(detailScreen, { sectionId: "positions", nativePrimitives: true });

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
    show(privacyScreen);

    const action = await found("row-detail-action-delete-account");
    expectFollows(screen.getByTestId("projection-detail-field-email"), action);
    fireEvent.click(action);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]?.[1]).toBe("All data is gone for good");
    alert.mockRestore();
  });

  test("header actions come after the related list rows", async () => {
    show(detailScreen);

    const action = await found("row-detail-action-open-account");
    expectFollows(screen.getByTestId("projection-detail-section-positions"), action);
  });

  test("without a navigation header (a sheet) Edit stays a row", async () => {
    const calls = show(detailScreen, { header: false });

    fireEvent.click(await found("row-detail-action-edit"));
    await waitFor(() => expect(calls.navigations.length).toBe(1));
  });

  test("a section page is addressed by the section, not its position, when an earlier list is hidden", async () => {
    const sectionId = "contacts:query:task:list||||Tasks";
    show(phasedScreen, { sectionId, nativePrimitives: true });

    await waitFor(() => screen.getByText("Call back"));
  });

  describe("a related list without an id whose title is an i18n key", () => {
    const resolver = {
      ...createStaticLocaleResolver(),
      translate: (key: string) => (key === "contacts.tasks" ? "Aufgaben" : key),
    };
    const listKey = "contacts:query:task:list||||contacts.tasks";

    test("its row shows the count under the translated title", async () => {
      const calls = show(translatedListScreen, { resolver });
      const row = await found(`projection-detail-section-${listKey}`);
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
      show(translatedListScreen, { sectionId: listKey, resolver, nativePrimitives: true });
      await waitFor(() => screen.getByText("Call back"));
    });
  });

  test("a section page whose list is gone says so instead of rendering nothing", async () => {
    const sectionId = "contacts:query:draft:list||||Drafts";
    show(phasedScreen, { sectionId, nativePrimitives: true });

    await found("kumiko-screen-record-missing");
  });

  test("shows the screen description above and a section description under its group", async () => {
    show(describedScreen);

    const screenText = await found("projection-detail-description");
    expect(screenText.textContent).toBe("What we hold about you");
    const footnotes = screen.getAllByTestId("projection-detail-section-description");
    expect(footnotes).toHaveLength(1);
    expect(footnotes[0]?.textContent).toBe("Shown only to you");
    expect(firstEmailField().compareDocumentPosition(footnotes[0] as HTMLElement)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  test("an explained section is one card: heading, text, rows, then full-width action buttons", async () => {
    show(sectionsScreen, { sections: { Stub: StubNotes, Quiet: QuietSection } });

    const card = await found("projection-detail-card-Your data");
    expect(within(card).getByRole("heading").textContent).toBe("Your data");
    expect(screen.getAllByText("Your data")).toHaveLength(1);
    expect(screen.getAllByText("Shown only to you")).toHaveLength(1);
    const description = within(card).getByTestId("projection-detail-section-description");
    const row = within(card).getByTestId("projection-detail-field-email");
    expectFollows(description, row);
    expectFollows(row, within(card).getByTestId("render-edit-action-delete-account"));
  });

  test("an explained section keeps the titles of its field groups", async () => {
    const groups = [{ title: "Reachable at", fields: ["email"] }];
    show({
      ...describedScreen,
      layout: { sections: [{ title: "Your data", description: "Shown only to you", groups }] },
    });
    const card = await found("projection-detail-card-Your data");
    const groupTitle = within(card).getByText("Reachable at");
    const row = within(card).getByTestId("projection-detail-field-email");
    expectFollows(groupTitle, row);
    const titleBox = getComputedStyle(groupTitle);
    expect(titleBox.marginLeft).toBe(getComputedStyle(row).paddingLeft);
    expect(Number.parseFloat(titleBox.marginBottom)).toBeGreaterThanOrEqual(0);
  });

  test("an extension section gets the record and sits in a card; one that reports itself empty vanishes with its title", async () => {
    show(sectionsScreen, { sections: { Stub: StubNotes, Quiet: QuietSection } });

    const card = await found("projection-detail-extension-Notes");
    expect(within(card).getByRole("heading").textContent).toBe("Notes");
    expect(within(card).getByTestId("stub-notes").textContent).toBe("c-1|ada@example.com");
    await waitFor(() =>
      expect(isShown(screen.getByTestId("projection-detail-extension-Quiet"))).toBe(false),
    );
    expect(isShown(screen.getByTestId("quiet-body"))).toBe(false);
  });

  test("an extension section that reported itself empty comes back when it reports content again", async () => {
    reportQuietEmpty = undefined;
    show(sectionsScreen, { sections: { Stub: StubNotes, Quiet: RevivingSection } });
    await found("quiet-body");
    act(() => reportQuietEmpty?.(true));
    expect(isShown(screen.getByTestId("quiet-body"))).toBe(false);
    act(() => reportQuietEmpty?.(false));
    expect(isShown(screen.getByTestId("quiet-body"))).toBe(true);
    expect(isShown(screen.getByTestId("projection-detail-extension-Quiet"))).toBe(true);
  });

  test("a short read-only list stands on the page with its rows instead of behind a row", async () => {
    show(sectionsScreen, { sections: { Stub: StubNotes, Quiet: QuietSection } });

    await waitFor(() => screen.getByText("Call back"));
    absent("projection-detail-section-tasks");
    expect(screen.getAllByText("Tasks").length).toBeGreaterThan(0);
  });

  test("a list without its own header stands on the page with row actions, unless it can add or is long", () => {
    const list: Parameters<typeof isInlineList>[0] = {
      ...relatedList("Tasks", "task"),
      columns: [],
      showHeader: false,
      rowActions: [goTo("open-task", "Open")],
    };
    expect(isInlineList(list, 3)).toBe(true);
    expect(isInlineList(list, 11)).toBe(false);
    expect(isInlineList({ ...list, toolbarActions: [goTo("add", "Add")] }, 3)).toBe(false);
    expect(isInlineList({ ...list, showHeader: undefined }, 3)).toBe(false);
    expect(isInlineList({ ...list, showHeader: undefined, readOnly: true }, 3)).toBe(true);
  });

  test("a chart and a step list stand on the page with their heading, an empty step list is gone", async () => {
    const calls = show(usageScreen, { nativePrimitives: true });

    const chart = await found("chart-section");
    expect(chart.textContent).toContain("Usage");
    expect(chart.textContent).toContain("Per month");
    expect(within(chart).getByTestId("chart-plot").getAttribute("aria-label")).toContain("8");
    expect(textOf("step-list-section")).toContain("Sign the contract");
    expect(screen.queryByText("No steps")).toBeNull();
    fireEvent.click(screen.getByText("Change size"));
    expect(calls.navigations).toHaveLength(1);
  });
});

describe("NativeProjectionDetail reference fields and metrics", () => {
  test("a reference shows the name, never the stored id, and an empty metric is left out", async () => {
    show(ownedScreen, { entityId: "o-1" });
    const reference = await found("projection-detail-field-accountId");
    expect(reference.textContent).not.toContain("acc-7");
    await waitFor(() => expect(reference.textContent).toContain("Harbour Lofts"));
    // A record the lookup cannot find still says there is a value, without its id.
    const former = screen.getByTestId("projection-detail-field-formerAccountId");
    await waitFor(() => expect(former.textContent).toContain("kumiko.reference.unknown"));
    expect(former.textContent).not.toContain("acc-gone");
    screen.getByTestId("projection-detail-metric-total");
    absent("projection-detail-metric-unpaid");
  });
});

describe("NativeProjectionDetail in the iPhone system look", () => {
  onPlatform("ios");

  const helpButton = (bars: (readonly HeaderButtonSpec[])[]) =>
    bars.flat().find((button) => button.key === "help");

  test("the page description is help in the bar, not a paragraph; the group description is a footer after the fields", async () => {
    const calls = show(describedScreen, { extraButtons: true });

    const footnote = await found("projection-detail-section-description");
    absent("projection-detail-description");
    expect(helpButton(calls.bars)?.symbol).toBe("questionmark.circle");
    expectFollows(firstEmailField(), footnote);
    expect(footnote.textContent).toBe("Shown only to you");
  });

  test("the help opens a sheet with the description", async () => {
    const calls = show(describedScreen, { extraButtons: true });
    await found("projection-detail-section-description");
    absent("description-help-drawer");
    act(() => helpButton(calls.bars)?.onPress());
    const sheet = await found("description-help-drawer");
    expect(sheet.textContent).toContain("What we hold about you");
  });

  test("a subtitle part with a target is a navigation cell under the header, not a link in the line", async () => {
    const calls = show(linkedSubtitleScreen);
    const cell = await found("projection-detail-subtitle-company");
    expect(cell.textContent).toContain("Company");
    expect(cell.textContent).toContain("Analytical Engines");
    expect(textOf("projection-detail-subtitle")).toBe("ada@example.com");
    fireEvent.click(cell);
    expect(calls.navigations).toEqual(toAccount);
  });

  test("a record leaves out empty fields and what the header says, and gives every titled block its own group", async () => {
    show(recordScreen);
    await found("projection-detail-field-email");
    absent("projection-detail-field-fax");
    absent("projection-detail-field-company");
    absent("projection-detail-field-status");
    absent("projection-detail-card-Master data");
    screen.getByText("Contact");
    screen.getByText("Assignment");
    screen.getByTestId("projection-detail-field-total");
    screen.getByText("What we hold");
  });

  const mailField = { field: "email", format: "email" } as const;

  test("an email the header only repeats as text keeps its row with the mail link, plain text does not", async () => {
    show({
      ...recordScreen,
      header: { title: "name", subtitle: [{ field: "email" }, { field: "company" }] },
      layout: { sections: [{ title: "Contact", fields: [mailField, "company"] }] },
    });
    const row = await found("projection-detail-field-email");
    expect(row.getAttribute("role")).toBe("link");
    expect(row.textContent).toContain("ada@example.com");
    absent("projection-detail-field-company");
  });

  test("an email whose header part opens a screen keeps its row with the mail link", async () => {
    const navigate = { screen: "account-detail", entityId: "id" };
    show({
      ...recordScreen,
      header: { title: "name", subtitle: [{ field: "email", navigate }] },
      layout: { sections: [{ title: "Contact", fields: [mailField] }] },
    });
    const row = await found("projection-detail-field-email");
    expect(row.getAttribute("role")).toBe("link");
    screen.getByTestId("projection-detail-subtitle-email");
  });

  test("a reference row goes only when its header part really is a link for this role", async () => {
    const companyRef = { field: "company", refEntity: "account", refLabelField: "name" };
    const referencing = (target: string): ProjectionDetailScreenDefinition => ({
      ...recordScreen,
      header: {
        title: "name",
        subtitle: [{ field: "company", navigate: { screen: target, entityId: "id" } }],
      },
      layout: { sections: [{ title: "Contact", fields: ["email", companyRef] }] },
    });

    show(referencing("restricted-detail"));
    await found("projection-detail-field-company");
    cleanup();

    show(referencing("account-detail"));
    await found("projection-detail-field-email");
    screen.getByTestId("projection-detail-subtitle-company");
    absent("projection-detail-field-company");
  });

  test("a field a metric tile already shows is left out, and its group goes with it", async () => {
    show({ ...recordScreen, metrics: [{ field: "total", label: "Total" }] });
    await found("projection-detail-field-email");
    absent("projection-detail-field-total");
    expect(screen.queryByText("Assignment")).toBeNull();
    screen.getByTestId("projection-detail-metric-total");
  });

  test("a field whose metric tile is hidden on the phone stays in its section", async () => {
    show({ ...recordScreen, metrics: [{ field: "total", label: "Total", hideOnNarrow: true }] });
    await found("projection-detail-field-total");
    absent("projection-detail-metric-total");
  });

  test("a visible section whose fields are all empty keeps its title above its actions", async () => {
    show(privacyEmptyScreen);
    await found("row-detail-action-delete-account");
    absent("projection-detail-field-email");
    screen.getByText("Your data");
  });

  test("the status is a grey line without a coloured badge or dot for a settled state", async () => {
    show(recordScreen);
    const status = await found("projection-detail-status");
    expect(status.textContent).toBe("active");
    absent("projection-detail-status-dot");
  });

  test.each<[string, "ios" | "android", NativeTheme | undefined]>([
    ["the brand look", "ios", brand],
    ["Android", "android", undefined],
  ])("%s keeps the card, the empty field and the duplicate", async (_name, os, theme) => {
    setPlatform(os);
    show(recordScreen, { theme });
    await found("projection-detail-card-Master data");
    screen.getByTestId("projection-detail-field-fax");
    screen.getByTestId("projection-detail-field-company");
  });

  test.each<[string, "ios" | "android", NativeTheme | undefined]>([
    ["the brand look", "ios", brand],
    ["Android", "android", undefined],
  ])("%s keeps the description paragraph", async (_name, os, theme) => {
    setPlatform(os);
    const calls = show(describedScreen, { theme, extraButtons: true });
    await found("projection-detail-description");
    expect(helpButton(calls.bars)).toBeUndefined();
  });
});
