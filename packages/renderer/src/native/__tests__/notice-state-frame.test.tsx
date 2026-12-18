import { afterEach, describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ProjectionDetailScreenDefinition,
  TextFieldDef,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement, ReactNode } from "react";
import { ScreenStateFrameContext } from "../../app/screen-state-frame.tsx";
import type { QueryResult } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
  kumikoDefaultTranslations,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
} from "../../index.ts";
import { InsideDrawerProvider } from "../../inside-drawer.ts";
import { cleanup, createMockDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeProjectionDetail } = await import("../projection-detail.tsx");
const { NativeScreenStateFrame } = await import("../screen-state-frame.tsx");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");

afterEach(cleanup);

const editForm: ActionFormScreenDefinition = {
  id: "rename-form",
  type: "actionForm",
  handler: "shop:write:rename",
  fields: { name: { type: "text", required: true } as TextFieldDef },
  layout: { sections: [{ fields: ["name"] }] },
  load: { query: "shop:query:product:detail", singleton: true },
};

const detail: ProjectionDetailScreenDefinition = {
  id: "product-detail",
  type: "projectionDetail",
  query: "shop:query:product:detail",
  idParam: "id",
  header: { title: "name" },
  layout: {
    sections: [
      {
        id: "orders",
        kind: "relatedList",
        title: "Orders",
        query: "shop:query:order:list",
        columns: ["name"],
      },
    ],
  },
};

const schema: FeatureSchema = {
  featureName: "shop",
  entities: {},
  screens: [editForm, detail],
};

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

const FAILED: QueryResult<unknown> = {
  isSuccess: false,
  error: { code: "boom", httpStatus: 500, i18nKey: "errors.internal", message: "boom" },
};

function page(
  answer: QueryResult<unknown>,
  content: ReactNode,
  options: { readonly inDrawer?: boolean } = {},
): ReactElement {
  const dispatcher = createMockDispatcher({ query: async () => answer });
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={createNativePrimitives()}>
        <AppFeaturesProvider features={[schema]}>
          <NavProvider value={nav}>
            <DispatcherProvider dispatcher={dispatcher}>
              <StaleNoticeProvider>
                <ScreenStateFrameContext value={NativeScreenStateFrame}>
                  <InsideDrawerProvider value={options.inDrawer === true}>
                    {content}
                  </InsideDrawerProvider>
                </ScreenStateFrameContext>
              </StaleNoticeProvider>
            </DispatcherProvider>
          </NavProvider>
        </AppFeaturesProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

const formScreen = <KumikoScreen schema={schema} qn="shop:screen:rename-form" />;

describe("a native screen that shows only a notice", () => {
  test("an action form whose load query failed stands in a scroll area of its own", async () => {
    render(page(FAILED, formScreen));

    const notice = await screen.findByTestId("kumiko-screen-error");
    expect(screen.getByTestId("screen-state-frame").contains(notice)).toBe(true);
  });

  test("inside a drawer the same notice adds no second scroll area", async () => {
    render(page(FAILED, formScreen, { inDrawer: true }));

    await screen.findByTestId("kumiko-screen-error");
    expect(screen.queryByTestId("screen-state-frame")).toBeNull();
  });

  test("a related-list page whose record failed to load stands in a scroll area of its own", async () => {
    render(
      page(
        FAILED,
        <NativeProjectionDetail
          schema={schema}
          screen={detail}
          entityId="p-1"
          sectionId="orders"
        />,
      ),
    );

    const notice = await screen.findByTestId("kumiko-screen-error");
    expect(screen.getByTestId("screen-state-frame").contains(notice)).toBe(true);
  });
});
