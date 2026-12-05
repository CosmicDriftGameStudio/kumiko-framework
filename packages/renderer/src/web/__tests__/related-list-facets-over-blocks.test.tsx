// relatedList: facets above text blocks, showHeader false, facet allLabel — with the real DataTable.

import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EditRelatedListSectionViewModel } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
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

const bundles = {
  en: { "orders.filter.everything": "Everything", "kumiko.list.filter.all": "All" },
};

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

const langFacet = {
  field: "lang",
  type: "select",
  label: "Language",
  display: "chips",
  options: [
    { value: "de", label: "DE" },
    { value: "en", label: "EN" },
  ],
} as const;

const baseSection: EditRelatedListSectionViewModel = {
  kind: "relatedList",
  title: "Hints",
  query: "orders:query:hints:list",
  columns: [{ field: "name" }],
};

function renderSection(
  section: EditRelatedListSectionViewModel,
  rows: readonly Record<string, unknown>[],
  payloads: unknown[] = [],
  framedCard = false,
): void {
  const dispatcher = createMockDispatcher({
    query: async (_type: string, payload: unknown) => {
      payloads.push(payload);
      return { isSuccess: true, data: { rows, nextCursor: null } };
    },
    write: async () => ({ isSuccess: true, data: null }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  render(
    <TokensProvider value={tokens}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[bundles]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <NavProvider value={nav}>
            <LiveEventsProvider value={liveEvents}>
              <DispatcherProvider dispatcher={dispatcher}>
                <RelatedListSection
                  section={section}
                  parentId="o1"
                  record={{ id: "o1" }}
                  featureName="orders"
                  {...(framedCard && { framedCard: true })}
                />
              </DispatcherProvider>
            </LiveEventsProvider>
          </NavProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>,
  );
}

describe("relatedList facets over text blocks", () => {
  const blocks: EditRelatedListSectionViewModel = {
    ...baseSection,
    display: "textBlocks",
    titleField: "name",
    valueField: "body",
    facets: [langFacet],
  };

  test("the chips sit above the blocks and a click sends the filter", async () => {
    const payloads: unknown[] = [];
    renderSection(blocks, [{ id: "a", name: "Hint", body: "Look behind the door" }], payloads);

    await screen.findByTestId("related-text-blocks-value-a");
    await userEvent.click(screen.getByRole("button", { name: "EN" }));

    await waitFor(() =>
      expect(JSON.stringify(payloads[payloads.length - 1])).toContain('"value":["en"]'),
    );
    expect(screen.queryByRole("button", { name: "All" })).not.toBeNull();
  });

  test("an empty result still shows the chips next to the empty state", async () => {
    renderSection(blocks, []);

    await screen.findByRole("button", { name: "EN" });
    expect(screen.queryByTestId("related-text-blocks-value-a")).toBeNull();
  });

  test("in a framed card the chips sit inside the padded body and the blocks add no own inset", async () => {
    renderSection(blocks, [{ id: "a", name: "Hint", body: "Look behind the door" }], [], true);

    const chip = await screen.findByRole("button", { name: "EN" });
    expect(chip.closest('[class*="px-[var(--card-padding)]"]')).not.toBeNull();
    expect(screen.getByTestId("related-text-blocks").classList.contains("p-4")).toBe(false);
  });

  test("outside a framed card the blocks keep their own inset", async () => {
    renderSection(blocks, [{ id: "a", name: "Hint", body: "Look behind the door" }]);

    await screen.findByTestId("related-text-blocks-value-a");
    expect(screen.getByTestId("related-text-blocks").classList.contains("p-4")).toBe(true);
  });
});

describe("relatedList showHeader", () => {
  test("false draws the table without its header row", async () => {
    renderSection({ ...baseSection, showHeader: false }, [{ id: "a", name: "Hint" }]);
    await screen.findByText("Hint");
    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
  });

  test("by default the header row is drawn", async () => {
    renderSection(baseSection, [{ id: "a", name: "Hint" }]);
    await screen.findByText("Hint");
    expect(screen.queryAllByRole("columnheader").length).toBeGreaterThan(0);
  });
});

describe("facet allLabel", () => {
  test("without allLabel the chip shows the translated default, not the raw key", async () => {
    renderSection({ ...baseSection, facets: [langFacet] }, [{ id: "a", name: "Hint" }]);
    await screen.findByRole("button", { name: "All" });
    expect(screen.queryByText("kumiko.list.filter.all")).toBeNull();
  });

  test("replaces the default All chip text with the translated key", async () => {
    renderSection(
      { ...baseSection, facets: [{ ...langFacet, allLabel: "orders.filter.everything" }] },
      [{ id: "a", name: "Hint" }],
    );
    await screen.findByRole("button", { name: "Everything" });
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
  });

  test("false draws no All chip, the default filter applies and a click on the chosen chip keeps it", async () => {
    const payloads: unknown[] = [];
    renderSection(
      {
        ...baseSection,
        facets: [{ ...langFacet, allLabel: false }],
        defaultFilters: { lang: ["de"] },
      },
      [{ id: "a", name: "Hint" }],
      payloads,
    );
    const de = await screen.findByRole("button", { name: "DE" });
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
    expect(de.getAttribute("aria-pressed")).toBe("true");
    expect(JSON.stringify(payloads[0])).toContain('"value":["de"]');

    await userEvent.click(de);
    expect(screen.getByRole("button", { name: "DE" }).getAttribute("aria-pressed")).toBe("true");
  });
});
