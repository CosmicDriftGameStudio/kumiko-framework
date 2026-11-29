// projectionDetail record header + metrics band + tabs (fw record-screen-type).

import { describe, expect, test } from "bun:test";
import type {
  MetricNavigate,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema, NavApi } from "../../index.ts";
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

const baseScreen: ProjectionDetailScreenDefinition = {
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

function schemaFor(screen: ProjectionDetailScreenDefinition): FeatureSchema {
  return { featureName: "rentals", entities: {}, screens: [screen] };
}

function dispatcherReturning(
  data: Readonly<Record<string, unknown>>,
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

describe("KumikoScreen / projectionDetail — record header + metrics band", () => {
  test("renders header title/subtitle/status from the query row's named columns", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", subtitle: "address", status: "state" },
    };
    const dispatcher = dispatcherReturning(rowData);

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.getByTestId("kumiko-screen-projection-detail-title").textContent).toBe(
      "Jamie Rivera",
    );
    expect(screen.getByTestId("kumiko-screen-projection-detail-subtitle").textContent).toBe(
      "12 Canal St",
    );
    expect(screen.getByTestId("kumiko-screen-projection-detail-status").textContent).toBe("active");
  });

  test("status sits in the title row; the subtitle sits in its own row below", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", subtitle: "address", status: "state" },
    };
    const dispatcher = dispatcherReturning(rowData);

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const title = screen.getByTestId("kumiko-screen-projection-detail-title");
    const status = screen.getByTestId("kumiko-screen-projection-detail-status");
    const subtitle = screen.getByTestId("kumiko-screen-projection-detail-subtitle");
    expect(status.parentElement).toBe(title.parentElement);
    expect(subtitle.parentElement).not.toBe(title.parentElement);
  });

  test("renders the metrics band with fieldLabels-translated labels and query-row values", async () => {
    const metricsScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      metrics: [
        { field: "balance", label: "rentals.detail.metric.balance" },
        { field: "overdueDays", label: "rentals.detail.metric.overdueDays" },
      ],
      fieldLabels: {
        balance: "rentals.detail.metric.balance",
        overdueDays: "rentals.detail.metric.overdueDays",
      },
    };
    const dispatcher = dispatcherReturning(rowData);

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(metricsScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(
      screen.getByTestId("kumiko-screen-projection-detail-metric-balance-label").textContent,
    ).toBe("rentals.detail.metric.balance");
    expect(
      screen.getByTestId("kumiko-screen-projection-detail-metric-balance-value").textContent,
    ).toBe("120");
    expect(
      screen.getByTestId("kumiko-screen-projection-detail-metric-overdueDays-value").textContent,
    ).toBe("3");
    const label = screen.getByTestId("kumiko-screen-projection-detail-metric-balance-label");
    const value = screen.getByTestId("kumiko-screen-projection-detail-metric-balance-value");
    expect(label.tagName).toBe("DT");
    expect(value.tagName).toBe("DD");
    expect(label.closest("dl")).not.toBeNull();
  });

  test("metric.navigate — clicking the value navigates to the resolved id and applies params", async () => {
    const navigateCalls: unknown[] = [];
    const setSearchParamsCalls: Readonly<Record<string, string | null>>[] = [];
    const navApi: NavApi = {
      route: undefined,
      navigate: (target) => navigateCalls.push(target),
      replace: () => {},
      hrefFor: () => "",
      searchParams: {},
      setSearchParams: (updates) => setSearchParamsCalls.push(updates),
    };
    const metricsScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      metrics: [
        {
          field: "balance",
          label: "rentals.detail.metric.tenant",
          navigate: { entity: "tenant", entityId: "tenantId", params: { pick: ["overdueDays"] } },
        },
      ],
    };
    const dispatcher = dispatcherReturning({ ...rowData, tenantId: "tenant-9" });
    const user = userEvent.setup();

    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(metricsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(
      screen.getByTestId("kumiko-screen-projection-detail-metric-balance-label").textContent,
    ).toBe("rentals.detail.metric.tenant");
    await user.click(screen.getByTestId("kumiko-screen-projection-detail-metric-balance"));

    expect(navigateCalls).toEqual([{ entity: "tenant", id: "tenant-9" }]);
    expect(setSearchParamsCalls).toContainEqual({ overdueDays: "3" });
  });

  test("metric.navigate with only tab — clicking stays on the record and just activates the tab", async () => {
    const navigateCalls: unknown[] = [];
    const setSearchParamsCalls: Readonly<Record<string, string | null>>[] = [];
    const navApi: NavApi = {
      route: undefined,
      navigate: (target) => navigateCalls.push(target),
      replace: () => {},
      hrefFor: () => "",
      searchParams: {},
      setSearchParams: (updates) => setSearchParamsCalls.push(updates),
    };
    const metricsScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      metrics: [
        {
          field: "balance",
          label: "rentals.detail.metric.balance",
          navigate: { tab: "history" },
        },
      ],
    };
    const dispatcher = dispatcherReturning(rowData);
    const user = userEvent.setup();

    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(metricsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    await user.click(screen.getByTestId("kumiko-screen-projection-detail-metric-balance"));

    expect(navigateCalls).toEqual([]);
    expect(setSearchParamsCalls).toContainEqual({ tab: "history" });
  });

  test("metric.navigate with screen + tab — navigates to the screen and sets the tab search param", async () => {
    const navigateCalls: unknown[] = [];
    const setSearchParamsCalls: Readonly<Record<string, string | null>>[] = [];
    const navApi: NavApi = {
      route: undefined,
      navigate: (target) => navigateCalls.push(target),
      replace: () => {},
      hrefFor: () => "",
      searchParams: {},
      setSearchParams: (updates) => setSearchParamsCalls.push(updates),
    };
    const metricsScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      metrics: [
        {
          field: "balance",
          label: "rentals.detail.metric.balance",
          navigate: { screen: "tenant-detail", tab: "history" },
        },
      ],
    };
    const dispatcher = dispatcherReturning(rowData);
    const user = userEvent.setup();

    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(metricsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    await user.click(screen.getByTestId("kumiko-screen-projection-detail-metric-balance"));

    expect(navigateCalls).toEqual([{ screenId: "tenant-detail" }]);
    expect(setSearchParamsCalls).toEqual([{ tab: "history", returnTo: "rent-detail/rent-1" }]);
  });

  // The metric declares no access rule of its own, so the jump is
  // offered exactly when the destination screen's own `access` lets the user
  // open it — otherwise the click is a dead end (the query rejects it
  // server-side, which stays the real defense; this is the UX half).
  describe("metric.navigate access gate", () => {
    const gatedTarget: ProjectionDetailScreenDefinition & {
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

    async function clickMetric(
      navigate: MetricNavigate,
      userRoles: readonly string[],
      features: readonly FeatureSchema[],
      searchParamsCalls: Readonly<Record<string, string | null>>[] = [],
    ): Promise<readonly unknown[]> {
      const navigateCalls: unknown[] = [];
      const navApi: NavApi = {
        route: undefined,
        navigate: (target) => navigateCalls.push(target),
        replace: () => {},
        hrefFor: () => "",
        searchParams: {},
        setSearchParams: (updates) => searchParamsCalls.push(updates),
      };
      const metricsScreen: ProjectionDetailScreenDefinition = {
        ...baseScreen,
        metrics: [{ field: "balance", label: "rentals.detail.metric.balance", navigate }],
      };
      const dispatcher = dispatcherReturning({ ...rowData, tenantId: "tenant-9" });
      const user = userEvent.setup();

      render(
        <AppFeaturesProvider features={features}>
          <UserRolesProvider roles={userRoles}>
            <NavProvider value={navApi}>
              <DispatcherProvider dispatcher={dispatcher}>
                <KumikoScreen
                  schema={schemaFor(metricsScreen)}
                  qn="rentals:screen:rent-detail"
                  entityId="rent-1"
                />
              </DispatcherProvider>
            </NavProvider>
          </UserRolesProvider>
        </AppFeaturesProvider>,
      );

      await waitFor(() => screen.getByTestId("render-edit-form"));
      await user.click(screen.getByTestId("kumiko-screen-projection-detail-metric-balance"));
      return navigateCalls;
    }

    const appFeatures: readonly FeatureSchema[] = [
      { featureName: "tenants", entities: {}, screens: [gatedTarget] },
    ];

    test("a role the target screen allows keeps the jump", async () => {
      expect(await clickMetric({ screen: "tenant-detail" }, ["ledger"], appFeatures)).toEqual([
        { screenId: "tenant-detail" },
      ]);
    });

    test("a role the target screen denies makes the metric non-clickable", async () => {
      expect(await clickMetric({ screen: "tenant-detail" }, ["property"], appFeatures)).toEqual([]);
    });

    test("an entity target resolves through detailFor and keeps the jump for an allowed role", async () => {
      expect(
        await clickMetric({ entity: "tenant", entityId: "tenantId" }, ["ledger"], appFeatures),
      ).toEqual([{ entity: "tenant", id: "tenant-9" }]);
    });

    test("an entity target is denied for a role the detailFor screen excludes", async () => {
      expect(
        await clickMetric({ entity: "tenant", entityId: "tenantId" }, ["property"], appFeatures),
      ).toEqual([]);
    });

    test("a target that resolves to no screen at all is not clickable", async () => {
      expect(await clickMetric({ screen: "no-such-screen" }, ["ledger"], appFeatures)).toEqual([]);
    });

    test("without any app features (no screen registry) every metric stays clickable", async () => {
      expect(await clickMetric({ screen: "tenant-detail" }, ["property"], [])).toEqual([
        { screenId: "tenant-detail" },
      ]);
    });

    test("a tab-only navigate stays on the record and is never role-gated", async () => {
      const searchParamsCalls: Readonly<Record<string, string | null>>[] = [];
      const navigateCalls = await clickMetric(
        { tab: "history" },
        ["property"],
        appFeatures,
        searchParamsCalls,
      );
      expect(navigateCalls).toEqual([]);
      expect(searchParamsCalls).toContainEqual({ tab: "history" });
    });
  });

  describe("header.subtitle with several parts", () => {
    const detailScreen = (
      id: string,
      detailFor: string,
    ): ProjectionDetailScreenDefinition & {
      readonly detailFor: string;
    } => ({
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
    const subtitleParts: ProjectionDetailScreenDefinition["header"] = {
      title: "tenantName",
      subtitle: [
        { field: "unitName", navigate: { entity: "unit", entityId: "unitId" } },
        { field: "propertyName", navigate: { entity: "property", entityId: "propertyId" } },
      ],
    };

    async function renderSubtitle(
      data: Readonly<Record<string, unknown>>,
      features: readonly FeatureSchema[],
      header: ProjectionDetailScreenDefinition["header"] = subtitleParts,
    ): Promise<unknown[]> {
      const navigateCalls: unknown[] = [];
      const knownEntities = ["unit", "property"];
      const navApi: NavApi = {
        route: undefined,
        navigate: (target) => navigateCalls.push(target),
        replace: () => {},
        hrefFor: (target) => {
          if ("screenId" in target) return `/${target.screenId}`;
          if (!knownEntities.includes(target.entity)) throw new Error("no detail screen");
          return `/${target.entity}/${target.id}`;
        },
        searchParams: {},
        setSearchParams: () => {},
      };
      const partsScreen: ProjectionDetailScreenDefinition = { ...baseScreen, header };
      render(
        <AppFeaturesProvider features={features}>
          <NavProvider value={navApi}>
            <DispatcherProvider dispatcher={dispatcherReturning({ ...rowData, ...data })}>
              <KumikoScreen
                schema={schemaFor(partsScreen)}
                qn="rentals:screen:rent-detail"
                entityId="rent-1"
              />
            </DispatcherProvider>
          </NavProvider>
        </AppFeaturesProvider>,
      );
      await waitFor(() => screen.getByTestId("render-edit-form"));
      return navigateCalls;
    }

    const fullData = {
      unitName: "WE-12",
      unitId: "unit-1",
      propertyName: "Haus Ahornweg",
      propertyId: "prop-1",
    };

    test("two parts link to their records with one separator between; a click navigates in-app", async () => {
      const navigateCalls = await renderSubtitle(fullData, linkTargets);
      const unit = screen.getByTestId("kumiko-screen-projection-detail-subtitle-unitName");
      const property = screen.getByTestId("kumiko-screen-projection-detail-subtitle-propertyName");
      expect(unit.tagName).toBe("A");
      expect(unit.getAttribute("href")).toBe("/unit/unit-1");
      expect(property.getAttribute("href")).toBe("/property/prop-1");
      const container = screen.getByTestId("kumiko-screen-projection-detail-subtitle");
      expect(container.textContent).toBe("WE-12 · Haus Ahornweg");
      expect(container.querySelectorAll("[aria-hidden]")).toHaveLength(1);

      await userEvent.setup().click(unit);
      expect(navigateCalls).toEqual([{ entity: "unit", id: "unit-1" }]);
    });

    test("a part with an empty value drops out together with its separator", async () => {
      await renderSubtitle({ ...fullData, unitName: "" }, linkTargets);
      const container = screen.getByTestId("kumiko-screen-projection-detail-subtitle");
      expect(container.textContent).toBe("Haus Ahornweg");
      expect(container.querySelector("[aria-hidden]")).toBeNull();
    });

    test("an empty entityId value renders the part as text", async () => {
      await renderSubtitle({ ...fullData, unitId: "" }, linkTargets);
      const unit = screen.getByTestId("kumiko-screen-projection-detail-subtitle-unitName");
      expect(unit.tagName).not.toBe("A");
      expect(unit.textContent).toBe("WE-12");
      expect(
        screen.getByTestId("kumiko-screen-projection-detail-subtitle-propertyName").tagName,
      ).toBe("A");
    });

    test("an unresolvable target renders text instead of crashing", async () => {
      const header: ProjectionDetailScreenDefinition["header"] = {
        title: "tenantName",
        subtitle: [{ field: "unitName", navigate: { entity: "garage", entityId: "unitId" } }],
      };
      await renderSubtitle(fullData, [], header);
      const part = screen.getByTestId("kumiko-screen-projection-detail-subtitle-unitName");
      expect(part.tagName).not.toBe("A");
      expect(part.textContent).toBe("WE-12");
    });
  });

  test("header.subtitleHref — an absolute http(s) URL renders the subtitle as an external link", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", subtitle: "address", subtitleHref: "addressUrl" },
    };
    const dispatcher = dispatcherReturning({
      ...rowData,
      addressUrl: "https://maps.example.com/12-canal-st",
    });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const subtitle = screen.getByTestId("kumiko-screen-projection-detail-subtitle");
    expect(subtitle.tagName).toBe("A");
    expect(subtitle.getAttribute("href")).toBe("https://maps.example.com/12-canal-st");
    expect(subtitle.getAttribute("target")).toBe("_blank");
  });

  test("header.subtitleHref with a non-absolute value keeps the subtitle as plain text", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", subtitle: "address", subtitleHref: "addressUrl" },
    };
    const dispatcher = dispatcherReturning({ ...rowData, addressUrl: "/relative/path" });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const subtitle = screen.getByTestId("kumiko-screen-projection-detail-subtitle");
    expect(subtitle.tagName).not.toBe("A");
    expect(subtitle.textContent).toBe("12 Canal St");
  });

  test("without header/metrics, neither renders — regression protection for existing screens", async () => {
    const dispatcher = dispatcherReturning(rowData);

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(baseScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.queryByTestId("kumiko-screen-projection-detail-title")).toBeNull();
    expect(screen.queryByTestId("kumiko-screen-projection-detail-metrics")).toBeNull();
  });

  test("colors the status badge via the StatusTone heuristic for a recognized value", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", status: "state" },
    };
    const dispatcher = dispatcherReturning({ ...rowData, state: "overdue" });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.getByTestId("kumiko-screen-projection-detail-status").className).toContain(
      "text-status-bad",
    );
  });

  test("statusToneField picks the tone from another field than the badge text", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: {
        title: "tenantName",
        status: "stateLabel",
        statusToneField: "state",
        statusTones: { custom: "bad" },
      },
    };
    const dispatcher = dispatcherReturning({
      ...rowData,
      state: "custom",
      stateLabel: "Ended on 31.03.2027",
    });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const badge = screen.getByTestId("kumiko-screen-projection-detail-status");
    expect(badge.textContent).toBe("Ended on 31.03.2027");
    expect(badge.className).toContain("text-status-bad");
  });

  test("secondaryStatus with a null value renders no empty badge", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", status: "state", secondaryStatus: "stage" },
    };
    const dispatcher = dispatcherReturning({ ...rowData, state: "overdue", stage: null });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    screen.getByTestId("kumiko-screen-projection-detail-status");
    expect(screen.queryByTestId("kumiko-screen-projection-detail-secondary-status")).toBeNull();
  });

  test("secondaryStatus renders a second badge, tone resolved from the shared statusTones", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", status: "state", secondaryStatus: "stage" },
    };
    const dispatcher = dispatcherReturning({ ...rowData, state: "overdue", stage: "overdue" });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const secondary = screen.getByTestId("kumiko-screen-projection-detail-secondary-status");
    expect(secondary.textContent).toBe("overdue");
    expect(secondary.className).toContain("text-status-bad");
    screen.getByTestId("kumiko-screen-projection-detail-status");
  });

  test("secondaryStatusFormat translates the second badge without a hidden field", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: {
        title: "tenantName",
        status: "state",
        secondaryStatus: "stage",
        secondaryStatusFormat: { format: "enumOption", keyPrefix: "stage." },
      },
    };
    const dispatcher = dispatcherReturning({ ...rowData, state: "overdue", stage: "first" });

    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[{ en: { "stage.first": "First reminder" } }]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(headerScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </LocaleProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const secondary = screen.getByTestId("kumiko-screen-projection-detail-secondary-status");
    expect(secondary.textContent).toBe("First reminder");
  });

  test("an unmapped status value falls back to the muted tone", async () => {
    const headerScreen: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", status: "state" },
    };
    const dispatcher = dispatcherReturning({ ...rowData, state: "archived" });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.getByTestId("kumiko-screen-projection-detail-status").className).toContain(
      "text-status-neutral",
    );
  });

  test("read-only detail screens render no footer action bar", async () => {
    const dispatcher = dispatcherReturning(rowData);

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(baseScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.queryByTestId("render-edit-form-actions")).toBeNull();
  });

  test("a detail with a header card renders as a screen form, not a card form, and shows no dirty status", async () => {
    const dispatcher = dispatcherReturning(rowData);

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor({ ...baseScreen, header: { title: "tenantName" } })}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    const form = await waitFor(() => screen.getByTestId("render-edit-form"));
    screen.getByTestId("render-edit-form-scroll");
    // The head card (headerRegion) stays; only the form-level card is gone.
    expect(form.closest("[data-slot=card]")).toBeNull();
    expect(screen.queryByText(/unsaved/i)).toBeNull();
  });
});

describe("KumikoScreen / projectionDetail — screen-form column with a header card", () => {
  const headerCardScreen: ProjectionDetailScreenDefinition = {
    ...baseScreen,
    header: { title: "tenantName" },
    metrics: [
      { field: "balance", label: "rentals.detail.metric.balance" },
      { field: "overdueDays", label: "rentals.detail.metric.overdueDays" },
    ],
  };
  const columnWidthSelector = ".max-w-4xl, .max-w-3xl, .max-w-full, .max-w-\\[640px\\]";

  async function renderDetailInShell(screenDef: ProjectionDetailScreenDefinition): Promise<void> {
    renderWithSidebar(
      <DispatcherProvider dispatcher={dispatcherReturning(rowData)}>
        <PageHeaderSlotProvider>
          <ShellHeader schema={{ features: [schemaFor(screenDef)] }} />
          <KumikoScreen
            schema={schemaFor(screenDef)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </PageHeaderSlotProvider>
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
  }

  test("the metric band takes the column's inset instead of adding its own padding", async () => {
    await renderDetailInShell(headerCardScreen);

    const band = screen.getByTestId("kumiko-screen-projection-detail-metrics");
    expect(band.className).not.toContain("px-6");
    expect(band.className).not.toContain("pt-3.5");
    expect(band.closest("[data-slot=card]")).toBeNull();
  });

  test("a band inside the head card keeps its own padding", async () => {
    render(
      <DispatcherProvider dispatcher={dispatcherReturning(rowData)}>
        <KumikoScreen
          schema={schemaFor(headerCardScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));

    const band = screen.getByTestId("kumiko-screen-projection-detail-metrics");
    expect(band.closest("[data-slot=card]")).not.toBeNull();
    expect(band.className).toContain("px-6");
  });

  test("a header card widens the column to 4xl, left-aligned", async () => {
    await renderDetailInShell(headerCardScreen);

    const column = screen
      .getByTestId("render-edit-form-scroll")
      .querySelector<HTMLElement>(columnWidthSelector);
    expect(column?.className).toContain("max-w-4xl");
    expect(column?.className).not.toContain("mx-auto");
  });

  test("a record title without a header card keeps the 640px column", async () => {
    await renderDetailInShell({ ...baseScreen, recordTitleField: "tenantName" });

    const column = screen
      .getByTestId("render-edit-form-scroll")
      .querySelector<HTMLElement>(columnWidthSelector);
    expect(column?.className).toContain("max-w-[640px]");
  });

  test("an explicit layout.width wins over the header-card default and stays left-aligned", async () => {
    await renderDetailInShell({
      ...headerCardScreen,
      layout: { ...headerCardScreen.layout, width: "3xl" },
    });

    const column = screen
      .getByTestId("render-edit-form-scroll")
      .querySelector<HTMLElement>(columnWidthSelector);
    expect(column?.className).toContain("max-w-3xl");
    expect(column?.className).not.toContain("mx-auto");
  });
});

describe("KumikoScreen / projectionDetail — header actions sit in the title row", () => {
  const headerActionsScreen: ProjectionDetailScreenDefinition = {
    ...baseScreen,
    header: { title: "tenantName", subtitle: "address", status: "state" },
    metrics: [{ field: "balance", label: "rentals.detail.metric.balance" }],
    actions: [
      {
        kind: "navigate",
        id: "open-tenant",
        label: "actions.openTenant",
        entity: "tenant",
        entityId: "tenantId",
      },
    ],
  };

  function nearestCommonAncestor(a: Element, b: Element): Element {
    const ancestorsOfA = new Set<Element>();
    for (let el: Element | null = a; el !== null; el = el.parentElement) ancestorsOfA.add(el);
    for (let el: Element | null = b; el !== null; el = el.parentElement) {
      if (ancestorsOfA.has(el)) return el;
    }
    throw new Error("title and action share no common ancestor");
  }

  test("title and action buttons share a header container that excludes the metrics band", async () => {
    const dispatcher = dispatcherReturning({ ...rowData, tenantId: "tenant-9" });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerActionsScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const title = screen.getByTestId("kumiko-screen-projection-detail-title");
    const actionButton = screen.getByTestId("render-edit-action-open-tenant");
    const metricsBand = screen.getByTestId("kumiko-screen-projection-detail-metrics");

    const headerContainer = nearestCommonAncestor(title, actionButton);
    expect(headerContainer.contains(metricsBand)).toBe(false);
  });

  test("the metrics band follows the subtitle and the header row in DOM order", async () => {
    const dispatcher = dispatcherReturning({ ...rowData, tenantId: "tenant-9" });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerActionsScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const title = screen.getByTestId("kumiko-screen-projection-detail-title");
    const actionButton = screen.getByTestId("render-edit-action-open-tenant");
    const subtitle = screen.getByTestId("kumiko-screen-projection-detail-subtitle");
    const metricsBand = screen.getByTestId("kumiko-screen-projection-detail-metrics");
    const headerContainer = nearestCommonAncestor(title, actionButton);

    expect(
      (subtitle.compareDocumentPosition(metricsBand) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);
    expect(
      (headerContainer.compareDocumentPosition(metricsBand) & Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
    ).toBe(true);
  });

  test("the title + status-badge container is vertically centered", async () => {
    const dispatcher = dispatcherReturning({ ...rowData, tenantId: "tenant-9" });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(headerActionsScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const title = screen.getByTestId("kumiko-screen-projection-detail-title");
    expect(title.parentElement?.className).toContain("items-center");
  });
});

describe("KumikoScreen / projectionDetail — metric tiles render through the Metric primitive", () => {
  const metricsScreen: ProjectionDetailScreenDefinition = {
    ...baseScreen,
    metrics: [{ field: "balance", label: "rentals.detail.metric.balance" }],
  };

  test("goes through the Metric primitive, not naked Text, when one is registered", async () => {
    const dispatcher = dispatcherReturning(rowData);

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(metricsScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    // Only the Metric primitive assigns a testid to the tile itself — the
    // naked-Text fallback below only labels the -label/-value nodes. This
    // is red against the pre-fix code (naked Text, no tile testid).
    screen.getByTestId("kumiko-screen-projection-detail-metric-balance");
    expect(
      screen.getByTestId("kumiko-screen-projection-detail-metric-balance-value").textContent,
    ).toBe("120");
  });
});

function StatefulTabNav({ children }: { readonly children: ReactNode }): ReactNode {
  const [tab, setTab] = useState<string | undefined>(undefined);
  const navApi: NavApi = {
    route: undefined,
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: tab !== undefined ? { tab } : {},
    setSearchParams: (updates) => {
      const next = updates["tab"];
      setTab(next === null || next === undefined ? undefined : next);
    },
  };
  return <NavProvider value={navApi}>{children}</NavProvider>;
}

describe("KumikoScreen / projectionDetail — layout.mode: 'tabs'", () => {
  const tabsScreen: ProjectionDetailScreenDefinition = {
    ...baseScreen,
    layout: {
      mode: "tabs",
      sections: [
        { id: "overview", title: "Overview", fields: ["description"] },
        {
          id: "payments",
          kind: "relatedList",
          title: "Payments",
          query: "rentals:query:rent:payments",
          columns: [{ field: "amount", label: "Amount" }],
        },
        {
          id: "invoices",
          kind: "relatedList",
          title: "Invoices",
          query: "rentals:query:rent:invoices",
          columns: [{ field: "amount", label: "Amount" }],
        },
      ],
    },
  };

  function navWithTab(tab: string | undefined): {
    readonly navApi: NavApi;
    readonly setSearchParamsCalls: Readonly<Record<string, string | null>>[];
  } {
    const setSearchParamsCalls: Readonly<Record<string, string | null>>[] = [];
    return {
      navApi: {
        route: undefined,
        navigate: () => {},
        replace: () => {},
        hrefFor: () => "",
        searchParams: tab !== undefined ? { tab } : {},
        setSearchParams: (updates) => setSearchParamsCalls.push(updates),
      },
      setSearchParamsCalls,
    };
  }

  test("switching tabs does not remount the body or refire the detail query", async () => {
    const dispatcher = dispatcherReturning(rowData);
    const user = userEvent.setup();

    render(
      <StatefulTabNav>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(tabsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </StatefulTabNav>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const detailCallsBefore = dispatcher.calls.filter(
      (c) => c.type === "rentals:query:rent:detail",
    ).length;
    expect(detailCallsBefore).toBe(1);

    const trigger = await waitFor(() =>
      screen.getByTestId("kumiko-screen-projection-detail-tabs-payments"),
    );
    await user.click(trigger);
    await waitFor(() =>
      expect(dispatcher.calls.some((c) => c.type === "rentals:query:rent:payments")).toBe(true),
    );

    // A `key` on the record identifier alone must not also
    // depend on the active tab — folding tab into the key would remount the
    // body on every tab click and refire this query. The pre-fix "fires
    // exactly one query" test above only checks first render and would not
    // have caught that regression.
    const detailCallsAfter = dispatcher.calls.filter(
      (c) => c.type === "rentals:query:rent:detail",
    ).length;
    expect(detailCallsAfter).toBe(detailCallsBefore);
  });

  test("tabs mode suppresses the form's own redundant title, not just section titles", async () => {
    const dispatcher = dispatcherReturning(rowData);
    const { navApi } = navWithTab(undefined);

    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(tabsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    // hideSectionTitles used to only blank out each Section's own title —
    // RenderEdit's own Form-level title (screen id/i18n fallback) rendered
    // unconditionally regardless, duplicating the active tab's label
    // whenever the two happened to read the same ("Mietvertrag" above the
    // table, matching the already-visible tab). This asserts the Form-level
    // title is gone too, not just the section ones.
    expect(screen.queryByTestId("render-edit-form-title")).toBeNull();
  });

  test("fires exactly one query on first render — the inactive tabs' relatedList queries never fire", async () => {
    const dispatcher = dispatcherReturning(rowData);
    const { navApi } = navWithTab(undefined);

    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(tabsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(dispatcher.calls).toHaveLength(1);
    expect(dispatcher.calls[0]?.type).toBe("rentals:query:rent:detail");
  });

  test("?tab= selects the matching section — its content renders, the others don't", async () => {
    const dispatcher = dispatcherReturning(rowData);
    const { navApi } = navWithTab("payments");

    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(tabsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() =>
      expect(dispatcher.calls.some((c) => c.type === "rentals:query:rent:payments")).toBe(true),
    );
    expect(dispatcher.calls.some((c) => c.type === "rentals:query:rent:invoices")).toBe(false);
    expect(screen.queryByTestId("field-description")).toBeNull();
  });

  test("an unknown ?tab= value falls back to the first section", async () => {
    const dispatcher = dispatcherReturning(rowData);
    const { navApi } = navWithTab("does-not-exist");

    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(tabsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() => screen.getByTestId("field-description"));
    expect(dispatcher.calls).toHaveLength(1);
  });

  test("clicking a tab switches the rendered section", async () => {
    const dispatcher = dispatcherReturning(rowData);
    const user = userEvent.setup();

    render(
      <StatefulTabNav>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(tabsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </StatefulTabNav>,
    );

    await waitFor(() => screen.getByTestId("field-description"));
    expect(dispatcher.calls.some((c) => c.type === "rentals:query:rent:payments")).toBe(false);
    await user.click(screen.getByTestId("kumiko-screen-projection-detail-tabs-payments"));

    await waitFor(() =>
      expect(dispatcher.calls.some((c) => c.type === "rentals:query:rent:payments")).toBe(true),
    );
    expect(screen.queryByTestId("field-description")).toBeNull();
  });

  test("relatedList tab content renders without its own Section card wrapper", async () => {
    const dispatcher = dispatcherReturning(rowData);
    const { navApi } = navWithTab("payments");

    render(
      <NavProvider value={navApi}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen
            schema={schemaFor(tabsScreen)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </DispatcherProvider>
      </NavProvider>,
    );

    await waitFor(() =>
      expect(dispatcher.calls.some((c) => c.type === "rentals:query:rent:payments")).toBe(true),
    );
    // hideTitle (tabs mode) drops the Section wrapper — DataTable already
    // draws its own card frame, so a second nested Card would double it up.
    expect(screen.queryByTestId("related-list-Payments")).toBeNull();
  });
});

// Only guard against a solon-shaped screen (relatedList-heavy) silently regressing.
describe("KumikoScreen / projectionDetail — unchanged for a solon-shaped screen", () => {
  const solonShapedScreen: ProjectionDetailScreenDefinition = {
    ...baseScreen,
    layout: {
      sections: [
        { title: "Rent", fields: ["description"] },
        {
          kind: "relatedList",
          title: "Payments",
          query: "rentals:query:rent:payments",
          columns: [{ field: "amount", label: "Amount" }],
        },
        {
          kind: "relatedList",
          title: "Invoices",
          query: "rentals:query:rent:invoices",
          columns: [{ field: "amount", label: "Amount" }],
        },
      ],
    },
  };

  test("all sections render stacked, no tabs, all relatedList queries fire", async () => {
    const dispatcher = dispatcherReturning(rowData);

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(solonShapedScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("field-description"));
    await waitFor(() =>
      expect(dispatcher.calls.some((c) => c.type === "rentals:query:rent:payments")).toBe(true),
    );
    await waitFor(() =>
      expect(dispatcher.calls.some((c) => c.type === "rentals:query:rent:invoices")).toBe(true),
    );
    expect(screen.queryByTestId("kumiko-screen-projection-detail-tabs")).toBeNull();
    // Contrast for the tabs-mode "form title suppressed" test above — outside
    // tabs mode (hideSectionTitles unset) the form's own title still renders.
    screen.getByTestId("render-edit-form-title");
    // Contrast for the tabs-mode "no Section wrapper" test above — a stacked
    // (non-tabs) relatedList section has a visible title, so it keeps its
    // own Section card.
    screen.getByTestId("related-list-Payments");
  });
});

describe("KumikoScreen / projectionDetail — switching records remounts the body", () => {
  test("record A's fields are gone from the DOM after switching to record B", async () => {
    const dataById: Record<string, Readonly<Record<string, unknown>>> = {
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

    const { rerender } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(baseScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-1"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByText("Loft 4B"));

    rerender(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor(baseScreen)}
          qn="rentals:screen:rent-detail"
          entityId="rent-2"
        />
      </DispatcherProvider>,
    );

    // Without the key fix, React keeps the old ProjectionDetailBody instance
    // mounted and briefly renders record A's fields until the new query
    // resolves. Asserting only the ABSENCE of "Loft 4B" would pass on flaky
    // timing even without the fix, so this also waits for record B's own
    // value to confirm the remount actually completed.
    await waitFor(() => screen.getByText("Warehouse 9"));
    expect(screen.queryByText("Loft 4B")).toBeNull();
  });
});

describe("KumikoScreen / projectionDetail — PageHeader subtitle", () => {
  test.each([
    ["without metrics", undefined],
    ["with metrics", [{ field: "balance", label: "rentals.detail.metric.balance" }]],
  ])("the header subtitle stays visible %s", async (_label, metrics) => {
    const screenDef: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", subtitle: "address" },
      ...(metrics !== undefined && { metrics }),
    };

    renderWithSidebar(
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcherReturning(rowData)}>
          <PageHeaderSlotProvider>
            <ShellHeader schema={{ features: [schemaFor(screenDef)] }} />
            <KumikoScreen
              schema={schemaFor(screenDef)}
              qn="rentals:screen:rent-detail"
              entityId="rent-1"
            />
          </PageHeaderSlotProvider>
        </DispatcherProvider>
      </PrimitivesProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.getByTestId("kumiko-screen-projection-detail-subtitle").textContent).toBe(
      "12 Canal St",
    );
  });
});

describe("KumikoScreen / projectionDetail - empty header band", () => {
  test("an empty subtitle without metrics renders no subtitle row and no band", async () => {
    const screenDef: ProjectionDetailScreenDefinition = {
      ...baseScreen,
      header: { title: "tenantName", subtitle: "address" },
    };

    renderWithSidebar(
      <DispatcherProvider dispatcher={dispatcherReturning({ ...rowData, address: "" })}>
        <PageHeaderSlotProvider>
          <ShellHeader schema={{ features: [schemaFor(screenDef)] }} />
          <KumikoScreen
            schema={schemaFor(screenDef)}
            qn="rentals:screen:rent-detail"
            entityId="rent-1"
          />
        </PageHeaderSlotProvider>
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.queryByTestId("kumiko-screen-projection-detail-subtitle")).toBeNull();
    expect(screen.queryByTestId("kumiko-screen-projection-detail-metrics")).toBeNull();
  });
});
