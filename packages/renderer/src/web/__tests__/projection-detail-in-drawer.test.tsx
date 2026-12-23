// A list row opens its projectionDetail (tabs, related tab, header actions) in a wide drawer.

import { describe, expect, type Mock, mock, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { FeatureSchema, NavApi } from "../../index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
  NavProvider,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import {
  createMockDispatcher,
  type MockQueryHandler,
  type MockWriteHandler,
  render,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

const drawerAction = {
  kind: "drawer",
  id: "open-offer",
  label: "offers:action:open",
  screen: "offer-detail",
  rowClick: true,
  inMenu: false,
} as const;

const offerList: ProjectionListScreenDefinition = {
  id: "offer-list",
  type: "projectionList",
  query: "offers:query:offer:list",
  columns: [{ field: "title", label: "offers:col:title" }],
  rowActions: [
    {
      kind: "drawer",
      id: "open-offer",
      label: "offers:action:open",
      screen: "offer-detail",
      rowClick: true,
      inMenu: false,
      width: "wide",
    },
  ],
};

const addNoteAction = {
  kind: "drawer",
  id: "add-note",
  label: "offers:action:add-note",
  screen: "position-note",
} as const;

const positionsSection = {
  id: "positions",
  kind: "relatedList",
  title: "Positions",
  query: "offers:query:offer:positions",
  parentParam: "offerId",
  columns: [{ field: "label", label: "offers:col:label" }],
} as const;

const offerDetail: ProjectionDetailScreenDefinition = {
  id: "offer-detail",
  type: "projectionDetail",
  query: "offers:query:offer:detail",
  idParam: "offerId",
  layout: {
    mode: "tabs",
    sections: [
      { id: "details", tabLabel: "Details", title: "Details", fields: ["status"] },
      {
        ...positionsSection,
        tabLabel: "Positions",
        rowActions: [{ ...addNoteAction, params: { pick: ["label"] } }],
      },
    ],
  },
  fieldLabels: { status: "offers:detail:status" },
  actions: [
    {
      kind: "writeHandler",
      id: "accept",
      label: "offers:action:accept",
      handler: "offers:write:offer:accept",
    },
  ],
};

const positionNote: ActionFormScreenDefinition = {
  id: "position-note",
  type: "actionForm",
  handler: "offers:write:position:note",
  fields: { label: { type: "text" }, note: { type: "text", required: true } },
  layout: { sections: [{ fields: ["label", "note"] }] },
};

const schema: FeatureSchema = {
  featureName: "offers",
  entities: {},
  screens: [offerList, offerDetail, positionNote],
};

const DETAIL_DRAWER = "toolbar-drawer-open-offer";

type Translations = Readonly<Record<string, Readonly<Record<string, string>>>>;
type RecordedQuery = { readonly type: string; readonly payload: unknown };

/** Answers list, detail and positions queries with one row each and records every call. */
function makeServer(
  row: Record<string, unknown> = {},
  detail: Record<string, unknown> = { status: "draft" },
) {
  const queries: RecordedQuery[] = [];
  const rows = (entry: Record<string, unknown>) => ({ rows: [entry], nextCursor: null });
  const query: MockQueryHandler = async (type: string, payload: unknown) => {
    queries.push({ type, payload });
    if (type === "offers:query:offer:detail") {
      return { isSuccess: true, data: { id: "o1", ...detail } };
    }
    if (type === "offers:query:offer:positions") {
      return { isSuccess: true, data: rows({ id: "p1", label: "Position A" }) };
    }
    return { isSuccess: true, data: rows({ id: "o1", title: "Offer 1", ...row }) };
  };
  const count = (type: string): number => queries.filter((q) => q.type === type).length;
  return { query, queries, count };
}

function mount(
  schemaUnderTest: FeatureSchema,
  {
    query = makeServer().query,
    write,
    nav,
    translations,
    screenId = "offer-list",
  }: {
    query?: MockQueryHandler;
    write?: Mock<MockWriteHandler>;
    nav?: NavApi;
    translations?: Translations;
    screenId?: string;
  } = {},
): void {
  const dispatcher = createMockDispatcher({ query, ...(write && { write }) });
  let tree = (
    <DispatcherProvider dispatcher={dispatcher}>
      <KumikoScreen schema={schemaUnderTest} qn={`offers:screen:${screenId}`} />
    </DispatcherProvider>
  );
  if (nav) tree = <NavProvider value={nav}>{tree}</NavProvider>;
  if (translations) {
    tree = (
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[kumikoDefaultTranslations, translations]}
      >
        {tree}
      </LocaleProvider>
    );
  }
  render(tree);
}

/** Server whose accept write changes the detail status, plus a stub nav on the list. */
function renderList(schemaUnderTest: FeatureSchema = schema, translations?: Translations) {
  const detail = { status: "draft" };
  const server = makeServer({}, detail);
  const write = mock<MockWriteHandler>(async (type: string) => {
    if (type === "offers:write:offer:accept") detail.status = "accepted";
    return { isSuccess: true, data: {} };
  });
  const setSearchParams = mock<NavApi["setSearchParams"]>(() => {});
  const nav = createStubNav({ route: { screenId: "offers:screen:offer-list" }, setSearchParams });
  mount(schemaUnderTest, {
    query: server.query,
    write,
    nav,
    ...(translations && { translations }),
  });
  return { ...server, write, setSearchParams };
}

async function openDetail(): Promise<HTMLElement> {
  await waitFor(() => screen.getByText("Offer 1"));
  await userEvent.setup().click(screen.getByText("Offer 1"));
  return waitFor(() => screen.getByTestId(DETAIL_DRAWER));
}

const find = (container: HTMLElement, testId: string) =>
  waitFor(() => within(container).getByTestId(testId));

const click = (container: HTMLElement, testId: string) =>
  userEvent.setup().click(within(container).getByTestId(testId));

const closeDrawer = (drawer: HTMLElement) =>
  userEvent.setup().click(within(drawer).getByRole("button", { name: /close|schlie/i }));

async function inputOf(container: HTMLElement, field: string): Promise<HTMLInputElement> {
  return waitFor(() => {
    const input = within(container).getByTestId(`field-${field}`).querySelector("input");
    if (input === null) throw new Error(`expected an <input> inside field-${field}`);
    return input;
  });
}

async function openPositionsTab(drawer: HTMLElement): Promise<void> {
  await find(drawer, "kumiko-screen-projection-detail-tabs");
  await click(drawer, "kumiko-screen-projection-detail-tabs-positions");
  await waitFor(() => within(drawer).getByText("Position A"));
}

async function openNoteFromRow(drawer: HTMLElement): Promise<HTMLElement> {
  await userEvent
    .setup()
    .click(await waitFor(() => within(drawer).getByTestId("row-p1-action-add-note")));
  return waitFor(() => screen.getByTestId("toolbar-drawer-add-note"));
}

describe("detail drawer with unsent writeForm input", () => {
  test("closing asks before discarding the input, and keeps the drawer open meanwhile", async () => {
    const noteSection = {
      id: "note",
      tabLabel: "Note",
      kind: "writeForm",
      title: "Add note",
      fieldDefs: { body: { type: "text" } },
      fields: ["body"],
      handler: "offers:write:offer:add-note",
    } as const;
    const layout = {
      mode: "tabs",
      sections: [...offerDetail.layout.sections, noteSection],
    } as const;
    mount({ ...schema, screens: [offerList, { ...offerDetail, layout }, positionNote] });
    const drawer = await openDetail();
    await find(drawer, "kumiko-screen-projection-detail-tabs-note");
    await click(drawer, "kumiko-screen-projection-detail-tabs-note");
    await userEvent.setup().type(await inputOf(drawer, "body"), "unsent");

    await closeDrawer(drawer);

    await waitFor(() => screen.getByTestId("drawer-discard-dialog"));
    screen.getByTestId(DETAIL_DRAWER);
  });
});

const statusText = (drawer: HTMLElement) =>
  within(drawer).getByTestId("field-value-status").textContent;

describe("row click opens the projectionDetail in a drawer", () => {
  test("shows the detail with tabs for the clicked row, in a wide panel", async () => {
    const { queries } = renderList();
    const drawer = await openDetail();

    await find(drawer, "field-value-status");
    within(drawer).getByTestId("kumiko-screen-projection-detail-tabs");
    const detailQuery = queries.find((q) => q.type === "offers:query:offer:detail");
    expect(detailQuery?.payload).toEqual({ offerId: "o1" });
    expect(drawer.getAttribute("style") ?? "").toContain("width: 1280px");
  });

  test("a header action is visible in the drawer and its write refreshes the detail", async () => {
    const { write } = renderList();
    const drawer = await openDetail();
    await waitFor(() => expect(statusText(drawer)).toBe("draft"));

    await click(drawer, "render-edit-action-accept");

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]?.[0]).toBe("offers:write:offer:accept");
    await waitFor(() => expect(statusText(drawer)).toBe("accepted"));
  });

  test("switching tabs does not touch the search params of the list behind", async () => {
    const { setSearchParams } = renderList();
    const drawer = await openDetail();

    await openPositionsTab(drawer);

    expect(setSearchParams).not.toHaveBeenCalled();
  });

  test("a related row action opens a second drawer; submit reloads the related tab", async () => {
    const { count, write } = renderList();
    const detailDrawer = await openDetail();
    await openPositionsTab(detailDrawer);
    const positionQueriesBefore = count("offers:query:offer:positions");

    const noteDrawer = await openNoteFromRow(detailDrawer);
    screen.getByTestId(DETAIL_DRAWER);
    expect((await inputOf(noteDrawer, "label")).value).toBe("Position A");
    await userEvent.setup().type(await inputOf(noteDrawer, "note"), "hello");
    await click(noteDrawer, "render-edit-submit");

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]?.[0]).toBe("offers:write:position:note");
    await waitFor(() => expect(screen.queryByTestId("toolbar-drawer-add-note")).toBeNull());
    await waitFor(() =>
      expect(count("offers:query:offer:positions")).toBeGreaterThan(positionQueriesBefore),
    );
    screen.getByTestId(DETAIL_DRAWER);
  });

  test("closing the detail drawer reloads the list behind it", async () => {
    const { count } = renderList();
    const drawer = await openDetail();
    await find(drawer, "field-value-status");
    const listQueriesBefore = count("offers:query:offer:list");

    await closeDrawer(drawer);

    await waitFor(() => expect(screen.queryByTestId(DETAIL_DRAWER)).toBeNull());
    await waitFor(() =>
      expect(count("offers:query:offer:list")).toBeGreaterThan(listQueriesBefore),
    );
  });
});

function withDetail(
  extra: Partial<ProjectionDetailScreenDefinition>,
  listExtra: Partial<(typeof offerList.rowActions & object)[number]> = {},
): FeatureSchema {
  return {
    ...schema,
    screens: [
      { ...offerList, rowActions: [{ ...offerList.rowActions?.[0], ...listExtra } as never] },
      { ...offerDetail, layout: { mode: "single", sections: [] }, ...extra },
      positionNote,
    ],
  };
}

describe("detail drawer layout and header", () => {
  const footerSchema = withDetail({
    layout: {
      mode: "single",
      sections: [
        { id: "details", title: "Details", fields: ["status"] },
        {
          kind: "writeForm",
          placement: "footer",
          fieldDefs: { message: { type: "text" } },
          fields: ["message"],
          actions: [
            { kind: "writeHandler", id: "send", label: "Send", handler: "offers:write:offer:send" },
          ],
        },
      ],
    },
  });

  test("only the record content scrolls; the footer is a pinned sibling below it", async () => {
    mount(footerSchema);
    const drawer = await openDetail();
    const footer = await find(drawer, "write-form-footer");
    const scroller = within(drawer).getByTestId("field-value-status").closest(".overflow-y-auto");
    expect(scroller).not.toBeNull();
    expect(scroller?.contains(footer)).toBe(false);
    const pinned = footer.parentElement;
    expect(pinned?.className).toContain("shrink-0");
    expect(pinned?.className).not.toContain("border-t");
    expect(pinned?.previousElementSibling?.className).toContain("overflow-y-auto");
    expect(pinned?.previousElementSibling?.contains(scroller)).toBe(true);
  });

  test("the drawer header shows the primary and the secondary status badge", async () => {
    const header = { title: "status", status: "status", secondaryStatus: "stage" };
    mount(withDetail({ header }), {
      query: makeServer({}, { status: "draft", stage: "overdue" }).query,
    });
    const drawer = await openDetail();
    const badge = await find(drawer, "kumiko-screen-projection-detail-secondary-status");
    expect(badge.textContent).toBe("overdue");
    within(drawer).getByTestId("kumiko-screen-projection-detail-status");
  });

  test("title and subtitle resolve {name} params picked from the row", async () => {
    const layout = {
      mode: "single",
      sections: [{ id: "d", title: "D", fields: ["status"] }],
    } as const;
    const params = { pick: ["quoteNumber", "title"] };
    const listExtra = {
      title: "offers:drawer:title",
      subtitle: "offers:drawer:subtitle",
      params,
    };
    const en = {
      "offers:drawer:title": "Quote {quoteNumber}",
      "offers:drawer:subtitle": "For {title}",
    };
    mount(withDetail({ layout }, listExtra), {
      query: makeServer({ quoteNumber: "A-17" }).query,
      translations: { en },
    });
    await openDetail();
    expect(screen.getByTestId(`${DETAIL_DRAWER}-header`).textContent).toContain("Quote A-17");
    expect(screen.getByTestId(`${DETAIL_DRAWER}-subtitle`).textContent).toBe("For Offer 1");
  });
});

describe("headingFields feed the drawer heading only", () => {
  const headingAction = {
    ...addNoteAction,
    title: "offers:drawer:title",
    subtitle: "offers:drawer:subtitle",
    headingFields: ["label", "gone"],
  };
  const headingSchema: FeatureSchema = {
    ...schema,
    screens: [
      offerList,
      {
        ...offerDetail,
        layout: {
          mode: "single",
          sections: [{ ...positionsSection, rowActions: [headingAction] }],
        },
      },
      {
        ...positionNote,
        fields: { note: { type: "text", required: true } },
        layout: { sections: [{ fields: ["note"] }] },
      },
    ],
  };

  test("subtitle shows row values, a missing one as empty, and the payload stays clean", async () => {
    const en = { "offers:drawer:title": "Note", "offers:drawer:subtitle": "{label} / {gone}" };
    const { write } = renderList(headingSchema, { en });
    const noteDrawer = await openNoteFromRow(await openDetail());

    const subtitle = within(noteDrawer).getByTestId("toolbar-drawer-add-note-subtitle");
    expect(subtitle.textContent).toBe("Position A / ");
    await userEvent.setup().type(await inputOf(noteDrawer, "note"), "hello");
    await click(noteDrawer, "render-edit-submit");

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]?.[1]).toEqual({ note: "hello" });
  });
});

describe("field actions in a fields section", () => {
  const regenerate = {
    kind: "writeHandler",
    id: "regenerate",
    label: "Regenerate",
    handler: "offers:write:offer:regenerate",
    display: "button",
  } as const;
  const annotate = {
    kind: "drawer",
    id: "annotate",
    label: "Annotate",
    screen: "position-note",
    display: "button",
    params: { pick: ["status"] },
  } as const;
  const fieldActionSchema = withDetail({
    layout: {
      mode: "single",
      sections: [
        { id: "d", title: "D", fields: [{ field: "status", actions: [regenerate, annotate] }] },
      ],
    },
  });

  async function openStatusField(options: Parameters<typeof mount>[1] = {}) {
    mount(fieldActionSchema, options);
    return find(await openDetail(), "field-status");
  }

  test("buttons sit beside the value and a write action runs against the record", async () => {
    const write = mock<MockWriteHandler>(async () => ({ isSuccess: true, data: {} }));
    const holder = await openStatusField({ write });
    within(holder).getByTestId("render-edit-action-annotate");

    await click(holder, "render-edit-action-regenerate");

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]?.[0]).toBe("offers:write:offer:regenerate");
  });

  test("buttons render when the value is empty", async () => {
    const holder = await openStatusField({ query: makeServer({}, { status: null }).query });

    within(holder).getByTestId("render-edit-action-regenerate");
  });

  test("a drawer field action opens its screen in a second drawer with the prefill", async () => {
    const holder = await openStatusField();

    await click(holder, "render-edit-action-annotate");

    await waitFor(() => screen.getByTestId("toolbar-drawer-annotate"));
    screen.getByTestId(DETAIL_DRAWER);
  });
});

describe("actionForm cancelInDrawer", () => {
  async function openNote(cancelInDrawer: boolean): Promise<HTMLElement> {
    const note = { ...positionNote, ...(cancelInDrawer && { cancelInDrawer: true as const }) };
    mount({ ...schema, screens: [offerList, offerDetail, note] });
    const detailDrawer = await openDetail();
    await openPositionsTab(detailDrawer);
    return openNoteFromRow(detailDrawer);
  }

  test("without the flag a drawer form has no Cancel button", async () => {
    const noteDrawer = await openNote(false);

    expect(within(noteDrawer).queryByTestId("render-edit-cancel")).toBeNull();
  });

  test("Cancel closes the pristine drawer, labelled Cancel", async () => {
    const noteDrawer = await openNote(true);
    const cancel = within(noteDrawer).getByTestId("render-edit-cancel");
    expect(cancel.textContent).toMatch(/cancel|abbrech/i);

    await userEvent.setup().click(cancel);

    await waitFor(() => expect(screen.queryByTestId("toolbar-drawer-add-note")).toBeNull());
  });

  test("Cancel asks before discarding unsent input", async () => {
    const noteDrawer = await openNote(true);
    await userEvent.setup().type(await inputOf(noteDrawer, "note"), "unsent");

    await click(noteDrawer, "render-edit-cancel");

    await waitFor(() => screen.getByTestId("drawer-discard-dialog"));
    screen.getByTestId("toolbar-drawer-add-note");
  });
});

describe("entityList row click opens the projectionDetail in a drawer", () => {
  const offerEntityList: EntityListScreenDefinition = {
    id: "offer-entity-list",
    type: "entityList",
    entity: "offer",
    columns: ["title"],
    rowActions: [drawerAction],
  };
  const entitySchema: FeatureSchema = {
    featureName: "offers",
    entities: { offer: { fields: { title: { type: "text" } } } as unknown as EntityDefinition },
    screens: [offerEntityList, offerDetail, positionNote],
  };

  function renderEntityList() {
    const { query, queries } = makeServer();
    const navigate = mock<NavApi["navigate"]>(() => {});
    const route = { screenId: "offers:screen:offer-entity-list" };
    const nav = createStubNav({ route, navigate });
    mount(entitySchema, { query, nav, screenId: "offer-entity-list" });
    return { queries, navigate };
  }

  test("a row click opens the detail with the row id, without navigating to edit", async () => {
    const { queries, navigate } = renderEntityList();
    const drawer = await openDetail();

    await find(drawer, "field-value-status");
    expect(queries.find((q) => q.type === "offers:query:offer:detail")?.payload).toEqual({
      offerId: "o1",
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  test("closing the drawer queries the list again", async () => {
    const { queries } = renderEntityList();
    const drawer = await openDetail();
    await find(drawer, "field-value-status");
    const isListQuery = (q: RecordedQuery): boolean => q.type !== "offers:query:offer:detail";
    const listQueriesBefore = queries.filter(isListQuery).length;

    await closeDrawer(drawer);

    await waitFor(() => expect(screen.queryByTestId(DETAIL_DRAWER)).toBeNull());
    await waitFor(() =>
      expect(queries.filter(isListQuery).length).toBeGreaterThan(listQueriesBefore),
    );
  });
});
