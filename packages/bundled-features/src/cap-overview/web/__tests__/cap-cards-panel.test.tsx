import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  type ExtensionSectionProps,
  LocaleProvider,
  NavProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import { createStubNav } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { CapUsageTone, CapUsageWithMeta } from "../../types.ts";
import { CapCardsPanel } from "../cap-cards-panel.tsx";
import { CapOverviewContracts } from "../constants.ts";

type CapsUsageResponse = { readonly rows: readonly CapUsageWithMeta[] };

type QueryState = {
  readonly data: CapsUsageResponse | null;
  readonly loading: boolean;
  readonly error: DispatcherError | null;
};

let queryState: QueryState = { data: { rows: [] }, loading: false, error: null };

const useQuerySpy = mock((_type: string, _params: unknown) => ({
  ...queryState,
  refetch: mock(async () => {}),
}));

const actualRenderer = { ...(await import("@cosmicdrift/kumiko-renderer")) };
mockModuleForFile("@cosmicdrift/kumiko-renderer", actualRenderer, {
  useQuery: useQuerySpy,
});

// The real StatusBadge bakes `tone` into a computed Tailwind class string and
// exposes it nowhere in the DOM — asserting TONE_TO_STATUS through it would
// mean matching class substrings. Surface the prop as data-tone instead.
mockModuleForFile(
  "@cosmicdrift/kumiko-renderer/web",
  await import("@cosmicdrift/kumiko-renderer/web"),
  {
    StatusBadge: ({
      tone,
      children,
    }: {
      readonly tone: string;
      readonly children: ReactNode;
    }): ReactNode => <span data-tone={tone}>{children}</span>,
  },
  {
    restoreOverrides: { useQuery: actualRenderer.useQuery },
  },
);

const navigateSpy = mock((_target: unknown) => {});

const navApi = createStubNav({
  navigate: navigateSpy,
  hrefFor: (target) => ("screenId" in target ? `/${target.screenId}` : "/"),
});

const EN_COPY = {
  en: {
    "cap-overview.cards.remaining": "{amount} left",
    "cap-overview.cards.noneLeft": "None left",
    "cap-overview.cards.viewAll": "View all usage",
  },
};

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[EN_COPY]}
    >
      <NavProvider value={navApi}>
        <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
      </NavProvider>
    </LocaleProvider>
  );
}

function renderPanel(filterParams?: ExtensionSectionProps["filterParams"]): void {
  render(
    <Wrapper>
      <CapCardsPanel
        entityName="cap-overview-dashboard"
        entityId={null}
        filterParams={filterParams}
      />
    </Wrapper>,
  );
}

function setRows(...rows: CapUsageWithMeta[]): void {
  queryState = { data: { rows }, loading: false, error: null };
}

function cardAt(index: number): HTMLElement | undefined {
  return screen.getAllByTestId("cap-card")[index];
}

function capRow(overrides: Partial<CapUsageWithMeta> = {}): CapUsageWithMeta {
  return {
    id: "cap-1",
    label: "cap.label",
    tone: "default",
    percent: 0,
    used: 0,
    limit: 100,
    fraction: 0,
    ...overrides,
  };
}

function nullCapRow(overrides: Partial<CapUsageWithMeta> = {}): CapUsageWithMeta {
  return {
    id: "cap-null",
    label: "cap.label.null",
    tone: "default",
    percent: null,
    used: null,
    limit: 100,
    fraction: 0,
    ...overrides,
  };
}

function unlimitedCapRow(overrides: Partial<CapUsageWithMeta> = {}): CapUsageWithMeta {
  return {
    id: "cap-unlimited",
    label: "cap.label.unlimited",
    tone: "default",
    percent: null,
    used: 165,
    limit: null,
    fraction: 0,
    ...overrides,
  };
}

beforeEach(() => {
  setRows();
  useQuerySpy.mockClear();
  navigateSpy.mockClear();
});

describe("CapCardsPanel", () => {
  test("renders one card per row, with the row's label and used/limit value", () => {
    setRows(
      capRow({ id: "c1", label: "Storage", used: 3, limit: 10 }),
      capRow({ id: "c2", label: "Seats", used: 7, limit: 20 }),
    );

    renderPanel();

    expect(screen.getAllByTestId("cap-card")).toHaveLength(2);
    screen.getByText("Storage");
    screen.getByText("Seats");
    screen.getByText("3 / 10");
    screen.getByText("7 / 20");
  });

  test("shows the translated sub-label with its params under the card", () => {
    setRows(
      capRow({ subLabel: "cap.plan", subLabelParams: { tier: "Pro" } }),
      capRow({ id: "c2", subLabel: "Literal text" }),
    );

    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en-US" })}
        fallbackBundles={[{ en: { ...EN_COPY.en, "cap.plan": "Plan {tier}" } }]}
      >
        <NavProvider value={navApi}>
          <PrimitivesProvider value={defaultPrimitives}>
            <CapCardsPanel entityName="cap-overview-dashboard" entityId={null} />
          </PrimitivesProvider>
        </NavProvider>
      </LocaleProvider>,
    );

    screen.getByText("Plan Pro");
    screen.getByText("Literal text");
  });

  test.each<[CapUsageTone, number, string, string]>([
    ["default", 12, "12%", "muted"],
    ["warn", 80, "80%", "warn"],
    ["danger", 99, "99%", "critical"],
  ])("maps the %s tone to its StatusBadge tone", (tone, percent, badge, statusTone) => {
    setRows(capRow({ tone, percent }));

    renderPanel();

    expect(screen.getByText(badge).getAttribute("data-tone")).toBe(statusTone);
  });

  test("empty rows without loading show the empty state and no cards", () => {
    renderPanel();

    screen.getByTestId("cap-cards-panel-empty");
    expect(screen.queryAllByTestId("cap-card")).toHaveLength(0);
  });

  test("a query error shows the error banner with the message and no cards", () => {
    queryState = {
      data: null,
      loading: false,
      error: {
        code: "internal",
        httpStatus: 500,
        i18nKey: "kumiko.error.internal",
        message: "caps usage failed",
      },
    };

    renderPanel();

    expect(screen.getByTestId("cap-cards-panel-error").textContent).toContain("caps usage failed");
    expect(screen.queryAllByTestId("cap-card")).toHaveLength(0);
  });

  test("capKeys in filterParams limits the cards in query order and stays out of the query payload", () => {
    setRows(
      capRow({ id: "users", label: "Seats", used: 1, limit: 5 }),
      capRow({ id: "apps", label: "Apps", used: 2, limit: 3 }),
    );

    renderPanel({ capKeys: ["apps", 7, "missing"], tenantId: "t-1" });

    expect(screen.getAllByTestId("cap-card")).toHaveLength(1);
    expect(cardAt(0)?.textContent).toContain("Apps");
    expect(useQuerySpy).toHaveBeenCalledWith(
      CapOverviewContracts.capsUsage,
      { tenantId: "t-1" },
      { live: true },
    );
  });

  test("a non-array capKeys restricts nothing", () => {
    setRows(capRow({ id: "apps", label: "Apps", used: 2, limit: 3 }));

    renderPanel({ capKeys: "apps" });

    expect(screen.getAllByTestId("cap-card")).toHaveLength(1);
  });

  test("a measured limited cap shows the remaining amount, formatted by unit", () => {
    setRows(
      capRow({ id: "plain", label: "Seats", used: 2, limit: 20 }),
      capRow({ id: "storage", label: "Storage", used: 1024, limit: 5120, unit: "mb" }),
    );

    renderPanel();

    const remaining = screen.getAllByTestId("cap-card-remaining").map((node) => node.textContent);
    expect(remaining).toEqual(["18 left", "4 GB left"]);
  });

  test("a cap at or over its limit shows the none-left text", () => {
    setRows(capRow({ id: "over", label: "Seats", used: 25, limit: 20 }));

    renderPanel();

    expect(screen.getByTestId("cap-card-remaining").textContent).toBe("None left");
  });

  test("unlimited and not-included caps have no remaining line", () => {
    setRows(unlimitedCapRow(), capRow({ id: "none", label: "Mail", used: 0, limit: 0 }));

    renderPanel();

    expect(screen.getAllByTestId("cap-card")).toHaveLength(2);
    expect(screen.queryByTestId("cap-card-remaining")).toBeNull();
  });

  test("capKeys adds a view-all link to the my-caps screen, no capKeys adds none", () => {
    setRows(capRow({ id: "apps", label: "Apps", used: 2, limit: 3 }));

    renderPanel();
    expect(screen.queryByTestId("cap-cards-view-all")).toBeNull();
    cleanup();

    renderPanel({ capKeys: ["apps"] });
    const link = screen.getByTestId("cap-cards-view-all");
    expect(link.getAttribute("href")).toBe("/my-caps");
    expect(link.textContent).toBe("View all usage");
    expect(link.className).toContain("text-primary");
    fireEvent.click(link);
    expect(navigateSpy).toHaveBeenCalledWith({ screenId: "my-caps" });
  });

  test("one limited card holds the view-all link, several cards share one below the grid", () => {
    setRows(
      capRow({ id: "apps", label: "Apps", used: 2, limit: 3 }),
      unlimitedCapRow({ id: "seats" }),
    );
    const cardHoldsLink = () =>
      screen.getByTestId("cap-card").contains(screen.getByTestId("cap-cards-view-all"));

    renderPanel({ capKeys: ["apps"] });
    expect(screen.getAllByTestId("cap-cards-view-all")).toHaveLength(1);
    expect(cardHoldsLink()).toBe(true);
    cleanup();

    renderPanel({ capKeys: ["seats"] });
    expect(cardHoldsLink()).toBe(true);
    cleanup();

    renderPanel({ capKeys: ["apps", "seats"] });
    const links = screen.getAllByTestId("cap-cards-view-all");
    expect(links).toHaveLength(1);
    for (const card of screen.getAllByTestId("cap-card")) {
      expect(card.contains(links[0] ?? null)).toBe(false);
    }
  });

  test("a string tenantId in filterParams is passed through to useQuery", () => {
    renderPanel({ tenantId: "t-42" });

    expect(useQuerySpy).toHaveBeenCalledWith(
      CapOverviewContracts.capsUsage,
      { tenantId: "t-42" },
      { live: true },
    );
  });

  test.each<[string, ExtensionSectionProps["filterParams"]]>([
    ["missing", undefined],
    ["non-string", { tenantId: 123 }],
  ])("a %s tenantId in filterParams omits the tenantId key", (_kind, filterParams) => {
    renderPanel(filterParams);

    const [, queryArgs] = useQuerySpy.mock.calls[0] as [string, Record<string, unknown>];
    expect("tenantId" in queryArgs).toBe(false);
  });

  test("a card with used: null shows the em-dash value and not-measured text, no bar or percent badge", () => {
    setRows(nullCapRow());

    renderPanel();

    expect(screen.getByTestId("cap-card").textContent).toContain("—");
    screen.getByTestId("cap-usage-not-measured");
    expect(screen.queryByTestId("cap-usage-bar")).toBeNull();
    expect(screen.queryByText("null%")).toBeNull();
    expect(screen.queryByText("0%")).toBeNull();
  });

  test("a null-usage card and a measured card in the same panel each render their own state", () => {
    setRows(capRow({ id: "c1", label: "Storage", used: 3, limit: 10 }), nullCapRow());

    renderPanel();

    expect(screen.getAllByTestId("cap-card")).toHaveLength(2);
    screen.getByText("3 / 10");
    screen.getByTestId("cap-usage-not-measured");
    expect(screen.getAllByTestId("cap-usage-bar")).toHaveLength(1);
  });

  test("an unlimited cap (limit: null) shows the raw used count, no denominator, no percent badge, no bar", () => {
    setRows(unlimitedCapRow());

    renderPanel();

    expect(screen.getByTestId("cap-card").textContent).toContain("165");
    for (const absent of ["165 / null", "165 / 0", "null%", "0%"]) {
      expect(screen.queryByText(absent)).toBeNull();
    }
    expect(screen.queryByTestId("cap-usage-bar")).toBeNull();
    expect(screen.getByTestId("cap-card").querySelector(".mt-3")).toBeNull();
  });

  test("a counter-only card (limit hidden by the server) shows only the count next to a normal limited card", () => {
    setRows(
      unlimitedCapRow({ id: "counter", label: "Notes", used: 7 }),
      capRow({ id: "limited", label: "Mail", used: 30, limit: 100, percent: 30 }),
    );

    renderPanel();

    expect(cardAt(0)?.textContent).toContain("7");
    expect(cardAt(0)?.textContent).not.toMatch(/unlimited|\/|%|left|null/i);
    expect(cardAt(0)?.querySelector("[data-testid='cap-usage-bar']")).toBeNull();
    expect(cardAt(1)?.textContent).toContain("30");
    expect(cardAt(1)?.textContent).toContain("100");
  });

  test("a limited card and an unlimited card in the same panel each render their own state", () => {
    setRows(
      capRow({ id: "c1", label: "Storage", used: 3, limit: 10, tone: "default", percent: 30 }),
      unlimitedCapRow({ id: "c2", label: "Api calls" }),
    );

    renderPanel();

    expect(screen.getAllByTestId("cap-card")).toHaveLength(2);
    screen.getByText("3 / 10");
    screen.getByText("30%");
    expect(screen.getAllByTestId("cap-usage-bar")).toHaveLength(1);
    expect(cardAt(1)?.textContent).toContain("165");
    expect(screen.queryByText("165 / null")).toBeNull();
    expect(screen.queryByText("null%")).toBeNull();
  });

  test("loading with empty rows shows the loading text instead of the empty state", () => {
    queryState = { data: null, loading: true, error: null };

    renderPanel();

    screen.getByText("cap-overview.cards.loading");
    expect(screen.queryByTestId("cap-cards-panel-empty")).toBeNull();
  });

  test("limit 0 shows the not-included text, no badge, no bar, also when not measured", () => {
    setRows(
      capRow({ id: "c1", used: 0, limit: 0, percent: 0 }),
      nullCapRow({ id: "c2", limit: 0 }),
    );

    renderPanel();

    for (const card of screen.getAllByTestId("cap-card")) {
      expect(card.textContent).toContain("cap-overview.notIncluded");
    }
    expect(screen.queryByTestId("cap-usage-bar")).toBeNull();
    expect(screen.queryByTestId("cap-usage-not-measured")).toBeNull();
    expect(screen.queryByText("0%")).toBeNull();
  });

  test("limit 0 with usage above zero keeps the overage visible", () => {
    setRows(capRow({ id: "c1", used: 5, limit: 0, percent: 0 }));

    renderPanel();

    const card = screen.getByTestId("cap-card");
    expect(card.textContent).toContain("cap-overview.notIncludedButUsed");
    expect(card.textContent).not.toContain("cap-overview.notIncluded ");
  });

  test("formats values by unit and groups plain numbers", () => {
    setRows(
      capRow({ id: "c1", used: 1536, limit: 102400, percent: 2, unit: "mb" }),
      capRow({ id: "c2", used: 1500, limit: 150000, percent: 1, unit: "count" }),
      unlimitedCapRow({ id: "c3", used: 2048, unit: "mb" }),
    );

    renderPanel();

    expect(cardAt(0)?.textContent).toMatch(/1\.5.GB \/ 100.GB/);
    expect(cardAt(1)?.textContent).toContain("1,500 / 150,000");
    expect(cardAt(2)?.textContent).toMatch(/2.GB/);
  });
});
