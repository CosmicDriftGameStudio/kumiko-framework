import { beforeEach, describe, expect, test } from "bun:test";
import {
  type AppSchema,
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  kumikoDefaultTranslations,
  LocaleProvider,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, WorkspaceShell } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen } from "@testing-library/react";
import { HANDBOOK_KNOWLEDGE_CATALOG_QUERY, HandbookKnowledgeScreens } from "../constants.ts";
import { HandbookHelpAction } from "../help-panel.tsx";
import { HELP_PANEL_I18N } from "../i18n.ts";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

const feature = {
  featureName: "leasing",
  entities: {},
  screens: [
    { id: "lease-list", type: "entityList", entity: "x", columns: [] },
    { id: "tenant-list", type: "entityList", entity: "x", columns: [] },
  ],
  navs: [
    { id: "leases", label: "Leases", screen: "lease-list", order: 10 },
    { id: "tenants", label: "Tenants", screen: "tenant-list", order: 20 },
  ],
} as FeatureSchema;

const guidesFeature = {
  featureName: "handbook-knowledge",
  entities: {},
  screens: [{ id: "guides", type: "entityList", entity: "x", columns: [] }],
  navs: [{ id: "guides", label: "Guides", screen: "guides", order: 10 }],
} as FeatureSchema;

const helpdeskFeature = {
  featureName: "helpdesk",
  entities: {},
  screens: [{ id: "report", type: "entityList", entity: "x", columns: [] }],
  navs: [{ id: "report", label: "Report", screen: "report", order: 20 }],
} as FeatureSchema;

const app: AppSchema = {
  features: [feature, guidesFeature, helpdeskFeature],
  workspaces: [
    {
      definition: { id: "help", label: "Help", placement: "sidebar-footer" as const },
      navMembers: ["handbook-knowledge:nav:guides", "helpdesk:nav:report"],
    },
    {
      definition: { id: "work", label: "Work", default: true },
      navMembers: ["leasing:nav:leases", "leasing:nav:tenants"],
    },
  ],
};

const catalog = {
  pages: [
    { id: "lease-list", kind: "screen", title: "Leases", questions: [], screens: [] },
    { id: "tenant-list", kind: "screen", title: "Tenants", questions: [], screens: [] },
    {
      id: "new-lease",
      kind: "process",
      title: "Create a lease",
      questions: [],
      screens: ["lease-list"],
      start: "leasing:screen:lease-form",
    },
    {
      id: "lease-terms",
      kind: "process",
      title: "Read lease terms",
      questions: [],
      screens: ["lease-list"],
    },
    {
      id: "add-tenant",
      kind: "process",
      title: "Add a tenant",
      questions: [],
      screens: ["tenant-list"],
    },
  ],
};

type NavCall = { readonly target: unknown; readonly options: unknown };

function mountAt(screenId: string, reportScreen?: string): NavCall[] {
  const calls: NavCall[] = [];
  const nav: NavApi = {
    route: { workspaceId: "work", screenId },
    navigate: (target, options) => {
      calls.push({ target, options });
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  const dispatcher = createMockDispatcher({
    query: async (type) =>
      type === HANDBOOK_KNOWLEDGE_CATALOG_QUERY
        ? { isSuccess: true, data: catalog }
        : { isSuccess: true, data: {} },
  });
  render(
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[kumikoDefaultTranslations, translationsByLocaleFromKeys(HELP_PANEL_I18N)]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <NavProvider value={nav}>
            <WorkspaceShell
              brand={<span>Brand</span>}
              schema={app}
              user={{ id: "u", roles: ["User"] }}
            >
              <HandbookHelpAction {...(reportScreen !== undefined && { reportScreen })} />
            </WorkspaceShell>
          </NavProvider>
        </DispatcherProvider>
      </LocaleProvider>
    </PrimitivesProvider>,
  );
  return calls;
}

const guidesScreen = HandbookKnowledgeScreens.guides.split(":").at(-1);

describe("HandbookHelpAction", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  test("opens a panel titled after the screen page and lists only the guides that start on this screen", async () => {
    mountAt("lease-list");
    expect(screen.queryByTestId("handbook-help-panel")).toBeNull();
    const button = screen.getByTestId("handbook-help-button");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    await screen.findByText("Help for “Leases”");
    expect(screen.getByTestId("handbook-help-guide-new-lease").textContent).toContain(
      "Create a lease",
    );
    expect(screen.getByTestId("handbook-help-guide-new-lease").textContent).toContain(
      "AI prepares",
    );
    expect(screen.getByTestId("handbook-help-guide-lease-terms").textContent).not.toContain(
      "AI prepares",
    );
    expect(screen.queryByTestId("handbook-help-guide-add-tenant")).toBeNull();
  });

  test("a click on a guide navigates to the guides screen with that page", async () => {
    const calls = mountAt("lease-list");
    fireEvent.click(screen.getByTestId("handbook-help-button"));
    fireEvent.click(await screen.findByTestId("handbook-help-guide-new-lease"));
    expect(calls).toEqual([
      {
        target: { workspaceId: "help", screenId: guidesScreen },
        options: { searchParams: { page: "new-lease" } },
      },
    ]);
  });

  test("'More about this page' opens the screen page, 'All guides' opens the guides without a page", async () => {
    const calls = mountAt("tenant-list");
    fireEvent.click(screen.getByTestId("handbook-help-button"));
    fireEvent.click(await screen.findByTestId("handbook-help-more"));
    fireEvent.click(screen.getByTestId("handbook-help-all"));
    expect(calls).toEqual([
      {
        target: { workspaceId: "help", screenId: guidesScreen },
        options: { searchParams: { page: "tenant-list" } },
      },
      { target: { workspaceId: "help", screenId: guidesScreen }, options: { searchParams: {} } },
    ]);
  });

  test("the report link only exists with reportScreen and passes the screen page title as page", async () => {
    mountAt("lease-list");
    fireEvent.click(screen.getByTestId("handbook-help-button"));
    await screen.findByTestId("handbook-help-panel");
    expect(screen.queryByTestId("handbook-help-report")).toBeNull();
  });

  test("with reportScreen, the report link switches to the help workspace and passes the screen page title", async () => {
    const calls = mountAt("lease-list", "helpdesk:screen:report");
    fireEvent.click(screen.getByTestId("handbook-help-button"));
    fireEvent.click(await screen.findByTestId("handbook-help-report"));
    expect(calls).toEqual([
      {
        target: { workspaceId: "help", screenId: "report" },
        options: { searchParams: { page: "Leases" } },
      },
    ]);
  });

  test("the close button hides the panel again", async () => {
    mountAt("tenant-list");
    fireEvent.click(screen.getByTestId("handbook-help-button"));
    await screen.findByText("Help for “Tenants”");
    expect(screen.getByTestId("handbook-help-guide-add-tenant").textContent).toContain(
      "Add a tenant",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("handbook-help-panel")).toBeNull();
  });
});
