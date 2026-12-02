// summary.placement "after-metrics", the banner icon per tone, disabled step action reason, stepList subtitle and tabBadge.
import { describe, expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { PageHeaderSlotAvailableProvider } from "../../page-header-slot.ts";
import { createMockDispatcher, type MockQueryHandler, render, screen } from "./test-utils.tsx";

const baseScreen: ProjectionDetailScreenDefinition = {
  id: "order-detail",
  type: "projectionDetail",
  query: "orders:query:order:detail",
  idParam: "id",
  header: { title: "name" },
  summary: { field: "line" },
  banner: { field: "notice" },
  metrics: [{ field: "total", label: "Total" }],
  layout: { sections: [{ title: "Order", fields: ["total"] }] },
};

const record = {
  name: "Order 1",
  total: 120,
  line: "Waiting for payment",
  notice: { title: "Heads up", tone: "warn" },
  locked: true,
  todo: [{ id: "s1", title: "Send reminder", locked: true }],
  flow: [{ title: "Add records" }],
  flowLine: "Updated today",
};

function renderDetail(detail: ProjectionDetailScreenDefinition, pageHeader = true): void {
  const query: MockQueryHandler = async () => ({ isSuccess: true, data: record });
  const body = (
    <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
      <KumikoScreen
        schema={{ featureName: "orders", entities: {}, screens: [detail] }}
        qn="orders:screen:order-detail"
        entityId="o-1"
      />
    </DispatcherProvider>
  );
  render(
    pageHeader ? (
      <PageHeaderSlotAvailableProvider value={true}>{body}</PageHeaderSlotAvailableProvider>
    ) : (
      body
    ),
  );
}

function precedes(first: HTMLElement, second: HTMLElement): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe("summary.placement", () => {
  test("with a page header the summary stands above the metric band by default", async () => {
    renderDetail(baseScreen);
    const summary = await screen.findByTestId("kumiko-screen-projection-detail-summary");
    const metrics = screen.getByTestId("kumiko-screen-projection-detail-metrics");
    expect(precedes(summary, metrics)).toBe(true);
  });

  test('"after-metrics" moves it below the metric band', async () => {
    renderDetail({ ...baseScreen, summary: { field: "line", placement: "after-metrics" } });
    const summary = await screen.findByTestId("kumiko-screen-projection-detail-summary");
    const metrics = screen.getByTestId("kumiko-screen-projection-detail-metrics");
    expect(precedes(metrics, summary)).toBe(true);
  });
});

describe("banner icon per tone", () => {
  async function iconClassOf(tone: string): Promise<string> {
    const query: MockQueryHandler = async () => ({
      isSuccess: true,
      data: { ...record, notice: { title: "Heads up", tone } },
    });
    render(
      <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
        <KumikoScreen
          schema={{ featureName: "orders", entities: {}, screens: [baseScreen] }}
          qn="orders:screen:order-detail"
          entityId="o-1"
        />
      </DispatcherProvider>,
    );
    const banner = await screen.findByTestId("kumiko-screen-projection-detail-banner");
    return banner.querySelector("svg")?.getAttribute("class") ?? "";
  }

  test("warn draws the warning triangle", async () => {
    expect(await iconClassOf("warn")).toMatch(/lucide-(triangle-alert|alert-triangle)/);
  });

  test("neutral keeps the info icon", async () => {
    expect(await iconClassOf("neutral")).toMatch(/lucide-info/);
  });

  test("ok draws the check circle", async () => {
    expect(await iconClassOf("ok")).toMatch(/lucide-(circle-check|check-circle)/);
  });
});

describe("disabled step action reason", () => {
  const lockedAction = {
    kind: "writeHandler",
    id: "pay",
    label: "Pay now",
    icon: "archive",
    handler: "orders:write:order:pay",
    disabled: { field: "locked", eq: true },
    disabledReason: "Confirm the address first",
  } as const;

  test("the reason of a disabled step action shows as a line under the button", async () => {
    renderDetail({ ...baseScreen, steps: { field: "todo", actions: [lockedAction] } });
    const reason = await screen.findByTestId("render-edit-action-pay-disabled-reason");
    expect(reason.textContent).toBe("Confirm the address first");
  });

  test("the legacy disabledReasonVisible flag changes nothing", async () => {
    renderDetail({
      ...baseScreen,
      steps: { field: "todo", actions: [lockedAction], disabledReasonVisible: true },
    });
    const reasons = await screen.findAllByTestId("render-edit-action-pay-disabled-reason");
    expect(reasons).toHaveLength(1);
  });
});

describe("stepList subtitle", () => {
  const flowScreen = (flow: object): ProjectionDetailScreenDefinition => ({
    ...baseScreen,
    layout: {
      sections: [{ id: "setup", kind: "stepList", title: "Setup", field: "flow", ...flow }],
    },
  });

  test("a literal subtitle stands under the section title", async () => {
    renderDetail(flowScreen({ subtitle: "Three steps to go" }), false);
    const section = await screen.findByTestId("step-list-section");
    expect(section.textContent).toContain("Three steps to go");
  });

  test("subtitleField takes the record's value over the literal subtitle", async () => {
    renderDetail(flowScreen({ subtitle: "Three steps to go", subtitleField: "flowLine" }), false);
    const section = await screen.findByTestId("step-list-section");
    expect(section.textContent).toContain("Updated today");
    expect(section.textContent).not.toContain("Three steps to go");
  });
});

describe("stepList placement above-tabs", () => {
  const tabbed: ProjectionDetailScreenDefinition = {
    ...baseScreen,
    layout: {
      mode: "tabs",
      sections: [
        { id: "setup", kind: "stepList", title: "Setup", field: "flow", placement: "above-tabs" },
        { id: "one", title: "One", fields: ["total"] },
        { id: "two", title: "Two", fields: ["total"] },
      ],
    },
  };

  test("the list stands above the tab strip and is no tab of its own", async () => {
    renderDetail(tabbed, false);
    const list = await screen.findByTestId("step-list-section");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["One", "Two"]);
    expect(precedes(list, tabs[0] as HTMLElement)).toBe(true);
  });

  test("the card header drops the title on phones when asked", async () => {
    renderDetail(
      {
        ...tabbed,
        layout: {
          mode: "tabs",
          sections: [
            {
              id: "setup",
              kind: "stepList",
              title: "Setup",
              field: "flow",
              placement: "above-tabs",
              titleOnNarrow: false,
            },
            ...tabbed.layout.sections.slice(1),
          ],
        },
      },
      false,
    );
    const heading = await screen.findByRole("heading", { name: "Setup" });
    expect(heading.className).toContain("max-sm:hidden");
  });
});

describe("cards with tabs", () => {
  test("the first card does not repeat the tab label as its title", async () => {
    renderDetail(
      {
        ...baseScreen,
        layout: {
          mode: "tabs",
          sectionStyle: "cards",
          sections: [
            { id: "one", title: "Order data", fields: ["total"] },
            { id: "two", title: "Other", fields: ["total"] },
          ],
        },
      },
      false,
    );
    await screen.findAllByRole("tab");
    const tab = screen.getAllByRole("tab")[0] as HTMLElement;
    expect(tab.textContent).toBe("Order data");
    expect(screen.getAllByText("Order data")).toHaveLength(1);
  });
});
