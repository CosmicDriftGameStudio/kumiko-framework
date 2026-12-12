import { afterEach, describe, expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  UserRolesProvider,
} from "../../index.ts";
import {
  cleanup,
  createMockDispatcher,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";

function _PassthroughProvider({ children }: { children?: ReactNode }): ReactNode {
  return children;
}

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

const gatedScreen: ProjectionDetailScreenDefinition = {
  id: "contact-detail",
  type: "projectionDetail",
  query: "contacts:query:contact:detail",
  idParam: "id",
  access: { roles: ["admin"] },
  layout: { sections: [{ title: "Contact", fields: ["email"] }] },
  fieldLabels: { email: "Email" },
};

const schema: FeatureSchema = {
  featureName: "contacts",
  entities: {},
  screens: [gatedScreen],
};

const dispatcher = createMockDispatcher({
  query: async () => ({ isSuccess: true, data: { id: "c-1", email: "ada@example.com" } }),
});

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

function entryFor(roles: readonly string[]): React.ReactElement {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={createNativePrimitives()}>
        <AppFeaturesProvider features={[schema]}>
          <NavProvider value={nav}>
            <DispatcherProvider dispatcher={dispatcher}>
              <UserRolesProvider roles={roles}>
                <GapBoardContext value={createGapBoard()}>
                  <ScreenEntry
                    app={{ features: [schema] }}
                    route={{ screenId: "contact-detail", entityId: "c-1" }}
                  />
                </GapBoardContext>
              </UserRolesProvider>
            </DispatcherProvider>
          </NavProvider>
        </AppFeaturesProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

describe("native screen entry gates", () => {
  test("a user without the role sees the access banner, not the detail page", () => {
    render(entryFor(["viewer"]));
    screen.getByTestId("kumiko-screen-access-denied");
    expect(screen.queryByTestId("projection-detail")).toBeNull();
  });

  test("a user with the role sees the detail page", async () => {
    render(entryFor(["admin"]));
    await waitFor(() => screen.getByTestId("projection-detail-field-email"));
    expect(screen.queryByTestId("kumiko-screen-access-denied")).toBeNull();
  });
});
