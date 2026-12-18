import { afterEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement } from "react";
import { ScreenStateFrameContext } from "../../app/screen-state-frame.tsx";
import { EmbeddedScreenProvider } from "../../context/embedded-screen-context.tsx";
import type { Dispatcher, DispatcherError, QueryResult } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  kumikoDefaultTranslations,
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
const { NativeScreenStateFrame } = await import("../screen-state-frame.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");

afterEach(cleanup);

const NETWORK_ERROR: DispatcherError = {
  code: "network_error",
  httpStatus: 0,
  i18nKey: "dispatcher.errors.network",
  message: "offline",
};

const projectionScreen: ProjectionListScreenDefinition = {
  id: "deadline-list",
  type: "projectionList",
  query: "tasks:query:deadline:overview",
  columns: ["title"],
};

const entityScreen: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
};

const taskEntity: EntityDefinition = {
  name: "task",
  fields: {
    title: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      maxLength: 50,
      required: false,
      searchable: false,
      sortable: false,
    },
  },
};

const schema = {
  featureName: "tasks",
  entities: { task: taskEntity },
  screens: [projectionScreen, entityScreen],
} as FeatureSchema;

const rows = [{ id: "r1", title: "Pay rent" }];
const answered: QueryResult<unknown> = {
  isSuccess: true,
  data: { rows, nextCursor: null, total: 1 },
};

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

type Network = { answer: QueryResult<unknown>; readonly dispatcher: Dispatcher };

function networkAnswering(answer: QueryResult<unknown>): Network {
  const network: Network = {
    answer,
    dispatcher: createMockDispatcher({ query: async () => network.answer }),
  };
  return network;
}

function listPage(network: Network, screenId: string, show: boolean): ReactElement {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={createNativePrimitives()}>
        <AppFeaturesProvider features={[schema]}>
          <NavProvider value={nav}>
            <DispatcherProvider dispatcher={network.dispatcher} retainedAnswers={5}>
              <ScreenStateFrameContext value={NativeScreenStateFrame}>
                <GapBoardContext value={createGapBoard()}>
                  {show ? <ScreenEntry app={{ features: [schema] }} route={{ screenId }} /> : null}
                </GapBoardContext>
              </ScreenStateFrameContext>
            </DispatcherProvider>
          </NavProvider>
        </AppFeaturesProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

describe.each([
  ["projectionList", "deadline-list"],
  ["entityList", "task-list"],
])("a native %s whose reload fails", (_kind, screenId) => {
  test("the notice leads the scrolling list, above the old rows", async () => {
    const network = networkAnswering(answered);
    const view = render(listPage(network, screenId, true));
    await waitFor(() => screen.getByText("Pay rent"));

    view.rerender(listPage(network, screenId, false));
    network.answer = { isSuccess: false, error: NETWORK_ERROR };
    view.rerender(listPage(network, screenId, true));

    const notice = await screen.findByTestId("kumiko-screen-error");
    const row = screen.getByText("Pay rent");
    const table = screen.getByTestId("render-list-table");
    expect(table.contains(notice)).toBe(true);
    expect(notice.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    screen.getByTestId("kumiko-screen-retry");
  });

  test("without any answer the notice stands in a scroll area of its own", async () => {
    const network = networkAnswering({ isSuccess: false, error: NETWORK_ERROR });
    render(listPage(network, screenId, true));

    const notice = await screen.findByTestId("kumiko-screen-error");
    expect(screen.queryByTestId("render-list-table")).toBeNull();
    expect(screen.getByTestId("screen-state-frame").contains(notice)).toBe(true);
  });

  test("the first loading notice stands in a scroll area, so it starts below the bar", async () => {
    const dispatcher = createMockDispatcher({ query: () => new Promise(() => {}) });
    render(listPage({ answer: answered, dispatcher }, screenId, true));

    const notice = await screen.findByTestId("kumiko-screen-loading");
    expect(screen.getByTestId("screen-state-frame").contains(notice)).toBe(true);
  });

  test("embedded in another page the notice gets no scroll area of its own", async () => {
    const network = networkAnswering({ isSuccess: false, error: NETWORK_ERROR });
    render(<EmbeddedScreenProvider>{listPage(network, screenId, true)}</EmbeddedScreenProvider>);

    await screen.findByTestId("kumiko-screen-error");
    expect(screen.queryByTestId("screen-state-frame")).toBeNull();
  });
});
