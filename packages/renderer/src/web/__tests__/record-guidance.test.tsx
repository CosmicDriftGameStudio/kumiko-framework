// Row tone / hint cell on projectionList and the breadcrumb, summary, banner and steps blocks on projectionDetail.
import { describe, expect, mock, test } from "bun:test";
import type {
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { NavApi } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { DataTable } from "./_primitives-helpers.tsx";
import {
  createMockDispatcher,
  fireEvent,
  type MockQueryHandler,
  type MockWriteHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const listScreen: ProjectionListScreenDefinition = {
  id: "orders",
  type: "projectionList",
  query: "shop:query:order:list",
  rowToneField: "tone",
  columns: [{ field: "name" }, { field: "next", hint: { detailField: "due", reasonField: "why" } }],
};

function renderList(rows: readonly Record<string, unknown>[]): void {
  const query: MockQueryHandler = async () => ({
    isSuccess: true,
    data: { rows, nextCursor: null },
  });
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
      <KumikoScreen
        schema={{ featureName: "shop", entities: {}, screens: [listScreen] }}
        qn="shop:screen:orders"
      />
    </DispatcherProvider>,
  );
}

describe("projectionList row guidance", () => {
  test("rowToneField draws the tone stripe, the hint cell shows sentence, detail and tone", async () => {
    renderList([
      { id: "o1", name: "Order 1", next: "Call customer", due: "today", why: "Late", tone: "bad" },
    ]);
    await waitFor(() => screen.getByText("Order 1"));
    expect(screen.getByText("Order 1").closest("tr")?.className).toContain("--color-status-bad");
    const sentence = screen.getByText("Call customer");
    expect(sentence.closest("[data-hint-tone]")?.getAttribute("data-hint-tone")).toBe("bad");
    screen.getByText("today");
  });

  test("an empty hint shows the translated empty label and the Why toggle opens the reason", async () => {
    renderList([
      { id: "o1", name: "Order 1", next: "", why: "x", tone: "ok" },
      { id: "o2", name: "Order 2", next: "Ship it", why: "Paid already", tone: "ok" },
    ]);
    await waitFor(() => screen.getByText("Nothing open"));
    expect(screen.queryByText("Paid already")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Why?" }));
    screen.getByText("Paid already");
  });

  test("an empty hint in the row-open first cell stays a button that opens the row", () => {
    const onRowClick = mock();
    render(
      <DataTable
        columns={[
          {
            field: "next",
            label: "Next",
            type: "text",
            sortable: false,
            hint: { emptyLabel: "Nothing open", reasonLabel: "Why?" },
          },
        ]}
        rows={[{ id: "r1", values: { next: "" } }]}
        testId="dt"
        onRowClick={onRowClick}
        rowActions={[{ id: "open", label: "Open", rowClick: true, onTrigger: mock() }]}
      />,
    );
    const opener = screen.getByText("Nothing open");
    expect(opener.tagName).toBe("BUTTON");
    fireEvent.click(opener);
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });

  test("a hint in the row-open first cell keeps the reason behind its own toggle", () => {
    const onRowClick = mock();
    render(
      <DataTable
        columns={[
          {
            field: "next",
            label: "Next",
            type: "text",
            sortable: false,
            hint: { emptyLabel: "Nothing open", reasonLabel: "Why?", reasonField: "why" },
          },
        ]}
        rows={[{ id: "r1", values: { next: "Ship it", why: "Paid already" } }]}
        testId="dt"
        onRowClick={onRowClick}
        rowActions={[{ id: "open", label: "Open", rowClick: true, onTrigger: mock() }]}
      />,
    );
    const sentence = screen.getByText("Ship it");
    expect(screen.queryByText("Paid already")).toBeNull();
    fireEvent.click(sentence);
    expect(onRowClick).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Why?" }));
    screen.getByText("Paid already");
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });
});

const archive = {
  kind: "writeHandler",
  id: "archive",
  label: "Archive it",
  handler: "shop:write:order:archive",
} as const;

const detailScreen: ProjectionDetailScreenDefinition = {
  id: "order-detail",
  type: "projectionDetail",
  query: "shop:query:order:detail",
  breadcrumb: { field: "path" },
  summary: { field: "line", toneField: "tone" },
  banner: { field: "notice", actions: [{ ...archive, icon: "archive" }] },
  progress: { field: "progress" },
  steps: {
    field: "steps",
    actions: [{ ...archive, id: "close", label: "Close it", icon: "archive" }],
  },
  layout: { sections: [{ title: "Order", fields: ["name"] }] },
};

function renderDetail(
  data: Record<string, unknown>,
  write?: MockWriteHandler,
  definition: ProjectionDetailScreenDefinition = detailScreen,
): void {
  const query: MockQueryHandler = async () => ({ isSuccess: true, data });
  render(
    <DispatcherProvider
      dispatcher={createMockDispatcher({ query, ...(write !== undefined && { write }) })}
    >
      <KumikoScreen
        schema={{ featureName: "shop", entities: {}, screens: [definition] }}
        qn="shop:screen:order-detail"
        entityId="o1"
      />
    </DispatcherProvider>,
  );
}

const FULL = {
  id: "o1",
  name: "Order 1",
  path: [{ label: "Orders" }, { label: "Order 1" }],
  line: "Waiting for payment",
  tone: "warn",
  notice: { title: "Overdue", text: "14 days late", tone: "bad" },
  steps: [
    { id: "s1", title: "Send reminder", detail: "by Friday", why: "No payment yet" },
    { id: "s2", title: "Escalate" },
  ],
};

describe("projectionDetail record guidance blocks", () => {
  test("renders breadcrumb, summary, banner and steps from the record", async () => {
    renderDetail(FULL);
    await waitFor(() => screen.getByText("Waiting for payment"));
    expect(screen.getByTestId("kumiko-screen-projection-detail-breadcrumb").textContent).toContain(
      "Orders",
    );
    expect(screen.getByTestId("kumiko-screen-projection-detail-summary").textContent).toBe(
      "Waiting for payment",
    );
    const banner = screen.getByTestId("kumiko-screen-projection-detail-banner");
    expect(banner.textContent).toContain("Overdue");
    expect(banner.textContent).toContain("14 days late");
    screen.getByText("Send reminder");
    screen.getByText("Escalate");
  });

  test("the steps reason sits behind a toggle", async () => {
    renderDetail(FULL);
    await waitFor(() => screen.getByText("Send reminder"));
    expect(screen.queryByText("No payment yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Why?" }));
    screen.getByText("No payment yet");
  });

  test("banner and steps actions dispatch their handler with the shown record id", async () => {
    const write = mock<MockWriteHandler>(async (_type: string, _payload: unknown) => ({
      isSuccess: true,
      data: {},
    }));
    renderDetail(FULL, write);
    await waitFor(() => screen.getByText("Send reminder"));
    fireEvent.click(screen.getAllByRole("button", { name: "Close it" })[0] as HTMLElement);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]?.[0]).toBe("shop:write:order:archive");
    expect(write.mock.calls[0]?.[1]).toEqual({ id: "o1" });
  });

  test("a singleton detail whose row has no id offers no payload-less step action, so no step key is sent as id", async () => {
    const write = mock<MockWriteHandler>(async (_type: string, _payload: unknown) => ({
      isSuccess: true,
      data: {},
    }));
    const { id: _omitted, ...rowWithoutId } = FULL;
    renderDetail(rowWithoutId, write, {
      ...detailScreen,
      singleton: true,
    });
    await waitFor(() => screen.getByText("Send reminder"));
    expect(screen.queryByRole("button", { name: "Close it" })).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  test("a notice tone outside SelectOptionTone falls back to the info banner", async () => {
    renderDetail({ ...FULL, notice: { title: "Overdue", tone: "loud" } });
    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-banner"));
    const banner = screen.getByTestId("kumiko-screen-projection-detail-banner");
    expect(banner.getAttribute("data-variant")).toBe("info");
  });

  test("a step without a title is dropped", async () => {
    renderDetail({ ...FULL, steps: [{ id: "s0", title: "", tone: "bad" }, ...FULL.steps] });
    await waitFor(() => screen.getByText("Send reminder"));
    const steps = screen.getByTestId("kumiko-screen-projection-detail-steps");
    expect(steps.querySelector("[data-tone='bad']")).toBeNull();
    expect(steps.textContent).toContain("Escalate");
  });

  test("null banner, empty summary and empty path drop their blocks; empty steps show the empty label", async () => {
    renderDetail({ ...FULL, notice: null, line: "", path: [], steps: [] });
    await waitFor(() => screen.getByText("Order 1"));
    expect(screen.queryByTestId("kumiko-screen-projection-detail-banner")).toBeNull();
    expect(screen.queryByTestId("kumiko-screen-projection-detail-summary")).toBeNull();
    expect(screen.queryByTestId("kumiko-screen-projection-detail-breadcrumb")).toBeNull();
    screen.getByTestId("kumiko-screen-projection-detail-steps");
  });

  test("banner layout stacked draws the title as a bold block, not the muted inline title", async () => {
    renderDetail(FULL, undefined, {
      ...detailScreen,
      banner: { field: "notice", layout: "stacked" },
    });
    const banner = await screen.findByTestId("kumiko-screen-projection-detail-banner");
    expect(banner.querySelector("div.font-semibold")?.textContent).toBe("Overdue");
    expect(banner.querySelector("div.text-xs")).toBeNull();
  });

  test("the default banner keeps the muted inline title", async () => {
    renderDetail(FULL);
    const banner = await screen.findByTestId("kumiko-screen-projection-detail-banner");
    expect(banner.querySelector("div.font-semibold")).toBeNull();
    expect(banner.querySelector("div.text-xs")?.textContent).toBe("Overdue");
  });

  test("a busy notice spins its icon, a plain one keeps it still", async () => {
    renderDetail({ ...FULL, notice: { title: "Syncing", tone: "neutral", busy: true } });
    const busyBanner = await screen.findByTestId("kumiko-screen-projection-detail-banner");
    expect(busyBanner.querySelector("svg")?.getAttribute("class")).toContain("animate-spin");
  });

  test("a notice without busy has no spinning icon", async () => {
    renderDetail(FULL);
    const banner = await screen.findByTestId("kumiko-screen-projection-detail-banner");
    expect(banner.querySelector("svg")?.getAttribute("class") ?? "").not.toContain("animate-spin");
  });

  const metricsScreen: ProjectionDetailScreenDefinition = {
    ...detailScreen,
    metrics: [{ field: "name", label: "Name" }],
  };

  test("metrics sit before the banner by default", async () => {
    renderDetail(FULL, undefined, metricsScreen);
    const banner = await screen.findByTestId("kumiko-screen-projection-detail-banner");
    const metric = screen.getByTestId("kumiko-screen-projection-detail-metric-name");
    expect(metric.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("metricsPlacement.wide after-guidance puts the banner before the metric band", async () => {
    renderDetail(FULL, undefined, {
      ...metricsScreen,
      metricsPlacement: { wide: "after-guidance" },
    });
    const banner = await screen.findByTestId("kumiko-screen-projection-detail-banner");
    const metric = screen.getByTestId("kumiko-screen-projection-detail-metric-name");
    expect(banner.compareDocumentPosition(metric) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  const tabbedSummary: ProjectionDetailScreenDefinition = {
    ...detailScreen,
    summary: { field: "line", showOnTabs: ["details"] },
    layout: {
      mode: "tabs",
      sections: [
        { id: "overview", title: "Overview", fields: ["name"] },
        { id: "details", title: "Details", fields: ["name"] },
      ],
    },
  };

  function renderTabbedSummary(tab: string): void {
    const query: MockQueryHandler = async () => ({ isSuccess: true, data: FULL });
    const navApi: NavApi = {
      route: undefined,
      navigate: () => {},
      replace: () => {},
      hrefFor: () => "",
      searchParams: { tab },
      setSearchParams: () => {},
    };
    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
          <KumikoScreen
            schema={{ featureName: "shop", entities: {}, screens: [tabbedSummary] }}
            qn="shop:screen:order-detail"
            entityId="o1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );
  }

  test("summary showOnTabs shows the sentence on the listed tab", async () => {
    renderTabbedSummary("details");
    await screen.findByTestId("kumiko-screen-projection-detail-summary");
  });

  test("summary showOnTabs hides the sentence on another tab", async () => {
    renderTabbedSummary("overview");
    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-banner"));
    expect(screen.queryByTestId("kumiko-screen-projection-detail-summary")).toBeNull();
  });

  const CHAIN = {
    title: "Order to cash",
    currentIndex: 1,
    steps: [
      { id: "placed", label: "Placed", done: true },
      { id: "paid", label: "Paid", done: false, detail: "312 EUR open" },
    ],
  };

  test("progress chains render one step bar each with heading, done steps and the current step up next", async () => {
    renderDetail({ ...FULL, progress: [CHAIN, { ...CHAIN, title: "Fulfilment" }] });
    await waitFor(() => screen.getByTestId("record-progress-0"));
    screen.getByTestId("record-progress-1");
    expect(screen.getByTestId("record-progress-0").textContent).toContain("Order to cash");
    const bar = screen.getByTestId("record-progress-0-bar");
    expect(bar.textContent).toContain("DonePlaced");
    expect(bar.querySelector("[aria-current='step']")?.textContent).toContain("Paid");
    const upNext = screen.getByTestId("record-progress-0-up-next");
    expect(upNext.textContent).toContain("Up next");
    expect(upNext.textContent).toContain("Paid");
    expect(upNext.textContent).toContain("312 EUR open");
    screen.getByText("Fulfilment");
  });

  test("an empty progress array drops the block", async () => {
    renderDetail({ ...FULL, progress: [] });
    await waitFor(() => screen.getByText("Waiting for payment"));
    expect(screen.queryByTestId("record-progress-0")).toBeNull();
  });

  test("a progress value that is not a chain list drops the block", async () => {
    renderDetail({ ...FULL, progress: "not a list" });
    await waitFor(() => screen.getByText("Waiting for payment"));
    expect(screen.queryByTestId("record-progress-0")).toBeNull();
  });
});
