import { afterEach, describe, expect, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type { ExtensionSectionProps, FeatureSchema, KumikoScreenProps } from "../../index.ts";
import {
  AppFeaturesProvider,
  DashboardBodyProvider,
  DispatcherProvider,
  KumikoScreen,
  NavProvider,
  UserRolesProvider,
} from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { useBrowserNavApi } from "../app/nav.tsx";
import { failure, ok, renderDashboard } from "./_dashboard-test-helpers.tsx";
import { act, createMockDispatcher, render, screen, within } from "./test-utils.tsx";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: false });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

const feature = (featureName: string, ...screens: ScreenDefinition[]): FeatureSchema => ({
  featureName,
  entities: {},
  screens,
});
type DashboardPanel = DashboardScreenDefinition["panels"][number];

const dashboard = (id: string, ...panels: DashboardPanel[]): DashboardScreenDefinition => ({
  id,
  type: "dashboard",
  panels,
});

const statusScreen = dashboard(
  "overview",
  {
    kind: "stat",
    id: "uptime",
    label: "status:dashboard:uptime",
    query: "status:query:monitor:uptime-stat",
    valueField: "value",
    subField: "sub",
    toneField: "tone",
  },
  {
    kind: "list",
    id: "latest",
    label: "status:dashboard:latest",
    query: "status:query:incident:latest",
    columns: [{ field: "name", label: "status:dashboard:col-name" }],
  },
);

const statusAnswers = {
  "status:query:monitor:uptime-stat": () =>
    ok({ value: "99,98 %", sub: "letzte 90 Tage", tone: "positive" }),
  "status:query:incident:latest": () =>
    ok({ rows: [{ id: "i1", name: "API-Ausfall" }], nextCursor: null }),
};

const renderStatus = (screenDef = statusScreen) => renderDashboard(screenDef, statusAnswers);

/** Without the helper's providers: for the placeholder and the `translate` prop. */
function renderPlain(
  screenDef: DashboardScreenDefinition,
  options: { body?: boolean; translate?: KumikoScreenProps["translate"] } = {},
) {
  const schema = feature("status", screenDef);
  const node = (
    <KumikoScreen
      schema={schema}
      qn="status:screen:overview"
      {...(options.translate && { translate: options.translate })}
    />
  );
  render(
    <DispatcherProvider dispatcher={createMockDispatcher()}>
      {options.body === false ? (
        node
      ) : (
        <DashboardBodyProvider value={WebDashboardBody}>{node}</DashboardBodyProvider>
      )}
    </DispatcherProvider>,
  );
}

describe("KumikoScreen dashboard", () => {
  test("without a registered body → Placeholder banner", () => {
    renderPlain(statusScreen, { body: false });
    screen.getByTestId("kumiko-screen-dashboard-placeholder");
  });

  test("WebDashboardBody renders Stat and List panels from the queries", async () => {
    renderStatus();

    await screen.findByText("99,98 %");
    screen.getByTestId("dashboard-overview");
    screen.getByText("status:dashboard:uptime");
    screen.getByText("letzte 90 Tage");
    await screen.findByText("API-Ausfall");
  });

  test("showUpdatedAt=false hides the updated-at stamp", async () => {
    renderStatus({ ...statusScreen, showUpdatedAt: false });
    await screen.findByText("99,98 %");
    expect(screen.queryByTestId("dashboard-overview-updated-at")).toBeNull();
  });

  test("the updated-at stamp shows by default", async () => {
    renderStatus();
    await screen.findByText("99,98 %");
    screen.getByTestId("dashboard-overview-updated-at");
  });
});

describe("KumikoScreen dashboard — screen.description", () => {
  test("a plain-text description is agent-facing and does not render", async () => {
    const description = "Live health signals across every monitored service.";
    renderStatus({ ...statusScreen, description });

    await screen.findByTestId("dashboard-overview");
    expect(screen.queryByTestId("dashboard-overview-description")).toBeNull();
    expect(screen.queryByText(description)).toBeNull();
  });

  test("a description that is a known i18n key renders translated, not as the raw key", () => {
    renderPlain(
      { ...statusScreen, description: "status:dashboard:explainer" },
      {
        translate: (key) =>
          key === "status:dashboard:explainer" ? "Refreshes every 60 seconds." : key,
      },
    );

    const description = screen.getByTestId("dashboard-overview-description");
    expect(description.textContent).toBe("Refreshes every 60 seconds.");
    expect(description.textContent).not.toBe("status:dashboard:explainer");
  });

  test("a screen without description renders no description block", async () => {
    renderStatus();

    await screen.findByTestId("dashboard-overview");
    expect(screen.queryByTestId("dashboard-overview-description")).toBeNull();
  });
});

const regionFilter = {
  id: "region",
  label: "widgets:dashboard:filter-region",
  kind: "select" as const,
  options: [
    { value: "eu", label: "widgets:dashboard:filter-region-eu" },
    { value: "us", label: "widgets:dashboard:filter-region-us" },
  ],
};
const customPanel = {
  kind: "custom" as const,
  id: "custom-panel",
  component: { react: { __component: "rich-dashboard-custom" } },
};
const kpiStat = {
  kind: "stat" as const,
  id: "kpi",
  label: "widgets:dashboard:kpi",
  query: "widgets:query:metrics:kpi",
  valueField: "value",
};
const richScreen: DashboardScreenDefinition = {
  ...dashboard(
    "rich",
    {
      ...kpiStat,
      deltaField: "delta",
      deltaDirectionField: "deltaDirection",
      deltaToneField: "deltaTone",
      icon: { react: { __component: "rich-dashboard-kpi-icon" } },
      accentColor: "#123456",
    },
    {
      kind: "stat-group",
      id: "net-worth",
      label: "widgets:dashboard:net-worth",
      stats: [
        {
          kind: "stat",
          id: "assets",
          label: "widgets:dashboard:assets",
          query: "widgets:query:metrics:assets",
          valueField: "value",
        },
      ],
    },
    {
      kind: "feed",
      id: "upcoming",
      label: "widgets:dashboard:upcoming",
      query: "widgets:query:metrics:upcoming",
    },
    {
      kind: "progress-list",
      id: "goal-progress",
      label: "widgets:dashboard:goal-progress",
      query: "widgets:query:metrics:goal-progress",
    },
    customPanel,
  ),
  filter: regionFilter,
};

function RegionEcho({ filterParams }: ExtensionSectionProps): ReactNode {
  return <div data-testid="custom-echo">{String(filterParams?.["region"] ?? "none")}</div>;
}

function CustomEcho({ screenId, filterParams }: ExtensionSectionProps): ReactNode {
  return (
    <div data-testid="custom-echo">
      {screenId}:{String(filterParams?.["region"] ?? "none")}
    </div>
  );
}

function KpiIcon(): ReactNode {
  return <svg data-testid="kpi-icon" />;
}

/** Unanswered queries resolve to `{}`. */
const renderRich = (
  answers: Record<string, unknown> = {},
  extensionSections: Record<string, (props: ExtensionSectionProps) => ReactNode> = {},
) =>
  renderDashboard(
    richScreen,
    Object.fromEntries(
      Object.entries(answers).map(([metric, data]) => [
        `widgets:query:metrics:${metric}`,
        () => ok(data),
      ]),
    ),
    { extensionSections },
  );

describe("KumikoScreen dashboard — neue Panel-Kinds", () => {
  test("stat-group rendert Sektions-Titel + genestete Stat-Panels", async () => {
    renderRich({ assets: { value: "120.000 €" } });
    screen.getByText("widgets:dashboard:net-worth");
    await screen.findByText("120.000 €");
  });

  test("feed-Panel rendert primary/trailing-Zeilen", async () => {
    renderRich({ upcoming: { rows: [{ primary: "Zinsanpassung", trailing: "Aug 2026" }] } });
    await screen.findByText("Zinsanpassung");
    screen.getByText("Aug 2026");
  });

  test("progress-list-Panel rendert Label/Wert + Fortschrittsbalken", async () => {
    const row = { label: "Baudarlehen", value: "42.000 € offen", fraction: 0.71 };
    renderRich({ "goal-progress": { rows: [row] } });
    await screen.findByText("Baudarlehen");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("71");
  });

  test("custom panel: registered component renders with screenId + filterParams", async () => {
    renderRich({}, { "rich-dashboard-custom": CustomEcho });
    expect((await screen.findByTestId("custom-echo")).textContent).toBe("rich:none");
  });

  test("custom panel: static params reach the component and win over a filter value", async () => {
    window.history.replaceState(null, "", "/rich?region=us");
    renderDashboard(
      { ...richScreen, panels: [{ ...customPanel, params: { region: "eu" } }] },
      {},
      { extensionSections: { "rich-dashboard-custom": RegionEcho } },
    );
    expect((await screen.findByTestId("custom-echo")).textContent).toBe("eu");
  });

  test("custom panel: unregistered component renders nothing, does not throw", async () => {
    renderRich();
    await screen.findByTestId("dashboard-panel-kpi");
    expect(screen.queryByTestId("custom-echo")).toBeNull();
  });

  test("stat panel: Delta chip renders only when value+direction are provided", async () => {
    const kpi = {
      value: "92.753 €",
      delta: "23 %",
      deltaDirection: "down",
      deltaTone: "positive",
    };
    renderRich({ kpi });
    await screen.findByText("92.753 €");
    screen.getByText("↓23 %");
  });

  test("stat panel: registered icon renders", async () => {
    renderRich({ kpi: { value: "92.753 €" } }, { "rich-dashboard-kpi-icon": KpiIcon });
    await screen.findByTestId("kpi-icon");
  });

  test("stat panel: unregistered icon renders nothing, does not throw", async () => {
    renderRich({ kpi: { value: "92.753 €" } });
    await screen.findByText("92.753 €");
    expect(screen.queryByTestId("kpi-icon")).toBeNull();
    // No empty accent-colored chip wrapper either (StatCard gates the span on the icon).
    const card = screen.getByTestId("dashboard-panel-kpi");
    expect(card.querySelector('[style*="123456"]')).toBeNull();
  });

  test("stat panel: missing deltaDirection suppresses the chip (no crash)", async () => {
    renderRich({ kpi: { value: "92.753 €" } });
    await screen.findByText("92.753 €");
    expect(screen.queryByText("23 %")).toBeNull();
  });

  test("Filter change refetches Stat AND Feed panels with a new payload", async () => {
    window.history.replaceState(null, "", "/rich");
    renderDashboard(richScreen, {
      "widgets:query:metrics:kpi": ({ region }) =>
        ok({ value: region === "us" ? "38.120 $" : "92.753 €" }),
      "widgets:query:metrics:upcoming": ({ region }) =>
        ok({ rows: [{ primary: region === "us" ? "US-Event" : "EU-Event" }] }),
    });
    const user = userEvent.setup();
    await screen.findByText("92.753 €");
    await screen.findByText("EU-Event");

    await user.click(screen.getByTestId("combobox-dashboard-filter-region"));
    await user.click(await screen.findByText("widgets:dashboard:filter-region-us"));

    await screen.findByText("38.120 $");
    await screen.findByText("US-Event");
  });

  const tenantFilter = (prefix: string) => ({
    id: "tenantId",
    label: `${prefix}:dashboard:filter-tenant`,
    kind: "select" as const,
    options: [{ value: "t-2", label: `${prefix}:dashboard:filter-tenant-t2` }],
  });

  test("Filter value prefilled from URL: ?tenantId=t-2 lands in the panel query", async () => {
    window.history.replaceState(null, "", "/rich?tenantId=t-2");
    const { calls } = renderDashboard(
      { ...dashboard("rich", kpiStat), filter: tenantFilter("widgets") },
      { "widgets:query:metrics:kpi": () => ok({ value: "92.753 €" }) },
    );

    await screen.findByText("92.753 €");
    const kpiCall = calls.find((c) => c.type === "widgets:query:metrics:kpi");
    expect(kpiCall?.payload).toEqual({ tenantId: "t-2" });
  });

  test("a navigating stat links to the list and keeps the filter out of its payload", async () => {
    window.history.replaceState(null, "", "/overview?tenantId=t-2");
    const overdue = dashboard("overview", {
      kind: "stat",
      id: "overdue",
      label: "work:dashboard:overdue",
      query: "work:query:task:list",
      valueField: "total",
      params: { namedFilter: "overdue", limit: 1, totalCount: true },
      navigate: { screen: "task-list", namedFilter: "overdue" },
    });
    const { calls } = renderDashboard(
      { ...overdue, filter: tenantFilter("work") },
      { "work:query:task:list": () => ok({ rows: [], nextCursor: null, total: 4 }) },
    );

    const link = await screen.findByTestId("dashboard-panel-overdue-link");
    expect(calls.find((c) => c.type === "work:query:task:list")?.payload).toEqual({
      namedFilter: "overdue",
      limit: 1,
      totalCount: true,
    });
    screen.getByText("4");
    const href = link.getAttribute("href") ?? "";
    expect(href).toContain("task-list");
    expect(decodeURIComponent(href)).toContain("task-list.filter=overdue");

    await userEvent.click(link);
    expect(window.location.pathname).toContain("task-list");
    expect(window.location.search).toContain("task-list.filter=overdue");
  });

  describe("a stat on a role-restricted named filter", () => {
    const targetFeature = feature("work", {
      id: "task-list",
      type: "projectionList",
      query: "work:query:task:list",
      columns: ["name"],
      namedFilters: [{ id: "audit", label: "work:audit", access: { roles: ["Auditor"] } }],
    });
    const tileSchema = feature(
      "work",
      dashboard("overview", {
        kind: "stat",
        id: "audit",
        label: "work:dashboard:audit",
        query: "work:query:task:list",
        valueField: "total",
        params: { namedFilter: "audit", limit: 1, totalCount: true },
        navigate: { screen: "task-list", namedFilter: "audit" },
      }),
    );

    function renderTile(roles: readonly string[]) {
      const calls: string[] = [];
      const dispatcher = createMockDispatcher({
        query: async (type: string) => {
          calls.push(type);
          return { isSuccess: true, data: { total: 3 } };
        },
      });
      render(
        <AppFeaturesProvider features={[targetFeature, tileSchema]}>
          <UserRolesProvider roles={roles}>
            <BrowserNav>
              <DispatcherProvider dispatcher={dispatcher}>
                <DashboardBodyProvider value={WebDashboardBody}>
                  <KumikoScreen schema={tileSchema} qn="work:screen:overview" />
                </DashboardBodyProvider>
              </DispatcherProvider>
            </BrowserNav>
          </UserRolesProvider>
        </AppFeaturesProvider>,
      );
      return calls;
    }

    test("is hidden and never queried for a user without the role", async () => {
      const calls = renderTile(["User"]);
      await screen.findByTestId("dashboard-overview");
      expect(screen.queryByTestId("dashboard-panel-audit")).toBeNull();
      expect(calls).toEqual([]);
    });

    test("is shown for a user with the role", async () => {
      renderTile(["Auditor"]);
      await screen.findByTestId("dashboard-panel-audit-link");
    });
  });
});

const signedIn = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
};
const sessionList = (
  id: string,
  query: string,
  label: string,
  access: typeof signedIn | { roles: string[] },
): ScreenDefinition => ({
  id,
  type: "projectionList",
  query: `sessions:query:user-session:${query}`,
  columns: [{ field: "userAgent", label }],
  access,
});
const sessionsSchema = feature(
  "sessions",
  sessionList("my-sessions", "mine", "sessions.mine.col.userAgent", signedIn),
  sessionList("session-list", "list", "sessions.list.col.userAgent", {
    roles: ["SystemAdmin"],
  }),
);

const mfaSchema = feature(
  "auth-mfa",
  {
    id: "auth-mfa-enable",
    type: "secretMint",
    handler: "auth-mfa:write:enable-start",
    fields: {},
    layout: { sections: [] },
    submitLabel: "mfa.enable.start",
    reveal: { fields: [{ field: "recoveryCodes", label: "codes", display: "list" }] },
    access: signedIn,
  },
  {
    id: "auth-mfa-disable",
    type: "actionForm",
    handler: "auth-mfa:write:disable",
    fields: { code: { type: "text", required: true } },
    layout: { sections: [{ fields: ["code"] }] },
    submitLabel: "mfa.disable.submit",
    access: signedIn,
  },
);

const mfaStatus = { query: "auth-mfa:query:user-mfa:status", field: "enabled" } as const;

// fillHeight lists carry no screen padding at all, so the padding assertions
// need a list that opts out of it.
const paddedSessionsSchema: FeatureSchema = {
  ...sessionsSchema,
  screens: sessionsSchema.screens.map((screenDef) =>
    screenDef.type === "projectionList" ? { ...screenDef, fillHeight: false } : screenDef,
  ),
};

const accountSecurity = (...panels: DashboardPanel[]) =>
  feature("account-security", dashboard("account-security", ...panels));

const mfaPanels: DashboardPanel[] = [
  {
    kind: "screen",
    id: "mfa-enable",
    screen: "auth-mfa:screen:auth-mfa-enable",
    visibleWhen: { ...mfaStatus, eq: false },
  },
  {
    kind: "screen",
    id: "mfa-disable",
    screen: "auth-mfa:screen:auth-mfa-disable",
    visibleWhen: { ...mfaStatus, eq: true },
  },
];
const sessionsPanel = {
  kind: "screen" as const,
  id: "sessions",
  screen: "sessions:screen:my-sessions",
  label: "account-security:panel:sessions",
};
const adminPanel = {
  kind: "screen" as const,
  id: "admin-sessions",
  screen: "sessions:screen:session-list",
};
const accountSecuritySchema = accountSecurity(...mfaPanels, sessionsPanel, adminPanel);

function renderAccountSecurity(
  mfaEnabled: boolean,
  schema: FeatureSchema = accountSecuritySchema,
  sessions: FeatureSchema = sessionsSchema,
  options: { readonly statusFails?: boolean; readonly statusGate?: Promise<void> } = {},
): { readonly queryTypes: string[] } {
  const queryTypes: string[] = [];
  const rows = (id: string, userAgent: string) =>
    ok({ rows: [{ id, userAgent }], nextCursor: null });
  const dispatcher = createMockDispatcher({
    query: async (type: string) => {
      queryTypes.push(type);
      if (type === mfaStatus.query) {
        await options.statusGate;
        return options.statusFails === true ? failure : ok({ enabled: mfaEnabled });
      }
      if (type === "sessions:query:user-session:mine") return rows("s1", "Firefox on Linux");
      return rows("x", "ADMIN ROW");
    },
  });
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <AppFeaturesProvider features={[schema, sessions, mfaSchema]}>
        <UserRolesProvider roles={["User"]}>
          <BrowserNav>
            <DashboardBodyProvider value={WebDashboardBody}>
              <KumikoScreen schema={schema} qn="account-security:screen:account-security" />
            </DashboardBodyProvider>
          </BrowserNav>
        </UserRolesProvider>
      </AppFeaturesProvider>
    </DispatcherProvider>,
  );
  return { queryTypes };
}

describe("KumikoScreen dashboard — screen panels", () => {
  const sessionsLoaded = () => screen.findByText("Firefox on Linux");
  const panel = (id: string) => screen.getByTestId(`dashboard-panel-${id}`);

  test("embeds a Cross-Feature-projectionList screen together with its label", async () => {
    renderAccountSecurity(false);
    await sessionsLoaded();
    panel("sessions");
    screen.getByText("account-security:panel:sessions");
  });

  test.each([
    { enabled: false, shown: "mfa-enable", hidden: "mfa-disable" },
    { enabled: true, shown: "mfa-disable", hidden: "mfa-enable" },
  ])("visibleWhen with enabled=$enabled shows only $shown", async (row) => {
    renderAccountSecurity(row.enabled);
    await screen.findByTestId(`dashboard-panel-${row.shown}`);
    expect(screen.queryByTestId(`dashboard-panel-${row.hidden}`)).toBeNull();
  });

  test("two panels with the same visibleWhen query trigger the query only once", async () => {
    const { queryTypes } = renderAccountSecurity(false);
    await screen.findByTestId("dashboard-panel-mfa-enable");
    expect(queryTypes.filter((type) => type === mfaStatus.query)).toHaveLength(1);
  });

  test("if the visibleWhen query fails, the panel shows an error, not nothing", async () => {
    renderAccountSecurity(false, accountSecuritySchema, sessionsSchema, { statusFails: true });
    await screen.findByTestId("dashboard-panel-mfa-enable");
    within(panel("mfa-enable")).getByRole("alert");
    panel("mfa-disable");
  });

  describe("fallback", () => {
    const fallbackPanel = {
      kind: "screen" as const,
      id: "mfa",
      screen: "auth-mfa:screen:auth-mfa-disable",
      visibleWhen: { ...mfaStatus, eq: true },
      fallback: "sessions:screen:my-sessions",
    };
    const fallbackSchema = accountSecurity(fallbackPanel);

    test("shows the fallback screen in the panel's place while visibleWhen is unmet", async () => {
      renderAccountSecurity(false, fallbackSchema);
      await sessionsLoaded();
      within(panel("mfa")).getByText("Firefox on Linux");
      expect(screen.queryByText("mfa.disable.submit")).toBeNull();
    });

    test("shows the panel itself once visibleWhen is met", async () => {
      renderAccountSecurity(true, fallbackSchema);
      await screen.findByText("mfa.disable.submit");
      expect(screen.queryByText("Firefox on Linux")).toBeNull();
    });

    test("shows nothing while the gate query is loading", () => {
      renderAccountSecurity(false, fallbackSchema);
      expect(screen.queryByTestId("dashboard-panel-mfa")).toBeNull();
      expect(screen.queryByText("Firefox on Linux")).toBeNull();
    });

    test("never mounts the fallback screen before the gate answers", async () => {
      let openGate: () => void = () => {};
      const statusGate = new Promise<void>((resolve) => {
        openGate = resolve;
      });
      const { queryTypes } = renderAccountSecurity(false, fallbackSchema, sessionsSchema, {
        statusGate,
      });
      await act(async () => {});
      expect(queryTypes).toContain(mfaStatus.query);
      expect(queryTypes).not.toContain("sessions:query:user-session:mine");

      openGate();
      await sessionsLoaded();
    });

    test("falls back when the gate query fails instead of showing an error", async () => {
      renderAccountSecurity(true, fallbackSchema, sessionsSchema, { statusFails: true });
      await sessionsLoaded();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    test("chromeless applies to the fallback as well", async () => {
      const chromeless = accountSecurity({ ...fallbackPanel, chromeless: true });
      renderAccountSecurity(false, chromeless, paddedSessionsSchema);
      await sessionsLoaded();
      expect(panel("mfa").querySelector("[data-slot=card]")).toBeNull();
    });
  });

  test("without access to the target screen, the tile disappears, no access banner", async () => {
    renderAccountSecurity(false);
    await sessionsLoaded();
    expect(screen.queryByTestId("dashboard-panel-admin-sessions")).toBeNull();
    expect(screen.queryByText("ADMIN ROW")).toBeNull();
    expect(screen.queryByTestId("kumiko-screen-access-denied")).toBeNull();
  });

  test("chromeless list panel drops the card and the list's own screen padding", async () => {
    const chromeless = accountSecurity(
      ...mfaPanels,
      { ...sessionsPanel, chromeless: true },
      adminPanel,
    );
    renderAccountSecurity(false, chromeless, paddedSessionsSchema);
    await sessionsLoaded();
    expect(panel("sessions").querySelector("[data-slot=card]")).toBeNull();
    expect(panel("sessions").querySelector(".px-4")).toBeNull();
    screen.getByText("account-security:panel:sessions");
  });

  test("list panel without the option keeps card and screen padding", async () => {
    renderAccountSecurity(false, accountSecuritySchema, paddedSessionsSchema);
    await sessionsLoaded();
    expect(panel("sessions").querySelector("[data-slot=card]")).not.toBeNull();
    expect(panel("sessions").querySelector(".px-4")).not.toBeNull();
  });
});
