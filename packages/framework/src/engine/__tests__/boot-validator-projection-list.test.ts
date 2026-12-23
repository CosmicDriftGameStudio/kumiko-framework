import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { defineEntityListHandler } from "../entity-handlers.ts";
import { createEntity, createTextField } from "../factories.ts";
import type { ProjectionListScreenDefinition } from "../types/screen.ts";
import { projectionList, stubQuery, stubWrite, textEntity } from "./boot-fixtures.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];
type ScreenPart = Partial<ProjectionListScreenDefinition>;

const NONE = z.object({});
const SEARCH = z.object({ search: z.string().optional() });
const SEARCH_AND_SORT = z.object({ search: z.string().optional(), sort: z.string().optional() });
const FILTER = z.object({ filter: z.unknown().optional() });
const FILTERS = z.object({ filters: z.unknown().optional() });
const BY_DESCRIPTION = { field: "description", dir: "asc" } as const;
const STATUS_SELECT = {
  field: "status",
  type: "select",
  label: "Status",
  options: [{ value: "active", label: "Active" }],
} as const;
const STATUS_BOOLEAN = {
  field: "status",
  type: "boolean",
  label: "Status",
  trueLabel: "On",
  falseLabel: "Off",
} as const;
const STATUS = { columns: ["status"] };
const DUE = { columns: ["dueAt"] };

const dateRange = (field: string, from: string, to: string) =>
  ({ field, type: "dateRange", label: field, params: { from, to } }) as const;
const datetime = () => z.iso.datetime().optional();
const ALL_RANGE_PARAMS = z.object({
  from: datetime(),
  to: datetime(),
  since: datetime(),
  until: datetime(),
});

// Every key the accepted cases need; the raw validator demands translations.
function translate(r: Registrar) {
  const keys = [
    "screen:schedule-list.title",
    "screen:download-attempt-list.title",
    "screen:schedule-detail.title",
    "screen:schedule-rename.title",
    "screen:thing-list.title",
    "ledger:entity:__action-form__:field:description",
    "ledger:entity:tenant:field:name",
    "ledger:entity:property:field:name",
    "ledger:entity:plain:field:name",
    "ledger:entity:searchable:field:name",
  ];
  r.translations({ keys: Object.fromEntries(keys.map((key) => [key, { de: key, en: key }])) });
}

function scheduleFeature(
  screen: ScreenPart,
  schema: z.ZodObject = NONE,
  setup?: (r: Registrar) => void,
) {
  return defineFeature("ledger", (r) => {
    r.queryHandler(stubQuery("schedule:list", { schema }));
    setup?.(r);
    translate(r);
    r.screen(
      projectionList("schedule-list", "ledger:query:schedule:list", ["description"], screen),
    );
  });
}

describe("validateBoot — projectionList screens", () => {
  test.each<[string, ScreenPart, z.ZodObject, RegExp]>([
    [
      "hand-written searchable:true when the query schema has no search param (3a)",
      { searchable: true },
      NONE,
      /searchable: true.*"search"/,
    ],
    [
      "a missing defaultSort when the schema accepts search (3b)",
      {},
      SEARCH,
      /defaultSort required/,
    ],
    [
      "a missing defaultSort when the schema accepts sort (3b)",
      {},
      z.object({ sort: z.string().optional() }),
      /defaultSort required/,
    ],
    [
      "searchable:false when the schema accepts search and the screen isn't whitelisted",
      { searchable: false, defaultSort: BY_DESCRIPTION },
      SEARCH,
      /searchable: false disables it/,
    ],
    ["hand-authored sortable", { sortable: true }, NONE, /sortable is derived/],
    ["hand-authored paginated", { paginated: false }, NONE, /paginated is derived/],
    [
      'filter.op "in" without an array value',
      { filter: { field: "status", op: "in", value: "not-an-array" } },
      FILTER,
      /filter\.op "in" requires/,
    ],
    [
      'a filter when the query schema has no "filter" parameter',
      { filter: { field: "status", op: "eq", value: "active" } },
      NONE,
      /no "filter" parameter/,
    ],
    [
      "a facet on a field that isn't a declared column",
      { facets: [STATUS_SELECT] },
      FILTERS,
      /not a declared column/,
    ],
    [
      "optionTonesField on a facet (there is no record to read)",
      { ...STATUS, facets: [{ ...STATUS_SELECT, display: "chips", optionTonesField: "tones" }] },
      FILTERS,
      /optionTonesField/,
    ],
    [
      "duplicate facet fields",
      { ...STATUS, facets: [STATUS_BOOLEAN, STATUS_BOOLEAN] },
      FILTERS,
      /more than once/,
    ],
    [
      "a select facet with an empty options list",
      { ...STATUS, facets: [{ ...STATUS_SELECT, options: [] }] },
      FILTERS,
      /empty options list/,
    ],
    [
      'facets when the query schema has no "filters" parameter',
      { ...STATUS, facets: [STATUS_BOOLEAN] },
      NONE,
      /no "filters" parameter/,
    ],
    // A dateRange facet sends its bounds as top-level params, so those are required, not `filters`.
    [
      "a dateRange facet on a query that can't narrow by time",
      { ...DUE, facets: [dateRange("dueAt", "from", "to")] },
      z.object({ from: datetime() }),
      /no "to" parameter/,
    ],
    [
      "a dateRange facet naming a reserved list-payload key",
      { ...DUE, facets: [dateRange("dueAt", "limit", "to")] },
      z.object({ limit: z.number().optional(), to: datetime() }),
      /reserved list-payload key/,
    ],
    [
      "a param facet on a field the query does not accept",
      { ...DUE, facets: [{ field: "tokenId", type: "param", label: "Token" }] },
      NONE,
      /param facet "tokenId".*no "tokenId" parameter/,
    ],
    [
      "a param facet naming a reserved list-payload key",
      { ...DUE, facets: [{ field: "limit", type: "param", label: "Token" }] },
      z.object({ limit: z.number().optional() }),
      /reserved list-payload key/,
    ],
    [
      "two dateRange facets sharing a param name",
      {
        columns: ["createdAt", "updatedAt"],
        facets: [dateRange("createdAt", "from", "to"), dateRange("updatedAt", "from", "to")],
      },
      ALL_RANGE_PARAMS,
      /already uses/,
    ],
    [
      "a reference facet targeting an unknown entity",
      {
        columns: ["tenant"],
        facets: [{ field: "tenant", type: "reference", label: "Tenant", entity: "tenant" }],
      },
      FILTERS,
      /does not resolve to a registered entity/,
    ],
    [
      "a drawer toolbarAction naming a missing screen",
      {
        toolbarActions: [
          { kind: "drawer", id: "add-note", label: "actions.addNote", screen: "ghost-form" },
        ],
      },
      NONE,
      /\(projectionList\) toolbarAction "add-note" drawer-target "ghost-form" does not resolve/,
    ],
  ])("rejects %s", (_name, screen, schema, message) => {
    expect(() => validateBoot([scheduleFeature(screen, schema)])).toThrow(message);
  });

  test.each<[string, ScreenPart, z.ZodObject]>([
    [
      "active search/sort with a defaultSort",
      { searchable: true, defaultSort: BY_DESCRIPTION },
      SEARCH_AND_SORT,
    ],
    ["neither search nor sort and no defaultSort", {}, NONE],
    [
      "searchable:false on a whitelisted screen id although the schema accepts search",
      { id: "download-attempt-list", searchable: false },
      SEARCH,
    ],
    [
      "a filter + facets on a schema that accepts both",
      { ...STATUS, filter: { field: "tier", op: "eq", value: "gold" }, facets: [STATUS_BOOLEAN] },
      z.object({ filter: z.unknown().optional(), filters: z.unknown().optional() }),
    ],
    [
      'a dateRange facet without a "filters" parameter',
      { ...DUE, facets: [dateRange("dueAt", "since", "until")] },
      z.object({ since: datetime(), until: datetime() }),
    ],
    [
      'a param facet without a "filters" parameter when the query accepts its field',
      { ...DUE, facets: [{ field: "tokenId", type: "param", label: "Token" }] },
      z.object({ tokenId: z.string().optional() }),
    ],
    [
      "two dateRange facets with distinct fields and params",
      {
        columns: ["createdAt", "updatedAt"],
        facets: [dateRange("createdAt", "from", "to"), dateRange("updatedAt", "since", "until")],
      },
      ALL_RANGE_PARAMS,
    ],
  ])("accepts %s", (_name, screen, schema) => {
    expect(() => validateBoot([scheduleFeature(screen, schema)])).not.toThrow();
  });
});

describe("validateBoot — projectionList reference facets", () => {
  function referenceBoot(entity: string, field: string, column: string, hasListQuery: boolean) {
    const facet = { field, type: "reference", label: "Label", entity } as const;
    const feature = scheduleFeature({ columns: [column], facets: [facet] }, FILTERS, (r) => {
      r.entity(textEntity(entity, ["name"], "referenced_things"));
      if (hasListQuery) r.queryHandler(stubQuery(`${entity}:list`));
    });
    return () => validateBoot([feature]);
  }

  test("a reference facet targeting a known entity passes boot", () => {
    expect(referenceBoot("tenant", "tenant", "tenant", true)).not.toThrow();
  });

  test("a reference facet whose target entity has no list query handler throws", () => {
    expect(referenceBoot("tenant", "tenant", "tenant", false)).toThrow(
      /loads its options from query "ledger:query:tenant:list", which is not a registered query handler/,
    );
  });

  // Filters by propertyId but displays propertyLabel: no "propertyId" column may be required.
  test("a reference facet on an id field with no same-named column boots", () => {
    expect(referenceBoot("property", "propertyId", "propertyLabel", true)).not.toThrow();
  });
});

// The "at most one rowClick:true" cap once ran for entityList only; two conflicting row
// clicks must fail loud instead of the renderer silently picking the first.
describe("validateBoot — projectionList rowAction rowClick", () => {
  const open = (id: string) =>
    ({
      kind: "navigate",
      id,
      label: "actions.open",
      screen: "schedule-detail",
      rowClick: true,
    }) as const;
  const rename = {
    kind: "drawer",
    id: "rename",
    label: "actions.rename",
    screen: "schedule-rename",
    rowClick: true,
  } as const;

  function rowClickFeature(screen: ScreenPart) {
    return scheduleFeature(screen, NONE, (r) => {
      r.screen({ id: "schedule-detail", type: "custom", renderer: { react: "stub" } });
      r.screen({
        id: "schedule-rename",
        type: "actionForm",
        handler: "ledger:write:schedule:rename",
        fields: { description: { type: "text", required: true } },
        layout: { sections: [{ fields: ["description"] }] },
      });
      r.writeHandler(
        stubWrite("schedule:rename", { schema: z.object({ description: z.string() }) }),
      );
    });
  }

  test.each<[string, ScreenPart]>([
    ["one rowClick navigate action", { rowActions: [open("open-0")] }],
    ["a drawer rowClick action", { rowActions: [rename] }],
  ])("%s passes boot", (_name, screen) => {
    expect(() => validateBoot([rowClickFeature(screen)])).not.toThrow();
  });

  test.each<[string, ScreenPart]>([
    ["two navigate rowClick actions", { rowActions: [open("open-0"), open("open-1")] }],
    ["a drawer and a navigate rowClick action", { rowActions: [rename, open("open")] }],
  ])("rejects %s", (_name, screen) => {
    expect(() => validateBoot([rowClickFeature(screen)])).toThrow(
      /at most one may fire on a row-body click/i,
    );
  });
});

describe("validateBoot — projectionList writeHandler actions", () => {
  const sync = (handler: string) =>
    ({ kind: "writeHandler", id: "sync", label: "actions.sync", handler }) as const;

  test.each<[string, ScreenPart]>([
    ["rowAction", { rowActions: [sync("ledger:write:sync")] }],
    ["toolbarAction", { toolbarActions: [sync("ledger:write:sync")] }],
  ])("%s with a registered handler passes boot", (_placement, screen) => {
    const feature = scheduleFeature(screen, NONE, (r) => {
      r.writeHandler(stubWrite("sync", { access: { roles: ["Admin"] }, data: null }));
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test.each<[string, ScreenPart, RegExp]>([
    [
      "rowAction",
      { rowActions: [sync("ledger:write:ghost")] },
      /\(projectionList\) rowAction "sync" handler "ledger:write:ghost" is not a registered write-handler/,
    ],
    [
      "toolbarAction",
      { toolbarActions: [sync("ledger:write:ghost")] },
      /\(projectionList\) toolbarAction "sync" handler "ledger:write:ghost" is not a registered write-handler/,
    ],
  ])("%s with an unknown handler is a boot error", (_placement, screen, message) => {
    expect(() => validateBoot([scheduleFeature(screen)])).toThrow(message);
  });
});

describe("validateBoot — entity-convention list query over an entity without searchable fields", () => {
  const listAccess = {
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  };
  const plain = textEntity("plain", ["name"], "plain_things");
  const searchableEntity = createEntity({
    name: "searchable",
    table: "searchable_things",
    fields: {
      name: createTextField({ personal: false, reason: "test_fixture", searchable: true }),
    },
  });

  function listBoot(entity: typeof plain, searchable: boolean | undefined) {
    const feature = defineFeature("ledger", (r) => {
      r.entity(entity);
      translate(r);
      r.queryHandler(defineEntityListHandler(entity.name, entity, listAccess));
      r.screen(
        projectionList("thing-list", `ledger:query:${entity.name}:list`, ["name"], {
          defaultSort: { field: "name", dir: "asc" },
          ...(searchable !== undefined && { searchable }),
        }),
      );
    });
    return () => validateBoot([feature]);
  }

  test.each([
    ["an explicit searchable: false (needs no whitelist entry)", false],
    ["the derived (omitted) searchable", undefined],
  ])("%s boots", (_name, searchable) => {
    expect(listBoot(plain, searchable)).not.toThrow();
  });

  test("searchable: true over an entity without searchable fields is rejected", () => {
    expect(listBoot(plain, true)).toThrow(/lists an entity with no searchable field/);
  });

  test("a searchable entity still rejects searchable: false outside the whitelist", () => {
    expect(listBoot(searchableEntity, false)).toThrow(/searchable: false disables it/);
  });
});
