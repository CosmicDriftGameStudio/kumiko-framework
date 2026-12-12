import { afterEach, describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  type NavApi,
  NavProvider,
  type NavRoute,
  PrimitivesProvider,
  UserRolesProvider,
} from "../../index.ts";
import { cleanup, createMockDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";
import type { ScreenParams } from "../navigation.tsx";
import { mockNativeStack } from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

mockNativeStack();
await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { ScreenEntry } = await import("../native-screen-entry.tsx");
const { buildNavApi } = await import("../navigation.tsx");
const { createNavigationBuffer } = await import("../navigation-plan.ts");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");

afterEach(cleanup);

const NOTE_LABEL = "Note for the manager";

const dormantUploadScreen: ActionFormScreenDefinition = {
  id: "quick-upload",
  type: "actionForm",
  dormant: true,
  access: { roles: ["manager"] },
  handler: "shop:write:upload",
  fields: { note: { type: "text" } },
  fieldLabels: { note: NOTE_LABEL },
  layout: { sections: [{ columns: 1, fields: ["note"] }] },
};

const schema: FeatureSchema = {
  featureName: "shop",
  entities: {},
  screens: [dormantUploadScreen],
};

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

async function routeAfterNavigatingTo(target: string): Promise<NavRoute> {
  const executed: NavRoute[] = [];
  const api = buildNavApi(
    [schema],
    { screenId: "home" },
    {
      buffer: createNavigationBuffer<ScreenParams>((buffered) => executed.push(buffered.target)),
      setParams: () => {},
    },
  );
  api.navigate({ screenId: target });
  await Promise.resolve();
  const [route] = executed;
  if (route === undefined) throw new Error("navigation was not executed");
  return route;
}

function entryFor(route: NavRoute, roles: readonly string[]): React.ReactElement {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={createNativePrimitives()}>
        <AppFeaturesProvider features={[schema]}>
          <NavProvider value={nav}>
            <DispatcherProvider dispatcher={createMockDispatcher({})}>
              <UserRolesProvider roles={roles}>
                <GapBoardContext value={createGapBoard()}>
                  <ScreenEntry app={{ features: [schema] }} route={route} />
                </GapBoardContext>
              </UserRolesProvider>
            </DispatcherProvider>
          </NavProvider>
        </AppFeaturesProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

describe("native navigation to a dormant action form", () => {
  test.each([["quick-upload"], ["shop:screen:quick-upload"]])(
    "navigate(%s) renders the form for a role with access",
    async (target) => {
      render(entryFor(await routeAfterNavigatingTo(target), ["manager"]));
      expect(screen.queryByTestId("kumiko-screen-not-found")).toBeNull();
      expect(screen.getAllByText(NOTE_LABEL).length).toBeGreaterThan(0);
    },
  );

  test("a role without access gets the access banner, not the form", async () => {
    render(entryFor(await routeAfterNavigatingTo("shop:screen:quick-upload"), ["viewer"]));
    screen.getByTestId("kumiko-screen-access-denied");
    expect(screen.queryByText(NOTE_LABEL)).toBeNull();
  });
});
