import { beforeEach, describe, expect, test } from "bun:test";
import {
  AppFeaturesProvider,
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
  UserRolesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, WorkspaceShell } from "@cosmicdrift/kumiko-renderer/web";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import {
  HANDBOOK_KNOWLEDGE_CATALOG_QUERY,
  HANDBOOK_KNOWLEDGE_PAGE_HTML_QUERY,
  HandbookKnowledgeScreens,
} from "../constants.ts";
import { HandbookGuidesScreen } from "../guides-screen.tsx";
import { GUIDES_I18N } from "../i18n.ts";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

const START_QN = "leasing:write:start-lease";

const feature = {
  featureName: "leasing",
  entities: {},
  screens: [
    { id: "lease-list", type: "entityList", entity: "x", columns: [] },
    { id: "payment-list", type: "entityList", entity: "x", columns: [] },
  ],
  navs: [
    { id: "leases", label: "Leases", screen: "lease-list", order: 10 },
    { id: "payments", label: "Payments", screen: "payment-list", order: 20 },
  ],
} as FeatureSchema;

const app: AppSchema = {
  features: [feature],
  workspaces: [
    {
      definition: { id: "work", label: "Work", default: true },
      navMembers: ["leasing:nav:leases", "leasing:nav:payments"],
    },
  ],
};

const catalog = {
  exampleSearches: ["guides.example.rent"],
  pages: [
    { id: "lease-list", kind: "screen", title: "Leases", questions: [], screens: [] },
    {
      id: "new-lease",
      kind: "process",
      title: "Create a lease",
      questions: ["How do I create a lease?"],
      screens: ["lease-list"],
      start: START_QN,
    },
    {
      id: "end-lease",
      kind: "process",
      title: "End a lease",
      questions: ["How do I end a lease?"],
      screens: ["lease-list"],
    },
    {
      id: "pay-rent",
      kind: "process",
      title: "Record rent",
      questions: ["Where do I book a payment?"],
      screens: ["payment-list"],
    },
  ],
};

const bodies: Record<string, string> = {
  "new-lease": "<h2>Steps</h2><p>Open the lease list.</p>",
  "end-lease": "<h2>Notice</h2><p>Hand over the keys.</p>",
};

type NavCall = { readonly target: unknown; readonly options: unknown };
type WriteCall = { readonly type: string; readonly payload: unknown };

function Harness({
  initialPage,
  calls,
  children,
}: {
  readonly initialPage?: string;
  readonly calls: NavCall[];
  readonly children: ReactNode;
}): ReactNode {
  const [params, setParams] = useState<Record<string, string>>(
    initialPage === undefined ? {} : { page: initialPage },
  );
  const nav: NavApi = {
    route: { workspaceId: "work", screenId: "lease-list" },
    navigate: (target, options) => {
      calls.push({ target, options });
      setParams({ ...options?.searchParams });
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: params,
    setSearchParams: () => {},
  };
  return <NavProvider value={nav}>{children}</NavProvider>;
}

function mount(options: { readonly initialPage?: string; readonly failStart?: boolean } = {}): {
  navCalls: NavCall[];
  writes: WriteCall[];
} {
  const navCalls: NavCall[] = [];
  const writes: WriteCall[] = [];
  const dispatcher = createMockDispatcher({
    query: async (type, payload) => {
      if (type === HANDBOOK_KNOWLEDGE_CATALOG_QUERY) return { isSuccess: true, data: catalog };
      if (type === HANDBOOK_KNOWLEDGE_PAGE_HTML_QUERY) {
        const id = (payload as { id: string }).id;
        const page = catalog.pages.find((entry) => entry.id === id);
        return { isSuccess: true, data: { ...page, bodyHtml: bodies[id] ?? "" } };
      }
      return { isSuccess: true, data: {} };
    },
    write: async (type, payload) => {
      writes.push({ type, payload });
      return { isSuccess: true, data: {} };
    },
  });
  render(
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[kumikoDefaultTranslations, translationsByLocaleFromKeys(GUIDES_I18N)]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <AppFeaturesProvider features={app.features}>
            <UserRolesProvider roles={["User"]}>
              <Harness
                calls={navCalls}
                {...(options.initialPage !== undefined && { initialPage: options.initialPage })}
              >
                <WorkspaceShell
                  brand={<span>Brand</span>}
                  schema={app}
                  user={{ id: "u", roles: ["User"] }}
                >
                  <HandbookGuidesScreen />
                </WorkspaceShell>
              </Harness>
            </UserRolesProvider>
          </AppFeaturesProvider>
        </DispatcherProvider>
      </LocaleProvider>
    </PrimitivesProvider>,
  );
  return { navCalls, writes };
}

const guidesScreen = HandbookKnowledgeScreens.guides.split(":").at(-1);

describe("HandbookGuidesScreen", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    window.location.hash = "";
  });

  test("without a page it shows the last page's guides and all guides by area", async () => {
    mount();
    const lastPage = await screen.findByTestId("guides-last-page");
    expect(lastPage.textContent).toContain("Create a lease");
    expect(lastPage.textContent).toContain("2 in total");
    expect(lastPage.textContent).not.toContain("Record rent");
    expect(screen.getByTestId("guides-areas").textContent).toContain("All 3 guides by area");
  });

  test("the search filters the guides by title and questions", async () => {
    mount();
    const search = await screen.findByTestId("guides-search");
    fireEvent.change(search, { target: { value: "lease" } });
    expect((await screen.findByTestId("guide-row-new-lease")).textContent).toContain(
      "Create a lease",
    );
    expect(screen.getByTestId("guide-row-end-lease").textContent).toContain("End a lease");
    expect(screen.queryByTestId("guide-row-pay-rent")).toBeNull();
    expect(screen.queryByTestId("guides-last-page")).toBeNull();

    fireEvent.change(search, { target: { value: "zebra" } });
    expect((await screen.findByTestId("guides-no-hits")).textContent).toContain(
      "No matching guide",
    );
  });

  test("a click on a guide navigates to the guides screen with that page", async () => {
    const { navCalls } = mount();
    fireEvent.click(await screen.findByTestId("guide-row-new-lease"));
    expect(navCalls).toEqual([
      { target: { screenId: guidesScreen }, options: { searchParams: { page: "new-lease" } } },
    ]);
  });

  test("with a page it opens the reader with the rendered body", async () => {
    mount({ initialPage: "new-lease" });
    const reader = await screen.findByTestId("guide-reader");
    expect(reader.textContent).toContain("Create a lease");
    expect(reader.textContent).toContain("How do I create a lease?");
    expect(reader.textContent).toContain("Open the lease list.");
    expect(reader.querySelector("h2#steps")).not.toBeNull();
  });

  test("'Start with AI' dispatches the start write and shows the hint", async () => {
    const { writes } = mount({ initialPage: "new-lease" });
    fireEvent.click(await screen.findByTestId("guide-start-ai"));
    const done = await screen.findByTestId("guide-start-ai-done");
    expect(done.textContent).toContain("The AI created a proposal");
    expect(writes).toEqual([{ type: START_QN, payload: {} }]);
  });

  test("'Do it yourself' switches into the workspace that lists the screen", async () => {
    const { navCalls } = mount({ initialPage: "end-lease" });
    fireEvent.click(await screen.findByTestId("guide-do-it-yourself"));
    expect(navCalls).toEqual([
      { target: { workspaceId: "work", screenId: "lease-list" }, options: undefined },
    ]);
  });

  test("a guide without a start has no AI button", async () => {
    mount({ initialPage: "end-lease" });
    await screen.findByTestId("guide-reader");
    expect(screen.queryByTestId("guide-start-ai")).toBeNull();
  });

  test("a handbook hash link switches the page and clears the hash", async () => {
    const { navCalls } = mount({ initialPage: "new-lease" });
    await screen.findByTestId("guide-reader");
    await act(async () => {
      window.location.hash = "#handbook:end-lease";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    const reader = await screen.findByText("Hand over the keys.");
    expect(reader).toBeDefined();
    expect(navCalls).toEqual([
      { target: { screenId: guidesScreen }, options: { searchParams: { page: "end-lease" } } },
    ]);
    expect(window.location.hash).toBe("");
  });
});
