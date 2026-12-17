// A list action marked `rowClick` on the phone: the tap goes straight to its detail page.
import { afterEach, describe, expect, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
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

const listOpening = (target: string): ProjectionListScreenDefinition => ({
  id: "task-list",
  type: "projectionList",
  query: "tasks:query:task:overview",
  columns: ["title"],
  rowActions: [
    {
      kind: "navigate",
      id: "open",
      label: "Open file",
      screen: target,
      entityId: "id",
      rowClick: true,
    },
    { kind: "navigate", id: "edit", label: "Edit", screen: "task-form", entityId: "id" },
  ],
});

const schemaWith = (listScreen: ProjectionListScreenDefinition): FeatureSchema => ({
  featureName: "tasks",
  entities: {},
  screens: [
    listScreen,
    {
      id: "task-file",
      type: "projectionDetail",
      query: "tasks:query:task:detail",
      layout: { sections: [] },
    },
    { id: "task-form", type: "entityEdit", entity: "task", layout: { sections: [] } },
  ],
});

const rows = [{ id: "t1", title: "Pay rent" }];

function renderList(target: string) {
  const schema = schemaWith(listOpening(target));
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

describe("native list rowClick action", () => {
  test("a tap opens the detail page the action names, without a page drawn from the row", async () => {
    const { navigations, drawnPages } = renderList("task-file");
    await userEvent.click(await screen.findByText("Pay rent"));
    expect(navigations).toMatchObject([{ screenId: "task-file", entityId: "t1" }]);
    expect(drawnPages).toEqual([]);
  });

  test("a form behind the row stays an action of the page drawn from the row", async () => {
    const { navigations, drawnPages } = renderList("task-form");
    await userEvent.click(await screen.findByText("Pay rent"));
    expect(navigations).toEqual([]);
    expect(drawnPages).toEqual(["Pay rent"]);
  });
});
