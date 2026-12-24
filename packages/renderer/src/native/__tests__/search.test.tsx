import { describe, expect, test } from "bun:test";
import type { ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { searchHintOf } from "../header-spec.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { renderAsScreen } from "./_list-stage.tsx";
import { onPlatform, renderNative, setPlatform } from "./native-test-utils.tsx";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 34 });

const { NativeInput } = await import("../input.tsx");
const { SearchResults } = await import("../home-search.tsx");
const { HomeSearchPage } = await import("../home-search-page.tsx");
const { useSearchCapsuleInset } = await import("../search-capsule-inset.ts");
const { COLORS } = await import("../palette.ts");

type Target = ComponentProps<typeof SearchResults>["hits"][number]["target"];

/** The text of the one hit `row` on a list with these columns. */
function hitText(
  row: Readonly<Record<string, unknown>>,
  columns: readonly ListColumnSpec[],
  { entityName, features = [] }: { entityName?: string; features?: FeatureSchema[] } = {},
): string {
  const target: Target = {
    entry: {
      qualifiedName: "contracts:screen:list",
      label: "Contracts",
      screen: "contracts:screen:list",
      icon: undefined,
      badge: undefined,
      home: false,
    },
    query: "q",
    basePayload: {},
    searchable: true,
    columns,
    entityName,
    creates: [],
  };
  const hits = [{ target, rows: [{ id: "c1", ...row }] }];
  renderNative(<SearchResults hits={hits} features={features} onOpen={() => {}} />);
  return screen.getByTestId("search-hit-contracts:screen:list-c1").textContent ?? "";
}

describe("a search hit reads like the row of its list", () => {
  const titleColumns: ListColumnSpec[] = [
    { field: "key" },
    {
      field: "title",
      cardTitle: true,
      renderer: { format: "i18nText", field: "titleKey", fallbackField: "titleFallback" },
    },
  ];
  test.each([
    ["a translatable title shows its text", "kumiko.list.no-entries", "No entries. · invoice-de"],
    ["an untranslated key shows the fallback field", "app.unknown.key", "Fallback · invoice-de"],
  ])("%s, not the technical key", (_name, titleKey, text) => {
    const hit = hitText({ key: "invoice-de", titleKey, titleFallback: "Fallback" }, titleColumns);
    screen.getByText(text);
    expect(hit).not.toContain(titleKey);
  });

  const columns = [
    { field: "active", label: "Active" },
    { field: "price", label: "Price" },
    { field: "status", label: "Status" },
  ];
  // Same cast as the list view-model tests: fixtures skip the full FieldDefinition union.
  const contracts = {
    featureName: "contracts",
    entities: {
      contract: {
        name: "contract",
        fields: {
          active: { type: "boolean" },
          price: { type: "money" },
          status: { type: "select", options: ["open", "closed"] },
        },
      },
    },
    screens: [{ id: "list", type: "entityList", entity: "contract", columns }],
  } as unknown as FeatureSchema;

  const list = { entityName: "contract", features: [contracts] };

  test("booleans and money use the list's formats", () => {
    const row = { active: true, price: { amount: 85000, currency: "EUR" } };
    const hit = hitText(row, columns, list);
    expect(hit).toContain("Active: Yes");
    expect(hit).toContain("850");
    expect(hit).not.toContain("[object Object]");
  });

  test("a select shows its option text, not the stored value", () => {
    const hit = hitText({ status: "open" }, columns.slice(2), list);
    expect(hit).toContain("Open");
    expect(hit).not.toContain("open");
  });

  test("without a schema only strings and numbers are shown", () => {
    const row = { active: true, price: { amount: 1, currency: "EUR" } };
    const hit = hitText(row, ["active", "price"], { entityName: "contract" });
    expect(hit).toContain("c1");
    expect(hit).not.toContain("Yes");
    expect(hit).not.toContain("[object Object]");
  });
});

describe("a search without hits", () => {
  const HINT = "Check the spelling or try another term.";
  const renderEmptyListSearch = () =>
    renderAsScreen({
      rows: [],
      toolbarStart: (
        <NativeInput kind="text" id="s" name="s" value="zzz" onChange={() => {}} placeholder="" />
      ),
    });

  describe("on Android", () => {
    onPlatform("android");

    test("the full-page search adds a muted hint under the message", async () => {
      renderNative(
        <HomeSearchPage
          open
          onClose={() => {}}
          nodes={[]}
          features={[]}
          lists={[]}
          targets={new Map()}
          hiddenQualifiedName={undefined}
          openTarget={() => {}}
        />,
      );
      await userEvent.type(screen.getByRole("searchbox"), "zzz");
      await screen.findByText("No results for “zzz”");
      expect(screen.getByTestId("home-search-empty-hint").textContent).toBe(HINT);
    });

    test("a list search shows the hint as the empty state's description", () => {
      renderEmptyListSearch();
      screen.getByText(HINT);
    });
  });

  describe("on iOS", () => {
    onPlatform("ios");

    test("a list search stays with the message alone", () => {
      renderEmptyListSearch();
      expect(screen.queryByText(HINT)).toBeNull();
    });
  });
});

function Inset({ hasSearch }: { readonly hasSearch: boolean }): ReactNode {
  return <span data-testid="inset">{useSearchCapsuleInset(hasSearch)}</span>;
}

describe("the room below a page for the floating search capsule", () => {
  onPlatform("ios");

  // The scroll view adds the safe area itself, so it is not part of the height.
  test.each([
    ["the iPhone system look with a search", "ios", false, true, "64"],
    ["no search", "ios", false, false, "0"],
    ["the brand look", "ios", true, true, "0"],
    ["Android", "android", false, true, "0"],
  ])("%s", (_name, os, brandLook, hasSearch, height) => {
    setPlatform(os);
    renderNative(<Inset hasSearch={hasSearch} />, { theme: { ...COLORS, brandLook } });
    expect(screen.getByTestId("inset").textContent).toBe(height);
  });
});

describe("searchHintOf", () => {
  test.each([
    ["Search...", "Search"],
    ["Suchen…", "Suchen"],
    ["Suchen.…", "Suchen"],
    ["Suchen.…. ", "Suchen.…. "],
    ["Find a.b", "Find a.b"],
    ["Find a.b c", "Find a.b c"],
    ["", ""],
    ["...", ""],
  ])("%p becomes %p: only trailing dots go", (text, hint) => {
    expect(searchHintOf(text)).toBe(hint);
  });

  test("handles long dot runs in linear time", () => {
    const dots = `${".".repeat(200_000)}x`;
    expect(searchHintOf(dots)).toBe(dots);
  });
});
