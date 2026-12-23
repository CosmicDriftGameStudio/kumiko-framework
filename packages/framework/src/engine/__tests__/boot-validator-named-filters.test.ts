import { describe, expect, test } from "bun:test";
import type {
  NamedFilterFacetOptions,
  NamedListFilterRef,
} from "@cosmicdrift/kumiko-types/named-list-filters";
import type { EntityListScreenDefinition, ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import type { DashboardStatPanel } from "../types/screen.ts";
import { listScreen, stubQuery } from "./boot-fixtures.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

function namedTicket(fields: Parameters<typeof createEntity>[0]["fields"]) {
  return createEntity({
    name: "ticket",
    fields,
    namedFilters: { open: { filters: () => [{ field: "status", op: "eq", value: "open" }] } },
  });
}

const PII = { personal: false, reason: "test_fixture" } as const;
const ticketEntity = namedTicket({
  status: createTextField({ ...PII, filterable: true, sortable: true }),
});

const CRUD_ACCESS = {
  write: { access: { roles: ["Admin"] } },
  read: { access: { openToAll: { reason: "test handler callable by any signed-in test user" } } },
};

const LIST_QUERY = "shop:query:ticket:list";
const OPEN_REF = [{ id: "open", label: "ticket.namedFilter.open" }];

// The raw validateBoot rejects a feature whose titles and labels have no translation.
const TRANSLATIONS = Object.fromEntries(
  [
    "screen:ticket-list.title",
    "screen:overview.title",
    "screen:schedule-list.title",
    "shop:dashboard:open",
    "shop:entity:ticket:field:status",
    "shop:entity:ticket:field:note",
    "ticket.namedFilter.open",
  ].map((key) => [key, { de: key, en: key }]),
);

const boot = (feature: ReturnType<typeof defineFeature>) => () => validateBoot([feature]);

function shopFeature(
  list: Partial<EntityListScreenDefinition> = {},
  stat?: Partial<DashboardStatPanel>,
) {
  return defineFeature("shop", (r) => {
    r.crud(ticketEntity, CRUD_ACCESS);
    registerStubQueryHandler(r, "ticket:other");
    r.screen(
      listScreen("ticket-list", "ticket", ["status"], {
        defaultSort: { field: "status", dir: "asc" },
        ...list,
      }),
    );
    if (stat !== undefined) {
      r.screen({
        id: "overview",
        type: "dashboard",
        panels: [
          {
            kind: "stat",
            id: "open-tickets",
            label: "shop:dashboard:open",
            query: LIST_QUERY,
            valueField: "total",
            params: { namedFilter: "open", limit: 1, totalCount: true },
            navigate: { screen: "ticket-list", namedFilter: "open" },
            ...stat,
          },
        ],
      });
    }
    r.translations({ keys: TRANSLATIONS });
  });
}

type LedgerScreen = {
  readonly columns?: readonly ListColumnSpec[];
  readonly namedFilters?: readonly NamedListFilterRef[];
  readonly namedFilterFacet?: NamedFilterFacetOptions;
  readonly defaultNamedFilter?: string;
  readonly defaultSort?: { readonly field: string; readonly dir: "asc" | "desc" };
};

function ledgerFeature(screen: LedgerScreen, querySchema: z.ZodType) {
  return defineFeature("ledger", (r) => {
    r.queryHandler(stubQuery("schedule:list", { schema: querySchema }));
    r.screen({
      id: "schedule-list",
      type: "projectionList",
      query: "ledger:query:schedule:list",
      columns: ["description"],
      ...screen,
    });
    r.translations({ keys: TRANSLATIONS });
  });
}

const namedParam = { namedFilter: z.string().optional() };
const plainQuery = z.object(namedParam);
const sortingQuery = z.object({
  ...namedParam,
  sort: z.string().optional(),
  sortDirection: z.string().optional(),
});
const countingQuery = z.object({
  ...namedParam,
  limit: z.number().optional(),
  totalCount: z.boolean().optional(),
});
const sorted = (screen: LedgerScreen) =>
  ledgerFeature({ defaultSort: { field: "description", dir: "asc" }, ...screen }, sortingQuery);

describe("validateBoot — named list filters", () => {
  test("entityList rejects a namedFilters id the entity does not define", () => {
    const namedFilters = [{ id: "ghost", label: "ticket.namedFilter.open" }];
    expect(boot(shopFeature({ namedFilters }))).toThrow(/ghost/);
  });

  test("entityList accepts ids the entity defines", () => {
    expect(boot(shopFeature({ namedFilters: OPEN_REF }))).not.toThrow();
  });

  test("entityList rejects a defaultNamedFilter that is not one of its namedFilters", () => {
    const feature = shopFeature({ namedFilters: OPEN_REF, defaultNamedFilter: "gone" });
    expect(boot(feature)).toThrow(/defaultNamedFilter "gone"/);
  });

  test("entityList accepts a defaultNamedFilter that names a declared filter", () => {
    const feature = shopFeature({ namedFilters: OPEN_REF, defaultNamedFilter: "open" });
    expect(boot(feature)).not.toThrow();
  });

  test("entityList rejects allChip together with defaultNamedFilter", () => {
    const feature = shopFeature({
      namedFilters: OPEN_REF,
      defaultNamedFilter: "open",
      namedFilterFacet: { display: "chips", allChip: true },
    });
    expect(boot(feature)).toThrow(/allChip together with defaultNamedFilter/);
  });

  test("projectionList rejects a query schema without a namedFilter key", () => {
    const feature = ledgerFeature({ namedFilters: OPEN_REF }, z.object({}));
    expect(boot(feature)).toThrow(/namedFilter/);
  });

  test("projectionList accepts a query schema with a namedFilter key", () => {
    expect(boot(ledgerFeature({ namedFilters: OPEN_REF }, plainQuery))).not.toThrow();
  });

  describe("work-queue list options", () => {
    const SORTED_OPEN = [
      {
        id: "open",
        label: "ticket.namedFilter.open",
        sort: { field: "urgency", dir: "desc" as const },
      },
    ];
    const chipsWithAll = { display: "chips" as const, allChip: true };

    test("rejects a filter sort when the query takes no sort parameters", () => {
      expect(boot(ledgerFeature({ namedFilters: SORTED_OPEN }, plainQuery))).toThrow(
        /namedFilters "open" sets sort but query .* has no "sort" and "sortDirection"/,
      );
    });

    test("accepts a filter sort on a query that takes sort and sortDirection", () => {
      expect(boot(sorted({ namedFilters: SORTED_OPEN }))).not.toThrow();
    });

    test("rejects namedFilterFacet without namedFilters", () => {
      const feature = ledgerFeature({ namedFilterFacet: { display: "select" } }, plainQuery);
      expect(boot(feature)).toThrow(/sets namedFilterFacet without namedFilters/);
    });

    test("rejects a defaultNamedFilter that is not one of the namedFilters", () => {
      const screen = { namedFilters: SORTED_OPEN, defaultNamedFilter: "gone" };
      expect(boot(ledgerFeature(screen, plainQuery))).toThrow(/defaultNamedFilter "gone"/);
    });

    test("accepts a defaultNamedFilter that names a declared filter", () => {
      const feature = sorted({ namedFilters: SORTED_OPEN, defaultNamedFilter: "open" });
      expect(boot(feature)).not.toThrow();
    });

    test("rejects allChip together with defaultNamedFilter", () => {
      const feature = sorted({
        namedFilters: SORTED_OPEN,
        namedFilterFacet: chipsWithAll,
        defaultNamedFilter: "open",
      });
      expect(boot(feature)).toThrow(/allChip together with defaultNamedFilter/);
    });

    test("accepts allChip without defaultNamedFilter", () => {
      const feature = sorted({ namedFilters: SORTED_OPEN, namedFilterFacet: chipsWithAll });
      expect(boot(feature)).not.toThrow();
    });

    const withEmptyState = (title: string) => [
      { id: "open", label: "ticket.namedFilter.open", emptyState: { title } },
    ];

    test("rejects a filter emptyState with a blank title", () => {
      const feature = ledgerFeature({ namedFilters: withEmptyState(" ") }, plainQuery);
      expect(boot(feature)).toThrow(/empty title/);
    });

    test("accepts a facet with filters and a filter emptyState", () => {
      const screen = {
        namedFilterFacet: { display: "select" as const, showCounts: true },
        namedFilters: withEmptyState("ticket.namedFilter.open"),
      };
      expect(boot(ledgerFeature(screen, countingQuery))).not.toThrow();
    });

    test.each(["showCounts", "hideEmpty"] as const)(
      "rejects %s when the query takes no limit and totalCount",
      (option) => {
        const screen = {
          namedFilterFacet: { display: "select" as const, [option]: true },
          namedFilters: OPEN_REF,
        };
        expect(boot(ledgerFeature(screen, plainQuery))).toThrow(
          new RegExp(`${option} needs query .* to accept "limit" and "totalCount"`),
        );
      },
    );

    test("accepts showCounts on a query that takes limit and totalCount", () => {
      const screen = {
        namedFilterFacet: { display: "select" as const, showCounts: true },
        namedFilters: OPEN_REF,
      };
      expect(boot(ledgerFeature(screen, countingQuery))).not.toThrow();
    });

    test("rejects a button column in a list table, with or without a link option", () => {
      const plain = { field: "description", display: "button" } as const;
      for (const column of [plain, { ...plain, linkScreenField: "target" }]) {
        const feature = ledgerFeature({ columns: [column] }, plainQuery);
        expect(boot(feature)).toThrow(/only dashboard list panels draw/);
      }
    });

    test("rejects a button column without a link option on a dashboard list panel", () => {
      const dashboardWith = (column: ListColumnSpec) =>
        defineFeature("shop", (r) => {
          r.crud(ticketEntity, CRUD_ACCESS);
          r.screen({
            id: "overview",
            type: "dashboard",
            panels: [
              {
                kind: "list",
                id: "open-tickets",
                label: "shop:dashboard:open",
                query: LIST_QUERY,
                columns: [column],
              },
            ],
          });
          r.translations({ keys: TRANSLATIONS });
        });
      const button = { field: "status", display: "button" } as const;
      expect(boot(dashboardWith(button))).toThrow(/display "button" without linkScreenField/);
      expect(boot(dashboardWith({ ...button, linkScreenField: "target" }))).not.toThrow(
        /display "button"/,
      );
    });
  });

  const filterSortOn = (field: string) => [
    { id: "open", label: "ticket.namedFilter.open", sort: { field, dir: "asc" as const } },
  ];

  test("entityList rejects a filter sort on a column that is not listed", () => {
    const bootGhost = boot(shopFeature({ namedFilters: filterSortOn("ghost") }));
    expect(bootGhost).toThrow(/namedFilters "open" sort\.field "ghost"/);
    expect(bootGhost).toThrow(/list\/named-filter-sort-not-listed/);
  });

  test("entityList rejects a filter sort on a column that is listed but not sortable", () => {
    const unsortable = namedTicket({
      status: createTextField({ ...PII, sortable: true }),
      note: createTextField(PII),
    });
    const feature = defineFeature("shop", (r) => {
      r.crud(unsortable, CRUD_ACCESS);
      r.screen(
        listScreen("ticket-list", "ticket", ["status", "note"], {
          namedFilters: filterSortOn("note"),
        }),
      );
      r.translations({ keys: TRANSLATIONS });
    });
    expect(boot(feature)).toThrow(/list\/named-filter-sort-not-sortable/);
  });

  describe("dashboard stat navigate", () => {
    const bootStat = (
      stat: Partial<DashboardStatPanel> = {},
      list: Partial<EntityListScreenDefinition> = { namedFilters: OPEN_REF },
    ) => boot(shopFeature(list, stat));

    test("accepts a tile that counts with the target list's query and namedFilter", () => {
      expect(bootStat()).not.toThrow();
    });

    test("rejects a target screen that does not exist", () => {
      const navigate = { screen: "nowhere", namedFilter: "open" };
      expect(bootStat({ navigate })).toThrow(/does not resolve/);
    });

    test("rejects a namedFilter the target screen does not declare", () => {
      expect(bootStat({}, {})).toThrow(/not declared in namedFilters/);
    });

    test("rejects a stat query that differs from the target list query", () => {
      expect(bootStat({ query: "shop:query:ticket:other" })).toThrow(/list query/);
    });

    test("rejects params.namedFilter that differs from navigate.namedFilter", () => {
      const params = { limit: 1, totalCount: true };
      expect(bootStat({ params })).toThrow(/params\.namedFilter/);
    });

    test("rejects a target with a static filter the tile does not apply", () => {
      const filter = { field: "status", op: "eq" as const, value: "open" };
      expect(bootStat({}, { namedFilters: OPEN_REF, filter })).toThrow(/static filter/);
    });
  });
});
