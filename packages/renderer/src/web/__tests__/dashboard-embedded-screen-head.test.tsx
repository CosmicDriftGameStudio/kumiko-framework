// A chromeless screen panel owns the section head (title + description) and the embedded
// form's submit row sits left under the fields; a screen-only dashboard has no "Stand" stamp.

import { afterEach, describe, expect, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { FeatureSchema } from "../../index.ts";
import {
  AppFeaturesProvider,
  DashboardBodyProvider,
  DispatcherProvider,
  KumikoScreen,
  NavProvider,
} from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { useBrowserNavApi } from "../app/nav.tsx";
import { defaultPrimitives, EmbeddedFormProvider } from "../primitives/index.tsx";
import {
  createMockDispatcher,
  type MockQueryHandler,
  render,
  screen,
  taskEntity,
  waitFor,
} from "./test-utils.tsx";

const detailScreen: ProjectionDetailScreenDefinition = {
  id: "site-detail",
  type: "projectionDetail",
  query: "sites:query:site:detail",
  description: "sites.detail.description",
  layout: { sections: [{ title: "Site", fields: ["region"] }] },
};

function dashboardWith(
  panels: DashboardScreenDefinition["panels"],
  id = "board",
): DashboardScreenDefinition {
  return { id, type: "dashboard", panels };
}

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: false });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

function renderBoard(board: DashboardScreenDefinition): void {
  const schema: FeatureSchema = {
    featureName: "sites",
    entities: {},
    screens: [detailScreen, board],
  };
  const query: MockQueryHandler = (type) =>
    type === "sites:query:site:detail"
      ? { isSuccess: true, data: { id: "site-1", region: "EU-North" } }
      : { isSuccess: true, data: { value: "1" } };
  render(
    <BrowserNav>
      <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
        <AppFeaturesProvider features={[schema]}>
          <DashboardBodyProvider value={WebDashboardBody}>
            <KumikoScreen
              schema={schema}
              qn={`sites:screen:${board.id}`}
              translate={(key) => (key === "sites.detail.description" ? "About this site" : key)}
            />
          </DashboardBodyProvider>
        </AppFeaturesProvider>
      </DispatcherProvider>
    </BrowserNav>,
  );
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("chromeless screen panel head", () => {
  test("shows the embedded screen's title and description as the section head", async () => {
    window.history.replaceState(null, "", "/?siteId=site-1");
    renderBoard(
      dashboardWith([{ kind: "screen", id: "site", screen: "site-detail", chromeless: true }]),
    );
    await waitFor(() => screen.getByTestId("dashboard-panel-site-title"));
    expect(screen.getByTestId("dashboard-panel-site-title").textContent).toBe("site-detail");
    expect(screen.getByTestId("dashboard-panel-site-description").textContent).toBe(
      "About this site",
    );
  });
});

describe("screen panel status badge", () => {
  test("shows the translated badge beside the panel's own heading", async () => {
    window.history.replaceState(null, "", "/?siteId=site-1");
    renderBoard(
      dashboardWith([
        {
          kind: "screen",
          id: "site",
          screen: "site-detail",
          chromeless: true,
          label: "sites.panel.title",
          statusBadge: { label: "sites.panel.on", tone: "ok" },
        },
      ]),
    );
    await waitFor(() => screen.getByTestId("dashboard-panel-site-title"));
    expect(screen.getByTestId("dashboard-panel-site-title").textContent).toBe("sites.panel.title");
    expect(screen.getByTestId("dashboard-panel-site-status").textContent).toBe("sites.panel.on");
  });

  test("a panel without a badge has none", async () => {
    window.history.replaceState(null, "", "/?siteId=site-1");
    renderBoard(
      dashboardWith([{ kind: "screen", id: "site", screen: "site-detail", chromeless: true }]),
    );
    await waitFor(() => screen.getByTestId("dashboard-panel-site-title"));
    expect(screen.queryByTestId("dashboard-panel-site-status")).toBeNull();
  });
});

describe("updated-at stamp", () => {
  test("a dashboard of only screen panels shows no stamp", async () => {
    window.history.replaceState(null, "", "/?siteId=site-1");
    renderBoard(
      dashboardWith([{ kind: "screen", id: "site", screen: "site-detail", chromeless: true }]),
    );
    await waitFor(() => screen.getByTestId("dashboard-panel-site-title"));
    expect(screen.queryByTestId("dashboard-board-updated-at")).toBeNull();
  });

  test("a dashboard with a data panel keeps the stamp", async () => {
    renderBoard(
      dashboardWith([
        {
          kind: "stat",
          id: "count",
          label: "sites.count",
          query: "sites:query:count",
          valueField: "value",
        },
      ]),
    );
    await waitFor(() => screen.getByTestId("dashboard-board-updated-at"));
  });
});

describe("embedded form submit row", () => {
  test("sits left under the fields without a divider", () => {
    const { Form } = defaultPrimitives;
    render(
      <EmbeddedFormProvider>
        <Form onSubmit={() => {}} testId="f" actions={<button type="submit">Send</button>}>
          <span>field</span>
        </Form>
      </EmbeddedFormProvider>,
    );
    const row = screen.getByTestId("f-footer");
    expect(row.className).not.toContain("border-t");
    expect(row.className).not.toContain("justify-end");
  });
});

const embeddedEntityList: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
  description: "tasks.list.description",
};

const embeddedProjectionList: ProjectionListScreenDefinition = {
  id: "task-list",
  type: "projectionList",
  query: "sites:query:task:list",
  columns: [{ field: "title", label: "Title" }],
  description: "tasks.list.description",
};

describe("embedded list description", () => {
  test.each([
    ["entityList", embeddedEntityList],
    ["projectionList", embeddedProjectionList],
  ] as const)(
    "%s: appears once, in the panel head, not again in the list toolbar",
    async (_type, list) => {
      const board = dashboardWith([
        { kind: "screen", id: "tasks", screen: "task-list", chromeless: true },
      ]);
      const schema: FeatureSchema = {
        featureName: "sites",
        entities: { task: taskEntity },
        screens: [list, board],
      };
      const query: MockQueryHandler = () => ({
        isSuccess: true,
        data: { rows: [{ id: "r1", title: "Alpha" }], nextCursor: null },
      });
      render(
        <BrowserNav>
          <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
            <AppFeaturesProvider features={[schema]}>
              <DashboardBodyProvider value={WebDashboardBody}>
                <KumikoScreen
                  schema={schema}
                  qn="sites:screen:board"
                  translate={(key) => (key === "tasks.list.description" ? "Open tasks" : key)}
                />
              </DashboardBodyProvider>
            </AppFeaturesProvider>
          </DispatcherProvider>
        </BrowserNav>,
      );
      await waitFor(() => screen.getByText("Alpha"));
      expect(screen.getAllByText("Open tasks")).toHaveLength(1);
      expect(screen.getByTestId("dashboard-panel-tasks-description").textContent).toBe(
        "Open tasks",
      );
      // No search, facets or actions here, so the description was the only reason for a toolbar and
      // none is rendered; the embedded px-0 inset is covered in data-table-description-order.test.tsx.
      expect(screen.queryByTestId(/(^render-list-toolbar$)|(-toolbar$)/)).toBeNull();
    },
  );
});
