import { describe, expect, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { createEntity, createTextField } from "../factories.ts";
import type {
  DashboardPanelDefinition,
  DashboardStatPanel,
  ProjectionListScreenDefinition,
} from "../types/screen.ts";
import { listScreen, projectionList, rawBooting, stubQuery, translate } from "./boot-fixtures.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

type LedgerScreen = Partial<ProjectionListScreenDefinition>;

const PLAINTEXT = { personal: false, reason: "test_fixture" } as const;
const LIST_QUERY = "shop:query:ticket:list";
const LABEL = "ticket.namedFilter.open";
const OPEN = { id: "open", label: LABEL };
const namedFilters = [OPEN];

const ticket = createEntity({
  name: "ticket",
  fields: {
    status: createTextField({ ...PLAINTEXT, filterable: true, sortable: true }),
    note: createTextField(PLAINTEXT),
  },
  namedFilters: { open: { filters: () => [{ field: "status", op: "eq", value: "open" }] } },
});

const shop = (list: Partial<EntityListScreenDefinition>, ...panels: DashboardPanelDefinition[]) =>
  rawBooting("shop", (r) => {
    r.crud(ticket, {
      write: { access: { roles: ["Admin"] } },
      read: { access: { openToAll: { reason: "test handler callable by any signed-in user" } } },
    });
    registerStubQueryHandler(r, "ticket:other");
    const defaultSort = { field: "status", dir: "asc" } as const;
    r.screen(listScreen("ticket-list", "ticket", ["status", "note"], { defaultSort, ...list }));
    if (panels.length > 0) r.screen({ id: "overview", type: "dashboard", panels });
    translate(r, "screen:ticket-list.title", "screen:overview.title", "shop:dashboard:open", LABEL);
    translate(r, "shop:entity:ticket:field:status", "shop:entity:ticket:field:note");
  });

const ledger = (screen: LedgerScreen, accepts: Record<string, z.ZodType>) =>
  rawBooting("ledger", (r) => {
    r.queryHandler(stubQuery("schedule:list", { schema: z.object(accepts) }));
    r.screen(
      projectionList("schedule-list", "ledger:query:schedule:list", ["description"], screen),
    );
    translate(r, "screen:schedule-list.title", LABEL);
  });

const text = z.string().optional();
const PLAIN = { namedFilter: text };
const SORTING = { ...PLAIN, sort: text, sortDirection: text };
const COUNTING = { ...PLAIN, limit: z.number().optional(), totalCount: z.boolean().optional() };

const sortedBy = (field: string) => [{ ...OPEN, sort: { field, dir: "desc" as const } }];
const emptyState = (title: string) => [{ ...OPEN, emptyState: { title } }];
const allChip = { namedFilterFacet: { display: "chips", allChip: true } } as const;
const facet = (option: "showCounts" | "hideEmpty") => ({
  namedFilters,
  namedFilterFacet: { display: "select" as const, [option]: true },
});

describe("validateBoot — named filters of an entityList", () => {
  test.each<[RegExp, Partial<EntityListScreenDefinition>]>([
    [/ghost/, { namedFilters: [{ ...OPEN, id: "ghost" }] }],
    [/defaultNamedFilter "gone"/, { namedFilters, defaultNamedFilter: "gone" }],
    [
      /allChip together with defaultNamedFilter/,
      { namedFilters, defaultNamedFilter: "open", ...allChip },
    ],
    [/namedFilters "open" sort\.field "ghost"/, { namedFilters: sortedBy("ghost") }],
    [/list\/named-filter-sort-not-listed/, { namedFilters: sortedBy("ghost") }],
    [/list\/named-filter-sort-not-sortable/, { namedFilters: sortedBy("note") }],
  ])("%p: rejects %j", (message, list) => {
    expect(shop(list)).toThrow(message);
  });

  test.each<[Partial<EntityListScreenDefinition>]>([
    [{ namedFilters }],
    [{ namedFilters, defaultNamedFilter: "open" }],
  ])("accepts %j", (list) => {
    expect(shop(list)).not.toThrow();
  });
});

describe("validateBoot — named filters of a projectionList", () => {
  const byDescription = { defaultSort: { field: "description", dir: "asc" } } as const;
  const sorted = { ...byDescription, namedFilters: sortedBy("urgency") };
  const button = { field: "description", display: "button" } as const;

  test.each<[RegExp, LedgerScreen, Record<string, z.ZodType>]>([
    [/namedFilter/, { namedFilters }, {}],
    [
      /namedFilters "open" sets sort but query .* has no "sort" and "sortDirection"/,
      { namedFilters: sortedBy("urgency") },
      PLAIN,
    ],
    [
      /sets namedFilterFacet without namedFilters/,
      { namedFilterFacet: { display: "select" } },
      PLAIN,
    ],
    [/defaultNamedFilter "gone"/, { ...sorted, defaultNamedFilter: "gone" }, SORTING],
    [
      /allChip together with defaultNamedFilter/,
      { ...sorted, ...allChip, defaultNamedFilter: "open" },
      SORTING,
    ],
    [/empty title/, { namedFilters: emptyState(" ") }, PLAIN],
    [/showCounts needs query .* to accept "limit" and "totalCount"/, facet("showCounts"), PLAIN],
    [/hideEmpty needs query .* to accept "limit" and "totalCount"/, facet("hideEmpty"), PLAIN],
    [/only dashboard list panels draw/, { columns: [button] }, PLAIN],
    [
      /only dashboard list panels draw/,
      { columns: [{ ...button, linkScreenField: "target" }] },
      PLAIN,
    ],
  ])("%p: rejects %j", (message, screen, accepts) => {
    expect(ledger(screen, accepts)).toThrow(message);
  });

  test.each<[LedgerScreen, Record<string, z.ZodType>]>([
    [{ namedFilters }, PLAIN],
    [sorted, SORTING],
    [{ ...sorted, defaultNamedFilter: "open" }, SORTING],
    [{ ...sorted, ...allChip }, SORTING],
    [facet("showCounts"), COUNTING],
    [{ ...facet("showCounts"), namedFilters: emptyState(LABEL) }, COUNTING],
  ])("accepts %j", (screen, accepts) => {
    expect(ledger(screen, accepts)).not.toThrow();
  });
});

describe("validateBoot — named filters on a dashboard", () => {
  const panel = { id: "open-tickets", label: "shop:dashboard:open", query: LIST_QUERY };

  test("a button column on a list panel needs linkScreenField", () => {
    const button = { field: "status", display: "button" } as const;
    const listPanel = (column: object) =>
      shop({}, { ...panel, kind: "list", columns: [{ ...button, ...column }] });
    expect(listPanel({})).toThrow(/display "button" without linkScreenField/);
    expect(listPanel({ linkScreenField: "target" })).not.toThrow(/display "button"/);
  });

  const tile = (stat: Partial<DashboardStatPanel>, list = {}) =>
    shop(
      { namedFilters, ...list },
      {
        ...panel,
        kind: "stat",
        valueField: "total",
        params: { namedFilter: "open", limit: 1, totalCount: true },
        navigate: { screen: "ticket-list", namedFilter: "open" },
        ...stat,
      },
    );

  test("a tile counting with the target list's query and namedFilter boots", () => {
    expect(tile({})).not.toThrow();
  });

  test.each<[RegExp, Partial<DashboardStatPanel>, Partial<EntityListScreenDefinition>]>([
    [/does not resolve/, { navigate: { screen: "nowhere", namedFilter: "open" } }, {}],
    [/not declared in namedFilters/, {}, { namedFilters: undefined }],
    [/list query/, { query: "shop:query:ticket:other" }, {}],
    [/params\.namedFilter/, { params: { limit: 1, totalCount: true } }, {}],
    [/static filter/, {}, { filter: { field: "status", op: "eq", value: "open" } }],
  ])("%p: rejects the tile %j on the list %j", (message, stat, list) => {
    expect(tile(stat, list)).toThrow(message);
  });
});
