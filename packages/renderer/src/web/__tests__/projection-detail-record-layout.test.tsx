// projectionDetail record header + metrics band + tabs (fw record-screen-type).

import { describe, expect, test } from "bun:test";
import type {
  MetricNavigate,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  KumikoScreen,
  LocaleProvider,
  NavProvider,
  PrimitivesProvider,
  UserRolesProvider,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import {
  createMockDispatcher,
  type MockQueryHandler,
  render,
  renderWithSidebar,
  screen,
  waitFor,
} from "./test-utils.tsx";

type Definition = ProjectionDetailScreenDefinition;
type Overrides = Partial<Definition>;
type Data = Readonly<Record<string, unknown>>;
type SearchUpdates = Readonly<Record<string, string | null>>;
type MountOptions = {
  data?: Data;
  // Providers around the screen, inside the DispatcherProvider.
  frame?: (view: ReactNode) => ReactNode;
  into?: typeof render;
};

const baseScreen: Definition = {
  id: "rent-detail",
  type: "projectionDetail",
  query: "rentals:query:rent:detail",
  idParam: "id",
  layout: {
    sections: [{ title: "Rent", fields: ["description"] }],
  },
};

const rowData = {
  description: "Loft 4B",
  tenantName: "Jamie Rivera",
  address: "12 Canal St",
  state: "active",
  balance: "120",
  overdueDays: "3",
};
const withTenant = { ...rowData, tenantId: "tenant-9" };
const balanceMetric = { field: "balance", label: "rentals.detail.metric.balance" };
const overdueMetric = { field: "overdueDays", label: "rentals.detail.metric.overdueDays" };

function schemaFor(screen: Definition): FeatureSchema {
  return { featureName: "rentals", entities: {}, screens: [screen] };
}

function dispatcherReturning(
  data: Data,
): Dispatcher & { readonly calls: { readonly type: string; readonly payload: unknown }[] } {
  const calls: { type: string; payload: unknown }[] = [];
  const query: MockQueryHandler = async (type: string, payload: unknown) => {
    calls.push({ type, payload });
    if (type === "rentals:query:rent:detail") return { isSuccess: true, data };
    return { isSuccess: true, data: { rows: [], nextCursor: null } };
  };
  const dispatcher = createMockDispatcher({ query });
  return Object.assign(dispatcher, { calls });
}

function detailView(definition: Definition, dispatcher: Dispatcher, options: MountOptions = {}) {
  const { frame = (view: ReactNode) => view } = options;
  return (
    <DispatcherProvider dispatcher={dispatcher}>
      {frame(
        <KumikoScreen
          schema={schemaFor(definition)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />,
      )}
    </DispatcherProvider>
  );
}

function show(overrides: Overrides = {}, options: MountOptions = {}) {
  const { data = rowData, into = render } = options;
  const dispatcher = dispatcherReturning(data);
  into(detailView({ ...baseScreen, ...overrides }, dispatcher, options));
  return dispatcher;
}

async function mount(overrides: Overrides = {}, options: MountOptions = {}) {
  const dispatcher = show(overrides, options);
  await waitFor(() => screen.getByTestId("render-edit-form"));
  return dispatcher;
}

// Sidebar plus shell header, the frame in which the screen-form column and PageHeader live.
function mountInShell(overrides: Overrides = {}, data: Data = rowData) {
  const features = [schemaFor({ ...baseScreen, ...overrides })];
  return mount(overrides, {
    data,
    into: renderWithSidebar,
    frame: (view) => (
      <PrimitivesProvider value={defaultPrimitives}>
        <PageHeaderSlotProvider>
          <ShellHeader schema={{ features }} />
          {view}
        </PageHeaderSlotProvider>
      </PrimitivesProvider>
    ),
  });
}

function recordingNav(options: Parameters<typeof createStubNav>[0] = {}) {
  const navigated: unknown[] = [];
  const searched: SearchUpdates[] = [];
  const navApi = createStubNav({
    navigate: (target) => navigated.push(target),
    setSearchParams: (updates) => searched.push(updates),
    ...options,
  });
  const frame = (view: ReactNode) => <NavProvider value={navApi}>{view}</NavProvider>;
  return { navigated, searched, frame };
}

const testId = (name: string) => `kumiko-screen-projection-detail-${name}`;
const part = (name: string) => screen.getByTestId(testId(name));
const queryPart = (name: string) => screen.queryByTestId(testId(name));
const clickBalance = () => userEvent.setup().click(part("metric-balance"));

describe("KumikoScreen / projectionDetail — record header + metrics band", () => {
  const fullHeader = { title: "tenantName", subtitle: "address", status: "state" };

  test("renders header title/subtitle/status from the query row's named columns", async () => {
    await mount({ header: fullHeader });

    expect(part("title").textContent).toBe("Jamie Rivera");
    expect(part("subtitle").textContent).toBe("12 Canal St");
    expect(part("status").textContent).toBe("active");
  });

  test("status sits in the title row; the subtitle sits in its own row below", async () => {
    await mount({ header: fullHeader });

    expect(part("status").parentElement).toBe(part("title").parentElement);
    expect(part("subtitle").parentElement).not.toBe(part("title").parentElement);
  });

  test("renders the metrics band with fieldLabels-translated labels and query-row values", async () => {
    await mount({
      metrics: [balanceMetric, overdueMetric],
      fieldLabels: { balance: balanceMetric.label, overdueDays: overdueMetric.label },
    });

    const label = part("metric-balance-label");
    const value = part("metric-balance-value");
    expect(label.textContent).toBe("rentals.detail.metric.balance");
    expect(value.textContent).toBe("120");
    expect(part("metric-overdueDays-value").textContent).toBe("3");
    expect(label.tagName).toBe("DT");
    expect(value.tagName).toBe("DD");
    expect(label.closest("dl")).not.toBeNull();
  });

  test.each<[string, string, MetricNavigate, Data, unknown[], SearchUpdates[]]>([
    [
      "metric.navigate — clicking the value navigates to the resolved id and applies params",
      "rentals.detail.metric.tenant",
      { entity: "tenant", entityId: "tenantId", params: { pick: ["overdueDays"] } },
      withTenant,
      [{ entity: "tenant", id: "tenant-9" }],
      [{ overdueDays: "3" }],
    ],
    [
      "metric.navigate with only tab — clicking stays on the record and just activates the tab",
      "rentals.detail.metric.balance",
      { tab: "history" },
      rowData,
      [],
      [{ tab: "history" }],
    ],
    [
      "metric.navigate with screen + tab — navigates to the screen and sets the tab search param",
      "rentals.detail.metric.balance",
      { screen: "tenant-detail", tab: "history" },
      rowData,
      [{ screenId: "tenant-detail" }],
      [{ tab: "history", returnTo: "rent-detail/rent-1" }],
    ],
  ])("%s", async (_name, label, navigate, data, navigated, searched) => {
    const nav = recordingNav();
    await mount({ metrics: [{ field: "balance", label, navigate }] }, { data, frame: nav.frame });

    expect(part("metric-balance-label").textContent).toBe(label);
    await clickBalance();

    expect(nav.navigated).toEqual(navigated);
    expect(nav.searched).toEqual(searched);
  });

  // The metric has no access rule of its own: the jump is offered exactly when the target
  // screen's `access` lets the user open it (UX half; the server still rejects the query).
  describe("metric.navigate access gate", () => {
    const gatedTarget: Definition & {
      readonly detailFor: string;
      readonly access: { readonly roles: readonly string[] };
    } = {
      id: "tenant-detail",
      type: "projectionDetail",
      query: "rentals:query:tenant:detail",
      detailFor: "tenant",
      access: { roles: ["ledger"] },
      layout: { sections: [{ title: "Tenant", fields: ["description"] }] },
    };
    const appFeatures: readonly FeatureSchema[] = [
      { featureName: "tenants", entities: {}, screens: [gatedTarget] },
    ];

    async function clickMetric(
      navigate: MetricNavigate,
      userRoles: readonly string[],
      features: readonly FeatureSchema[],
    ) {
      const nav = recordingNav();
      await mount(
        { metrics: [{ ...balanceMetric, navigate }] },
        {
          data: withTenant,
          frame: (view) => (
            <AppFeaturesProvider features={features}>
              <UserRolesProvider roles={userRoles}>{nav.frame(view)}</UserRolesProvider>
            </AppFeaturesProvider>
          ),
        },
      );
      await clickBalance();
      return nav;
    }

    const toScreen: MetricNavigate = { screen: "tenant-detail" };
    const toEntity: MetricNavigate = { entity: "tenant", entityId: "tenantId" };
    const screenJump = [{ screenId: "tenant-detail" }];
    const entityJump = [{ entity: "tenant", id: "tenant-9" }];

    test.each<[string, MetricNavigate, string, readonly FeatureSchema[], unknown[]]>([
      [
        "a role the target screen allows keeps the jump",
        toScreen,
        "ledger",
        appFeatures,
        screenJump,
      ],
      [
        "a role the target screen denies makes the metric non-clickable",
        toScreen,
        "property",
        appFeatures,
        [],
      ],
      [
        "an entity target resolves through detailFor and keeps the jump for an allowed role",
        toEntity,
        "ledger",
        appFeatures,
        entityJump,
      ],
      [
        "an entity target is denied for a role the detailFor screen excludes",
        toEntity,
        "property",
        appFeatures,
        [],
      ],
      [
        "a target that resolves to no screen at all is not clickable",
        { screen: "no-such-screen" },
        "ledger",
        appFeatures,
        [],
      ],
      [
        "without any app features (no screen registry) every metric stays clickable",
        toScreen,
        "property",
        [],
        screenJump,
      ],
    ])("%s", async (_name, navigate, role, features, expected) => {
      expect((await clickMetric(navigate, [role], features)).navigated).toEqual(expected);
    });

    test("a tab-only navigate stays on the record and is never role-gated", async () => {
      const nav = await clickMetric({ tab: "history" }, ["property"], appFeatures);
      expect(nav.navigated).toEqual([]);
      expect(nav.searched).toContainEqual({ tab: "history" });
    });
  });

  describe("header.subtitle with several parts", () => {
    const detailScreen = (
      id: string,
      detailFor: string,
    ): Definition & { readonly detailFor: string } => ({
      id,
      type: "projectionDetail",
      query: `rentals:query:${detailFor}:detail`,
      detailFor,
      layout: { sections: [{ title: id, fields: ["description"] }] },
    });
    const linkTargets: readonly FeatureSchema[] = [
      {
        featureName: "rentals",
        entities: {},
        screens: [detailScreen("unit-detail", "unit"), detailScreen("property-detail", "property")],
      },
    ];
    const subtitleParts: Definition["header"] = {
      title: "tenantName",
      subtitle: [
        { field: "unitName", navigate: { entity: "unit", entityId: "unitId" } },
        { field: "propertyName", navigate: { entity: "property", entityId: "propertyId" } },
      ],
    };

    async function renderSubtitle(
      data: Data,
      features: readonly FeatureSchema[],
      header: Definition["header"] = subtitleParts,
    ) {
      const knownEntities = ["unit", "property"];
      const nav = recordingNav({
        hrefFor: (target) => {
          if ("screenId" in target) return `/${target.screenId}`;
          if (!knownEntities.includes(target.entity)) throw new Error("no detail screen");
          return `/${target.entity}/${target.id}`;
        },
      });
      await mount(
        { header },
        {
          data: { ...rowData, ...data },
          frame: (view) => (
            <AppFeaturesProvider features={features}>{nav.frame(view)}</AppFeaturesProvider>
          ),
        },
      );
      return nav.navigated;
    }

    const fullData = {
      unitName: "WE-12",
      unitId: "unit-1",
      propertyName: "Haus Ahornweg",
      propertyId: "prop-1",
    };

    test("two parts link to their records with one separator between; a click navigates in-app", async () => {
      const navigated = await renderSubtitle(fullData, linkTargets);
      const unit = part("subtitle-unitName");
      expect(unit.tagName).toBe("A");
      expect(unit.getAttribute("href")).toBe("/unit/unit-1");
      expect(part("subtitle-propertyName").getAttribute("href")).toBe("/property/prop-1");
      expect(part("subtitle").textContent).toBe("WE-12 · Haus Ahornweg");
      expect(part("subtitle").querySelectorAll("[aria-hidden]")).toHaveLength(1);

      await userEvent.setup().click(unit);
      expect(navigated).toEqual([{ entity: "unit", id: "unit-1" }]);
    });

    test("a part with an empty value drops out together with its separator", async () => {
      await renderSubtitle({ ...fullData, unitName: "" }, linkTargets);
      expect(part("subtitle").textContent).toBe("Haus Ahornweg");
      expect(part("subtitle").querySelector("[aria-hidden]")).toBeNull();
    });

    test("an empty entityId value renders the part as text", async () => {
      await renderSubtitle({ ...fullData, unitId: "" }, linkTargets);
      expect(part("subtitle-unitName").tagName).not.toBe("A");
      expect(part("subtitle-unitName").textContent).toBe("WE-12");
      expect(part("subtitle-propertyName").tagName).toBe("A");
    });

    test("an unresolvable target renders text instead of crashing", async () => {
      await renderSubtitle(fullData, [], {
        title: "tenantName",
        subtitle: [{ field: "unitName", navigate: { entity: "garage", entityId: "unitId" } }],
      });
      expect(part("subtitle-unitName").tagName).not.toBe("A");
      expect(part("subtitle-unitName").textContent).toBe("WE-12");
    });
  });

  const linkedHeader = { title: "tenantName", subtitle: "address", subtitleHref: "addressUrl" };

  test("header.subtitleHref — an absolute http(s) URL renders the subtitle as an external link", async () => {
    const addressUrl = "https://maps.example.com/12-canal-st";
    await mount({ header: linkedHeader }, { data: { ...rowData, addressUrl } });

    expect(part("subtitle").tagName).toBe("A");
    expect(part("subtitle").getAttribute("href")).toBe("https://maps.example.com/12-canal-st");
    expect(part("subtitle").getAttribute("target")).toBe("_blank");
  });

  test("header.subtitleHref with a non-absolute value keeps the subtitle as plain text", async () => {
    await mount({ header: linkedHeader }, { data: { ...rowData, addressUrl: "/relative/path" } });

    expect(part("subtitle").tagName).not.toBe("A");
    expect(part("subtitle").textContent).toBe("12 Canal St");
  });

  test("without header/metrics, neither renders — regression protection for existing screens", async () => {
    await mount();
    expect(queryPart("title")).toBeNull();
    expect(queryPart("metrics")).toBeNull();
  });

  test.each([
    [
      "colors the status badge via the StatusTone heuristic for a recognized value",
      "overdue",
      "text-status-bad",
    ],
    ["an unmapped status value falls back to the muted tone", "archived", "text-status-neutral"],
  ])("%s", async (_name, state, toneClass) => {
    await mount(
      { header: { title: "tenantName", status: "state" } },
      { data: { ...rowData, state } },
    );
    expect(part("status").className).toContain(toneClass);
  });

  test("statusToneField picks the tone from another field than the badge text", async () => {
    await mount(
      {
        header: {
          title: "tenantName",
          status: "stateLabel",
          statusToneField: "state",
          statusTones: { custom: "bad" },
        },
      },
      { data: { ...rowData, state: "custom", stateLabel: "Ended on 31.03.2027" } },
    );
    expect(part("status").textContent).toBe("Ended on 31.03.2027");
    expect(part("status").className).toContain("text-status-bad");
  });

  const twoBadges = { title: "tenantName", status: "state", secondaryStatus: "stage" };

  test("secondaryStatus with a null value renders no empty badge", async () => {
    await mount({ header: twoBadges }, { data: { ...rowData, state: "overdue", stage: null } });

    part("status");
    expect(queryPart("secondary-status")).toBeNull();
  });

  test("secondaryStatus renders a second badge, tone resolved from the shared statusTones", async () => {
    await mount(
      { header: twoBadges },
      { data: { ...rowData, state: "overdue", stage: "overdue" } },
    );

    expect(part("secondary-status").textContent).toBe("overdue");
    expect(part("secondary-status").className).toContain("text-status-bad");
    part("status");
  });

  test("secondaryStatusFormat translates the second badge without a hidden field", async () => {
    const secondaryStatusFormat = { format: "enumOption" as const, keyPrefix: "stage." };
    await mount(
      { header: { ...twoBadges, secondaryStatusFormat } },
      {
        data: { ...rowData, state: "overdue", stage: "first" },
        frame: (view) => (
          <LocaleProvider
            resolver={createStaticLocaleResolver({ locale: "en" })}
            fallbackBundles={[{ en: { "stage.first": "First reminder" } }]}
          >
            {view}
          </LocaleProvider>
        ),
      },
    );
    expect(part("secondary-status").textContent).toBe("First reminder");
  });

  test("read-only detail screens render no footer action bar", async () => {
    await mount();
    expect(screen.queryByTestId("render-edit-form-actions")).toBeNull();
  });

  test("a detail with a header card renders as a screen form, not a card form, and shows no dirty status", async () => {
    await mount({ header: { title: "tenantName" } });

    screen.getByTestId("render-edit-form-scroll");
    // The head card (headerRegion) stays; only the form-level card is gone.
    expect(screen.getByTestId("render-edit-form").closest("[data-slot=card]")).toBeNull();
    expect(screen.queryByText(/unsaved/i)).toBeNull();
  });
});

describe("KumikoScreen / projectionDetail — screen-form column with a header card", () => {
  const headerCard: Overrides = {
    header: { title: "tenantName" },
    metrics: [balanceMetric, overdueMetric],
  };

  test("the metric band takes the column's inset instead of adding its own padding", async () => {
    await mountInShell(headerCard);

    const band = part("metrics");
    expect(band.className).not.toContain("px-6");
    expect(band.className).not.toContain("pt-3.5");
    expect(band.closest("[data-slot=card]")).toBeNull();
  });

  test("a band inside the head card keeps its own padding", async () => {
    await mount(headerCard);

    expect(part("metrics").closest("[data-slot=card]")).not.toBeNull();
    expect(part("metrics").className).toContain("px-6");
  });

  test.each<[string, Overrides, string, string]>([
    ["a header card widens the column to 4xl, left-aligned", headerCard, "max-w-4xl", "mx-auto"],
    [
      "a record title without a header card keeps the 640px column",
      { recordTitleField: "tenantName" },
      "max-w-[640px]",
      "max-w-4xl",
    ],
    [
      "an explicit layout.width wins over the header-card default and stays left-aligned",
      { ...headerCard, layout: { ...baseScreen.layout, width: "3xl" } },
      "max-w-3xl",
      "mx-auto",
    ],
  ])("%s", async (_name, overrides, expected, excluded) => {
    await mountInShell(overrides);

    const column = screen
      .getByTestId("render-edit-form-scroll")
      .querySelector<HTMLElement>(".max-w-4xl, .max-w-3xl, .max-w-full, .max-w-\\[640px\\]");
    expect(column?.className).toContain(expected);
    expect(column?.className).not.toContain(excluded);
  });
});

describe("KumikoScreen / projectionDetail — header actions sit in the title row", () => {
  const openTenant = {
    kind: "navigate" as const,
    id: "open-tenant",
    label: "actions.openTenant",
    entity: "tenant",
    entityId: "tenantId",
  };
  const mountWithAction = () =>
    mount(
      {
        header: { title: "tenantName", subtitle: "address", status: "state" },
        metrics: [balanceMetric],
        actions: [openTenant],
      },
      { data: withTenant },
    );

  // The smallest element that holds both the title and the action button.
  function headerContainer(): Element {
    const action = screen.getByTestId("render-edit-action-open-tenant");
    let element: Element | null = part("title");
    while (element !== null && !element.contains(action)) element = element.parentElement;
    if (element === null) throw new Error("title and action share no common ancestor");
    return element;
  }
  const precedes = (earlier: Node, later: Node) =>
    (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  test("title and action buttons share a header container that excludes the metrics band", async () => {
    await mountWithAction();
    expect(headerContainer().contains(part("metrics"))).toBe(false);
  });

  test("the metrics band follows the subtitle and the header row in DOM order", async () => {
    await mountWithAction();
    expect(precedes(part("subtitle"), part("metrics"))).toBe(true);
    expect(precedes(headerContainer(), part("metrics"))).toBe(true);
  });

  test("the title + status-badge container is vertically centered", async () => {
    await mountWithAction();
    expect(part("title").parentElement?.className).toContain("items-center");
  });
});

describe("KumikoScreen / projectionDetail — metric tiles render through the Metric primitive", () => {
  test("goes through the Metric primitive, not naked Text, when one is registered", async () => {
    await mount({ metrics: [balanceMetric] });

    // Only the Metric primitive puts a testid on the tile itself; a naked-Text rendering
    // labels just the -label/-value nodes.
    part("metric-balance");
    expect(part("metric-balance-value").textContent).toBe("120");
  });
});

function StatefulTabNav({ children }: { readonly children: ReactNode }): ReactNode {
  const [tab, setTab] = useState<string | undefined>(undefined);
  const navApi = createStubNav({
    searchParams: tab !== undefined ? { tab } : {},
    setSearchParams: (updates) => {
      const next = updates["tab"];
      setTab(next === null || next === undefined ? undefined : next);
    },
  });
  return <NavProvider value={navApi}>{children}</NavProvider>;
}

const relatedList = (title: string, query: string) => ({
  kind: "relatedList" as const,
  title,
  query,
  columns: [{ field: "amount", label: "Amount" }],
});
const paymentsList = relatedList("Payments", "rentals:query:rent:payments");
const invoicesList = relatedList("Invoices", "rentals:query:rent:invoices");

const fired = (dispatcher: ReturnType<typeof dispatcherReturning>, name: string) =>
  dispatcher.calls.some((call) => call.type === `rentals:query:rent:${name}`);

describe("KumikoScreen / projectionDetail — layout.mode: 'tabs'", () => {
  const tabs: Overrides = {
    layout: {
      mode: "tabs",
      sections: [
        { id: "overview", title: "Overview", fields: ["description"] },
        { id: "payments", ...paymentsList },
        { id: "invoices", ...invoicesList },
      ],
    },
  };
  const statefulNav = { frame: (view: ReactNode) => <StatefulTabNav>{view}</StatefulTabNav> };
  const atTab = (tab?: string) => ({
    frame: recordingNav({ searchParams: tab !== undefined ? { tab } : {} }).frame,
  });
  const detailCalls = (dispatcher: ReturnType<typeof dispatcherReturning>) =>
    dispatcher.calls.filter((call) => call.type === "rentals:query:rent:detail").length;

  test("switching tabs does not remount the body or refire the detail query", async () => {
    const dispatcher = await mount(tabs, statefulNav);
    expect(detailCalls(dispatcher)).toBe(1);

    await userEvent.setup().click(await screen.findByTestId(testId("tabs-payments")));
    await waitFor(() => expect(fired(dispatcher, "payments")).toBe(true));

    // A body `key` that also depends on the active tab would remount on every click and
    // refire this query; the first-render test below would not catch that.
    expect(detailCalls(dispatcher)).toBe(1);
  });

  // RenderEdit's own form title (screen id/i18n fallback) would repeat the active tab's label.
  test("tabs mode suppresses the form's own redundant title, not just section titles", async () => {
    await mount(tabs, atTab());
    expect(screen.queryByTestId("render-edit-form-title")).toBeNull();
  });

  test("fires exactly one query on first render — the inactive tabs' relatedList queries never fire", async () => {
    const dispatcher = await mount(tabs, atTab());
    expect(dispatcher.calls).toHaveLength(1);
    expect(dispatcher.calls[0]?.type).toBe("rentals:query:rent:detail");
  });

  test("?tab= selects the matching section — its content renders, the others don't", async () => {
    const dispatcher = show(tabs, atTab("payments"));

    await waitFor(() => expect(fired(dispatcher, "payments")).toBe(true));
    expect(fired(dispatcher, "invoices")).toBe(false);
    expect(screen.queryByTestId("field-description")).toBeNull();
  });

  test("an unknown ?tab= value falls back to the first section", async () => {
    const dispatcher = show(tabs, atTab("does-not-exist"));

    await screen.findByTestId("field-description");
    expect(dispatcher.calls).toHaveLength(1);
  });

  test("clicking a tab switches the rendered section", async () => {
    const dispatcher = show(tabs, statefulNav);

    await screen.findByTestId("field-description");
    expect(fired(dispatcher, "payments")).toBe(false);
    await userEvent.setup().click(part("tabs-payments"));

    await waitFor(() => expect(fired(dispatcher, "payments")).toBe(true));
    expect(screen.queryByTestId("field-description")).toBeNull();
  });

  test("relatedList tab content renders without its own Section card wrapper", async () => {
    const dispatcher = show(tabs, atTab("payments"));

    await waitFor(() => expect(fired(dispatcher, "payments")).toBe(true));
    // The DataTable already draws its own card frame; a Section card would double it up.
    expect(screen.queryByTestId("related-list-Payments")).toBeNull();
  });
});

// Only guard against a solon-shaped screen (relatedList-heavy) silently regressing.
describe("KumikoScreen / projectionDetail — unchanged for a solon-shaped screen", () => {
  test("all sections render stacked, no tabs, all relatedList queries fire", async () => {
    const dispatcher = show({
      layout: {
        sections: [{ title: "Rent", fields: ["description"] }, paymentsList, invoicesList],
      },
    });

    await screen.findByTestId("field-description");
    await waitFor(() => expect(fired(dispatcher, "payments")).toBe(true));
    await waitFor(() => expect(fired(dispatcher, "invoices")).toBe(true));
    expect(queryPart("tabs")).toBeNull();
    // Contrast to the tabs-mode tests above: stacked, the form keeps its own title and a
    // relatedList keeps its Section card.
    screen.getByTestId("render-edit-form-title");
    screen.getByTestId("related-list-Payments");
  });
});

describe("KumikoScreen / projectionDetail — switching records remounts the body", () => {
  test("record A's fields are gone from the DOM after switching to record B", async () => {
    const dataById: Record<string, Data> = {
      "rent-1": { description: "Loft 4B" },
      "rent-2": { description: "Warehouse 9" },
    };
    const query: MockQueryHandler = async (type: string, payload: unknown) => {
      if (type === "rentals:query:rent:detail") {
        const id = (payload as { id?: string }).id ?? "";
        return { isSuccess: true, data: dataById[id] ?? {} };
      }
      return { isSuccess: true, data: { rows: [], nextCursor: null } };
    };
    const dispatcher = createMockDispatcher({ query });
    const view = (entityId: string) => (
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(baseScreen)}
          qn="rentals:screen:rent-detail"
          entityId={entityId}
        />
      </DispatcherProvider>
    );

    const { rerender } = render(view("rent-1"));
    await screen.findByText("Loft 4B");
    rerender(view("rent-2"));

    // Waiting for record B proves the remount completed; the absence of record A alone
    // would pass on timing even without the key.
    await screen.findByText("Warehouse 9");
    expect(screen.queryByText("Loft 4B")).toBeNull();
  });
});

describe("KumikoScreen / projectionDetail — PageHeader subtitle", () => {
  test.each([
    ["without metrics", undefined],
    ["with metrics", [balanceMetric]],
  ])("the header subtitle stays visible %s", async (_label, metrics) => {
    await mountInShell({
      header: { title: "tenantName", subtitle: "address" },
      ...(metrics !== undefined && { metrics }),
    });
    expect(part("subtitle").textContent).toBe("12 Canal St");
  });
});

describe("KumikoScreen / projectionDetail - empty header band", () => {
  test("an empty subtitle without metrics renders no subtitle row and no band", async () => {
    await mountInShell(
      { header: { title: "tenantName", subtitle: "address" } },
      { ...rowData, address: "" },
    );
    expect(queryPart("subtitle")).toBeNull();
    expect(queryPart("metrics")).toBeNull();
  });
});
