// projectionList rowLink on the phone: a tap anywhere on a row opens the screen the row names.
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
import {
  cleanup,
  createMockDispatcher,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { mockNativeStack } from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

mockNativeStack();
await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { ScreenEntry } = await import("../native-screen-entry.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");

afterEach(cleanup);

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

function renderList(): unknown[] {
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
                <ScreenEntry app={{ features: [schema] }} route={{ screenId: "deadline-list" }} />
              </GapBoardContext>
            </DispatcherProvider>
          </NavProvider>
        </AppFeaturesProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  return navigations;
}

describe("native projectionList rowLink", () => {
  test("a tap on the row opens the screen and record the row names", async () => {
    const navigations = renderList();
    await userEvent.click(await screen.findByText("Pay rent"));
    expect(navigations).toEqual([{ screenId: "task-form", entityId: "t1" }]);
  });

  test("a tap on a row that names no screen does nothing", async () => {
    const navigations = renderList();
    await waitFor(() => screen.getByText("Nothing to open"));
    await userEvent.click(screen.getByText("Nothing to open"));
    expect(navigations).toEqual([]);
  });
});
