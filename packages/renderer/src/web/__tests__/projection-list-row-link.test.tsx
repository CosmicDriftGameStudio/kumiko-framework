// projectionList rowLink: a click anywhere on a row opens the screen the row names.
import { describe, expect, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { FeatureSchema, NavApi } from "../../index.ts";
import { AppFeaturesProvider, DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const listScreen: ProjectionListScreenDefinition = {
  id: "deadline-list",
  type: "projectionList",
  query: "tasks:query:deadline:overview",
  columns: ["title"],
  rowLink: { screenField: "target", paramsField: "targetParams" },
};

const schema: FeatureSchema = {
  featureName: "tasks",
  entities: {},
  screens: [
    listScreen,
    { id: "task-form", type: "entityEdit", entity: "task", layout: { sections: [] } },
  ],
};

const rows = [
  {
    id: "r1",
    title: "Pay rent",
    target: "tasks:screen:task-form",
    targetParams: { entityId: "t1" },
  },
  { id: "r2", title: "Nothing to open" },
];

function renderList(onRowClick?: (rowId: string) => void): unknown[] {
  const navigations: unknown[] = [];
  const nav: NavApi = {
    route: undefined,
    navigate: (target) => {
      navigations.push(target);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  render(
    <AppFeaturesProvider features={[schema]}>
      <NavProvider value={nav}>
        <DispatcherProvider
          dispatcher={createMockDispatcher({
            query: async () => ({ isSuccess: true, data: { rows, nextCursor: null } }),
          })}
        >
          <KumikoScreen
            schema={schema}
            qn="tasks:screen:deadline-list"
            {...(onRowClick !== undefined && { onRowClick: (row) => onRowClick(row.id) })}
          />
        </DispatcherProvider>
      </NavProvider>
    </AppFeaturesProvider>,
  );
  return navigations;
}

describe("projectionList rowLink", () => {
  test("a click on the row opens the screen and record the row names", async () => {
    const navigations = renderList();
    await waitFor(() => screen.getByTestId("row-r1"));
    await userEvent.click(screen.getByTestId("row-r1"));
    expect(navigations).toEqual([{ screenId: "task-form", entityId: "t1" }]);
  });

  test("a row that names no screen does nothing", async () => {
    const navigations = renderList();
    await waitFor(() => screen.getByTestId("row-r2"));
    await userEvent.click(screen.getByTestId("row-r2"));
    expect(navigations).toEqual([]);
  });

  test("beats the app-wide row click handler", async () => {
    const appWideClicks: string[] = [];
    const navigations = renderList((rowId) => appWideClicks.push(rowId));
    await waitFor(() => screen.getByTestId("row-r1"));
    await userEvent.click(screen.getByTestId("row-r1"));
    expect(navigations).toHaveLength(1);
    expect(appWideClicks).toEqual([]);
  });
});
