import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import { act, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Alert, Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeInput } = await import("../input.tsx");
const { SearchResults } = await import("../home-search.tsx");
const { HomeSearchPage } = await import("../home-search-page.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
function useOs(os: "android" | "ios"): void {
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });
}

const TEMPLATE_COLUMNS: readonly ListColumnSpec[] = [
  { field: "key" },
  {
    field: "title",
    cardTitle: true,
    renderer: { format: "i18nText", field: "titleKey", fallbackField: "titleFallback" },
  },
];

function templateHit(
  row: Readonly<Record<string, unknown>>,
): Parameters<typeof SearchResults>[0]["hits"] {
  return [
    {
      target: {
        entry: {
          qualifiedName: "document-designer:screen:templates",
          label: "Templates",
          screen: "document-designer:screen:templates",
          icon: undefined,
          badge: undefined,
          home: false,
        },
        query: "q",
        basePayload: {},
        searchable: true,
        columns: TEMPLATE_COLUMNS,
        entityName: undefined,
        creates: [],
      },
      rows: [row],
    },
  ];
}

describe("search hits use the text the list row shows", () => {
  test("a translatable title shows its text, not the technical key", () => {
    render(
      <SearchResults
        hits={templateHit({
          id: "t1",
          key: "invoice-de",
          titleKey: "kumiko.list.no-entries",
          titleFallback: "Fallback",
        })}
        features={[]}
        onOpen={() => {}}
      />,
    );
    screen.getByText("No entries. · invoice-de");
    expect(screen.queryByText(/kumiko\.list\.no-entries/)).toBeNull();
  });

  test("an untranslated key falls back to the row's fallback field", () => {
    render(
      <SearchResults
        hits={templateHit({
          id: "t2",
          key: "custom",
          titleKey: "app.unknown.key",
          titleFallback: "Own template",
        })}
        features={[]}
        onOpen={() => {}}
      />,
    );
    screen.getByText("Own template · custom");
  });
});

// Same cast as the list view-model tests: fixtures skip the full FieldDefinition union.
const CONTRACT_FEATURE = {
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
  screens: [
    {
      id: "by-price",
      type: "entityList",
      entity: "contract",
      columns: [
        { field: "active", label: "Active" },
        { field: "price", label: "Price" },
      ],
    },
    {
      id: "by-status",
      type: "entityList",
      entity: "contract",
      columns: [{ field: "status", label: "Status" }],
    },
  ],
} as unknown as FeatureSchema;

function contractHit(
  screenId: string,
  columns: readonly ListColumnSpec[],
  row: Readonly<Record<string, unknown>>,
): Parameters<typeof SearchResults>[0]["hits"] {
  const [hit] = templateHit(row);
  if (hit === undefined) throw new Error("fixture");
  return [
    {
      ...hit,
      target: {
        ...hit.target,
        entry: {
          ...hit.target.entry,
          qualifiedName: `contracts:screen:${screenId}`,
          screen: `contracts:screen:${screenId}`,
        },
        columns,
        entityName: "contract",
      },
    },
  ];
}

describe("search hits of a typed list read like its rows", () => {
  test("booleans and money use the list's labels and formats, not raw values", () => {
    const columns =
      CONTRACT_FEATURE.screens[0]?.type === "entityList" ? CONTRACT_FEATURE.screens[0].columns : [];
    render(
      <SearchResults
        hits={contractHit("by-price", columns, {
          id: "c1",
          active: true,
          price: { amount: 85000, currency: "EUR" },
        })}
        features={[CONTRACT_FEATURE]}
        onOpen={() => {}}
      />,
    );
    const hit = screen.getByTestId("search-hit-contracts:screen:by-price-c1").textContent ?? "";
    expect(hit).toContain("Active: Yes");
    expect(hit).toContain("850");
    expect(hit).not.toContain("[object Object]");
  });

  test("a select shows its option text, not the stored value", () => {
    const columns =
      CONTRACT_FEATURE.screens[1]?.type === "entityList" ? CONTRACT_FEATURE.screens[1].columns : [];
    render(
      <SearchResults
        hits={contractHit("by-status", columns, { id: "c2", status: "open" })}
        features={[CONTRACT_FEATURE]}
        onOpen={() => {}}
      />,
    );
    const hit = screen.getByTestId("search-hit-contracts:screen:by-status-c2").textContent ?? "";
    expect(hit).toContain("Open");
    expect(hit).not.toContain("open");
  });

  test("without a schema only strings and numbers are shown", () => {
    render(
      <SearchResults
        hits={contractHit("by-price", ["active", "price"], {
          id: "c3",
          active: true,
          price: { amount: 1, currency: "EUR" },
        })}
        features={[]}
        onOpen={() => {}}
      />,
    );
    const hit = screen.getByTestId("search-hit-contracts:screen:by-price-c3").textContent ?? "";
    expect(hit).toContain("c3");
    expect(hit).not.toContain("Yes");
    expect(hit).not.toContain("[object Object]");
  });
});

describe("a search without hits on Android", () => {
  useOs("android");

  test("the full-page search adds a muted hint under the message", async () => {
    render(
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
    await userEvent.setup().type(screen.getByRole("searchbox"), "zzz");
    await waitFor(() => screen.getByText("No results for “zzz”"));
    expect(screen.getByTestId("home-search-empty-hint").textContent).toBe(
      "Check the spelling or try another term.",
    );
  });

  test("a list search shows the hint as the empty state's description", () => {
    render(
      <ScreenTitleContext value="Vorfälle">
        <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
          <NativeDataTable
            columns={LEASE_COLUMNS}
            rows={[]}
            toolbarTitle="Vorfälle"
            toolbarStart={
              <NativeInput
                kind="text"
                id="s"
                name="s"
                value="zzz"
                onChange={() => {}}
                placeholder=""
              />
            }
          />
        </ScreenHeaderContext>
      </ScreenTitleContext>,
    );
    screen.getByText("Check the spelling or try another term.");
  });
});

describe("a list search without hits on iOS", () => {
  useOs("ios");

  test("stays with the message alone", () => {
    render(
      <ScreenTitleContext value="Vorfälle">
        <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
          <NativeDataTable
            columns={LEASE_COLUMNS}
            rows={[]}
            toolbarTitle="Vorfälle"
            toolbarStart={
              <NativeInput
                kind="text"
                id="s"
                name="s"
                value="zzz"
                onChange={() => {}}
                placeholder=""
              />
            }
          />
        </ScreenHeaderContext>
      </ScreenTitleContext>,
    );
    expect(screen.queryByText("Check the spelling or try another term.")).toBeNull();
  });
});

const PRESS_HOLD_MS = 550;

async function longPress(testId: string): Promise<void> {
  const target = screen.getByTestId(testId);
  fireEvent.mouseDown(target);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, PRESS_HOLD_MS));
  });
  fireEvent.mouseUp(target);
}

function deletableList(): DataTableProps {
  return {
    columns: LEASE_COLUMNS,
    rows: LEASE_ROWS.slice(0, 3),
    rowActions: [{ id: "delete", label: "Löschen", style: "danger", onTrigger: mock(() => {}) }],
  };
}

describe("the delete question after a multi-selection on Android", () => {
  useOs("android");

  test("one selected entry is asked by name", async () => {
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    render(<NativeDataTable {...deletableList()} />);
    await longPress("row-l1-open");
    fireEvent.click(screen.getByTestId("selection-delete"));
    const [title, message] = alert.mock.calls[0] ?? [];
    expect(title).toBe("Delete “Anna Becker”?");
    expect(message).toBe("This entry will be permanently deleted.");
    alert.mockRestore();
  });

  test("one selected entry without a name falls back to the count form", async () => {
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    const props = deletableList();
    render(
      <NativeDataTable
        {...props}
        rows={props.rows.map((row) => ({ ...row, values: { ...row.values, tenant: "" } }))}
      />,
    );
    await longPress("row-l1-open");
    fireEvent.click(screen.getByTestId("selection-delete"));
    const [title] = alert.mock.calls[0] ?? [];
    expect(title).toBe("Delete 1 entry?");
    alert.mockRestore();
  });

  test("several selected entries keep the count form", async () => {
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    render(<NativeDataTable {...deletableList()} />);
    await longPress("row-l1-open");
    fireEvent.click(screen.getByTestId("row-l2-open"));
    fireEvent.click(screen.getByTestId("selection-delete"));
    const [title, message] = alert.mock.calls[0] ?? [];
    expect(title).toBe("Delete 2 entries?");
    expect(message).toBe("The selection will be permanently deleted.");
    alert.mockRestore();
  });
});
