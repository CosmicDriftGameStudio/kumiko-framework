// A list action marked `rowClick` on the phone: the tap goes straight to its detail page.
import { afterEach, describe, expect, test } from "bun:test";
import type {
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
  RowAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
} from "../../index.ts";
import { cleanup, createMockDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockNativeStack } from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

mockNativeStack();
await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { ScreenEntry } = await import("../native-screen-entry.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");

afterEach(cleanup);

const editAction: RowAction = {
  kind: "navigate",
  id: "edit",
  label: "Edit",
  screen: "task-form",
  entityId: "id",
};

const openScreen = (screenId: string): RowAction => ({
  kind: "navigate",
  id: "open",
  label: "Open",
  screen: screenId,
  entityId: "id",
  rowClick: true,
});

const listWith = (rowActions: readonly RowAction[]): ProjectionListScreenDefinition => ({
  id: "task-list",
  type: "projectionList",
  query: "tasks:query:task:overview",
  columns: ["title"],
  rowActions,
});

const entityListWithoutRowClick: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
  rowActions: [editAction],
};

const schemaWith = (
  listScreen: ProjectionListScreenDefinition | EntityListScreenDefinition,
): FeatureSchema => ({
  featureName: "tasks",
  entities: {
    task: { name: "task", fields: { title: { type: "text", allowPlaintext: "is_business_data" } } },
  },
  screens: [
    listScreen,
    {
      id: "task-file",
      type: "projectionDetail",
      detailFor: "task",
      query: "tasks:query:task:detail",
      layout: { sections: [] },
    },
    { id: "task-form", type: "entityEdit", entity: "task", layout: { sections: [] } },
  ],
});

const rows = [{ id: "t1", title: "Pay rent" }];

function renderList(listScreen: ProjectionListScreenDefinition | EntityListScreenDefinition) {
  const schema = schemaWith(listScreen);
  const navigations: unknown[] = [];
  const drawnPages: string[] = [];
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
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={createNativePrimitives()}>
        <AppFeaturesProvider features={[schema]}>
          <NavProvider value={nav}>
            <DispatcherProvider
              dispatcher={createMockDispatcher({
                query: async () => ({ isSuccess: true, data: { rows, nextCursor: null } }),
              })}
            >
              <GapBoardContext value={createGapBoard()}>
                <RowDetailContext value={(detail) => drawnPages.push(detail.title)}>
                  <ScreenEntry app={{ features: [schema] }} route={{ screenId: "task-list" }} />
                </RowDetailContext>
              </GapBoardContext>
            </DispatcherProvider>
          </NavProvider>
        </AppFeaturesProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  return { navigations, drawnPages };
}

async function tapRow(listScreen: ProjectionListScreenDefinition | EntityListScreenDefinition) {
  const result = renderList(listScreen);
  await userEvent.click(await screen.findByText("Pay rent"));
  return result;
}

describe("native list row tap", () => {
  test("a rowClick action naming a detail screen opens that page, not one drawn from the row", async () => {
    const { navigations, drawnPages } = await tapRow(
      listWith([openScreen("task-file"), editAction]),
    );
    expect(navigations).toMatchObject([{ screenId: "task-file", entityId: "t1" }]);
    expect(drawnPages).toEqual([]);
  });

  test("a rowClick action naming an entity opens the detail page of that entity", async () => {
    const open: RowAction = {
      kind: "navigate",
      id: "open",
      label: "Open",
      entity: "task",
      entityId: "id",
      rowClick: true,
    };
    const { navigations, drawnPages } = await tapRow(listWith([open, editAction]));
    expect(navigations).toMatchObject([{ entity: "task", id: "t1" }]);
    expect(drawnPages).toEqual([]);
  });

  test("an entityList without a rowClick action opens the detail page of its entity", async () => {
    const { navigations, drawnPages } = await tapRow(entityListWithoutRowClick);
    expect(navigations).toMatchObject([{ entity: "task", id: "t1" }]);
    expect(drawnPages).toEqual([]);
  });

  test("a rowClick action naming a form stays an action of the page drawn from the row", async () => {
    const { navigations, drawnPages } = await tapRow(
      listWith([openScreen("task-form"), editAction]),
    );
    expect(navigations).toEqual([]);
    expect(drawnPages).toEqual(["Pay rent"]);
  });

  test("a rowClick drawer stays an action of the page drawn from the row", async () => {
    const drawer: RowAction = {
      kind: "drawer",
      id: "peek",
      label: "Peek",
      screen: "task-file",
      rowClick: true,
    };
    const { navigations, drawnPages } = await tapRow(listWith([drawer, editAction]));
    expect(navigations).toEqual([]);
    expect(drawnPages).toEqual(["Pay rent"]);
  });
});
