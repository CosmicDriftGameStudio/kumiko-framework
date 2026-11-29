import { afterEach, describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EditRelatedListSectionViewModel } from "../../headless/index.ts";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  RelatedListSection,
  TokensProvider,
} from "../../index.ts";
import { defaultPrimitives } from "../primitives/index.tsx";
import { defaultTokens } from "../tokens.ts";
import { createMockDispatcher } from "./test-utils.tsx";

afterEach(cleanup);

const postEntity = {
  fields: { status: { type: "select", options: ["geplant", "gepostet"] } },
} as unknown as EntityDefinition;

const features: readonly FeatureSchema[] = [
  { featureName: "campaigns", entities: { post: postEntity }, screens: [] },
];

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};
const liveEvents: LiveEventSubscriber = () => () => {};
const tokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};

const section: EditRelatedListSectionViewModel = {
  kind: "relatedList",
  title: "Posts",
  query: "campaigns:query:post:list",
  entity: "post",
  columns: [{ field: "status", edit: { handler: "campaigns:write:post:set-status" } }],
};

describe("RelatedListSection cell editor while a write is in flight", () => {
  test("shows the chosen value at once, locks the select, and sends no second write", async () => {
    const writes: unknown[] = [];
    let releaseWrite: (() => void) | undefined;
    let storedStatus = "geplant";
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { rows: [{ id: "p1", status: storedStatus }], nextCursor: null },
      }),
      write: async (_type: string, payload: unknown) => {
        writes.push(payload);
        await new Promise<void>((resolve) => {
          releaseWrite = resolve;
        });
        storedStatus = "gepostet";
        return { isSuccess: true, data: null };
      },
    });
    render(
      <TokensProvider value={tokens}>
        <LocaleProvider
          resolver={createStaticLocaleResolver({ locale: "de" })}
          fallbackBundles={[{ de: {} }]}
        >
          <PrimitivesProvider value={defaultPrimitives}>
            <NavProvider value={nav}>
              <LiveEventsProvider value={liveEvents}>
                <DispatcherProvider dispatcher={dispatcher}>
                  <AppFeaturesProvider features={features}>
                    <RelatedListSection
                      section={section}
                      parentId="c1"
                      record={{ id: "c1" }}
                      featureName="campaigns"
                    />
                  </AppFeaturesProvider>
                </DispatcherProvider>
              </LiveEventsProvider>
            </NavProvider>
          </PrimitivesProvider>
        </LocaleProvider>
      </TokensProvider>,
    );
    const select = (): HTMLSelectElement =>
      within(screen.getByTestId("row-p1")).getByRole("combobox");
    await waitFor(() => expect(select().value).toBe("geplant"));

    fireEvent.change(select(), { target: { value: "gepostet" } });

    await waitFor(() => expect(select().disabled).toBe(true));
    expect(select().value).toBe("gepostet");
    fireEvent.change(select(), { target: { value: "geplant" } });
    expect(writes).toEqual([{ id: "p1", status: "gepostet" }]);

    releaseWrite?.();
    await waitFor(() => expect(select().disabled).toBe(false));
    expect(select().value).toBe("gepostet");
  });
});
