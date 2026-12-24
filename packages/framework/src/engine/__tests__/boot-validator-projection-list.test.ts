import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { defineEntityListHandler } from "../entity-handlers.ts";
import { createEntity, createTextField } from "../factories.ts";
import type { ProjectionListScreenDefinition } from "../types/screen.ts";
import {
  projectionList,
  rawBooting,
  stubQuery,
  stubWrite,
  textEntity,
  translate,
} from "./boot-fixtures.ts";

type ScreenPart = Partial<ProjectionListScreenDefinition>;
type Accepts = Record<string, z.ZodType>;

const anything = z.unknown().optional();
const text = z.string().optional();
const datetime = z.iso.datetime().optional();
const limit = z.number().optional();

const schedules = (
  screen: ScreenPart,
  accepts: Accepts = {},
  setup?: (r: FeatureRegistrar) => void,
) =>
  rawBooting("ledger", (r) => {
    r.queryHandler(stubQuery("schedule:list", { schema: z.object(accepts) }));
    setup?.(r);
    r.screen(
      projectionList("schedule-list", "ledger:query:schedule:list", ["description"], screen),
    );
    translate(r, "screen:schedule-list.title", "screen:download-attempt-list.title");
    translate(r, "screen:schedule-detail.title", "screen:schedule-rename.title");
    translate(r, "ledger:entity:__action-form__:field:description");
    translate(r, "ledger:entity:tenant:field:name", "ledger:entity:property:field:name");
  });

describe("validateBoot — projectionList search and sort follow the query schema", () => {
  const defaultSort = { field: "description", dir: "asc" } as const;

  test.each<[RegExp, ScreenPart, Accepts]>([
    [/searchable: true.*"search"/, { searchable: true }, {}],
    [/defaultSort required/, {}, { search: text }],
    [/defaultSort required/, {}, { sort: text }],
    [/searchable: false disables it/, { searchable: false, defaultSort }, { search: text }],
    [/sortable is derived/, { sortable: true }, {}],
    [/paginated is derived/, { paginated: false }, {}],
  ])("%p: rejects %j", (message, screen, accepts) => {
    expect(schedules(screen, accepts)).toThrow(message);
  });

  test.each<[ScreenPart, Accepts]>([
    [{}, {}],
    [
      { searchable: true, defaultSort },
      { search: text, sort: text },
    ],
    // This screen id is on the whitelist for switching search off.
    [{ id: "download-attempt-list", searchable: false }, { search: text }],
  ])("accepts %j", (screen, accepts) => {
    expect(schedules(screen, accepts)).not.toThrow();
  });
});

describe("validateBoot — projectionList filter and facets follow the query schema", () => {
  const FILTERS = { filters: anything };
  const select = {
    field: "status",
    type: "select",
    label: "Status",
    options: [{ value: "active", label: "Active" }],
  } as const;
  const boolean = {
    field: "status",
    type: "boolean",
    label: "Status",
    trueLabel: "On",
    falseLabel: "Off",
  } as const;
  const range = (field: string, from: string, to: string) =>
    ({ field, type: "dateRange", label: field, params: { from, to } }) as const;
  const param = (field: string) => ({ field, type: "param", label: "Token" }) as const;
  const status = (...facets: NonNullable<ScreenPart["facets"]>): ScreenPart => ({
    columns: ["status"],
    facets,
  });
  const dates = (...facets: NonNullable<ScreenPart["facets"]>): ScreenPart => ({
    columns: ["createdAt", "updatedAt"],
    facets,
  });

  test.each<[RegExp, ScreenPart, Accepts]>([
    [
      /filter\.op "in" requires/,
      { filter: { field: "status", op: "in", value: "not-an-array" } },
      { filter: anything },
    ],
    [/no "filter" parameter/, { filter: { field: "status", op: "eq", value: "active" } }, {}],
    [/not a declared column/, { facets: [select] }, FILTERS],
    // A facet has no record to read the tones from.
    [
      /optionTonesField/,
      status({ ...select, display: "chips", optionTonesField: "tones" }),
      FILTERS,
    ],
    [/more than once/, status(boolean, boolean), FILTERS],
    [/empty options list/, status({ ...select, options: [] }), FILTERS],
    [/no "filters" parameter/, status(boolean), {}],
    // A dateRange facet sends its bounds as top-level params, so those are required, not `filters`.
    [/no "to" parameter/, dates(range("createdAt", "from", "to")), { from: datetime }],
    [
      /reserved list-payload key/,
      dates(range("createdAt", "limit", "to")),
      { limit, to: datetime },
    ],
    [/param facet "tokenId".*no "tokenId" parameter/, dates(param("tokenId")), {}],
    [/reserved list-payload key/, dates(param("limit")), { limit }],
    [
      /already uses/,
      dates(range("createdAt", "from", "to"), range("updatedAt", "from", "to")),
      { from: datetime, to: datetime },
    ],
    [
      /does not resolve to a registered entity/,
      status({ field: "status", type: "reference", label: "Tenant", entity: "tenant" }),
      FILTERS,
    ],
  ])("%p: rejects %j", (message, screen, accepts) => {
    expect(schedules(screen, accepts)).toThrow(message);
  });

  test.each<[ScreenPart, Accepts]>([
    [
      { ...status(boolean), filter: { field: "tier", op: "eq", value: "gold" } },
      { filter: anything, filters: anything },
    ],
    [dates(range("createdAt", "since", "until")), { since: datetime, until: datetime }],
    [dates(param("tokenId")), { tokenId: text }],
    [
      dates(range("createdAt", "from", "to"), range("updatedAt", "since", "until")),
      { from: datetime, to: datetime, since: datetime, until: datetime },
    ],
  ])("accepts %j", (screen, accepts) => {
    expect(schedules(screen, accepts)).not.toThrow();
  });

  const reference = (entity: string, field: string, column: string, ...queries: string[]) =>
    schedules(
      { columns: [column], facets: [{ field, type: "reference", label: "Label", entity }] },
      FILTERS,
      (r) => {
        r.entity(textEntity(entity, ["name"], "referenced_things"));
        for (const query of queries) r.queryHandler(stubQuery(query));
      },
    );

  test("a reference facet needs its entity's list query, not a column of its own name", () => {
    expect(reference("tenant", "tenant", "tenant", "tenant:list")).not.toThrow();
    expect(reference("property", "propertyId", "propertyLabel", "property:list")).not.toThrow();
    expect(reference("tenant", "tenant", "tenant")).toThrow(
      /loads its options from query "ledger:query:tenant:list", which is not a registered query handler/,
    );
  });
});

describe("validateBoot — projectionList actions", () => {
  const withTargets = (screen: ScreenPart) =>
    schedules(screen, {}, (r) => {
      r.screen({ id: "schedule-detail", type: "custom", renderer: { react: "stub" } });
      r.screen({
        id: "schedule-rename",
        type: "actionForm",
        handler: "ledger:write:schedule:rename",
        fields: { description: { type: "text", required: true } },
        layout: { sections: [{ fields: ["description"] }] },
      });
      const schema = z.object({ description: z.string() });
      r.writeHandler(stubWrite("schedule:rename", { schema }));
      r.writeHandler(stubWrite("sync", { access: { roles: ["Admin"] }, data: null }));
    });
  const drawer = (id: string, screen: string) =>
    ({ kind: "drawer", id, label: `actions.${id}`, screen }) as const;
  const rename = { ...drawer("rename", "schedule-rename"), rowClick: true } as const;
  const open = (id: string) =>
    ({
      kind: "navigate",
      id,
      label: "actions.open",
      screen: "schedule-detail",
      rowClick: true,
    }) as const;
  const sync = (handler: string) =>
    ({ kind: "writeHandler", id: "sync", label: "actions.sync", handler }) as const;

  test.each<[ScreenPart]>([
    [{ rowActions: [open("open")] }],
    [{ rowActions: [rename] }],
    [{ rowActions: [sync("ledger:write:sync")] }],
    [{ toolbarActions: [sync("ledger:write:sync")] }],
  ])("accepts %j", (screen) => {
    expect(withTargets(screen)).not.toThrow();
  });

  test.each<[RegExp, ScreenPart]>([
    // Two row clicks must fail loud instead of the renderer silently picking the first.
    [/at most one may fire on a row-body click/i, { rowActions: [open("open"), open("open-2")] }],
    [/at most one may fire on a row-body click/i, { rowActions: [rename, open("open")] }],
    [
      /\(projectionList\) toolbarAction "add-note" drawer-target "ghost-form" does not resolve/,
      { toolbarActions: [drawer("add-note", "ghost-form")] },
    ],
    [
      /\(projectionList\) rowAction "sync" handler "ledger:write:ghost" is not a registered write-handler/,
      { rowActions: [sync("ledger:write:ghost")] },
    ],
    [
      /\(projectionList\) toolbarAction "sync" handler "ledger:write:ghost" is not a registered write-handler/,
      { toolbarActions: [sync("ledger:write:ghost")] },
    ],
  ])("%p: rejects %j", (message, screen) => {
    expect(withTargets(screen)).toThrow(message);
  });
});

describe("validateBoot — projectionList over an entity's own list query", () => {
  const things = (searchableName: boolean, searchable?: boolean) =>
    rawBooting("ledger", (r) => {
      const thing = createEntity({
        name: "thing",
        fields: {
          name: createTextField({
            personal: false,
            reason: "test_fixture",
            searchable: searchableName,
          }),
        },
      });
      const access = { openToAll: { reason: "test handler callable by any signed-in test user" } };
      r.entity(thing);
      r.queryHandler(defineEntityListHandler("thing", thing, { access }));
      r.screen(
        projectionList("thing-list", "ledger:query:thing:list", ["name"], {
          defaultSort: { field: "name", dir: "asc" },
          ...(searchable !== undefined && { searchable }),
        }),
      );
      translate(r, "screen:thing-list.title", "ledger:entity:thing:field:name");
    });

  test("without a searchable field the list may only leave search out or switch it off", () => {
    expect(things(false)).not.toThrow();
    expect(things(false, false)).not.toThrow();
    expect(things(false, true)).toThrow(/lists an entity with no searchable field/);
  });

  test("with a searchable field, searchable: false stays reserved for whitelisted screens", () => {
    expect(things(true, false)).toThrow(/searchable: false disables it/);
  });
});
