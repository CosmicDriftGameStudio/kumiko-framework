import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type {
  DashboardPanelVisibility,
  EntityListExpandableRow,
  EntityListScreenDefinition,
  ListColumnSpec,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { validateSortNulls } from "../boot-validator/sort-nulls.ts";
import { defineFeature } from "../define-feature.ts";
import {
  createDerivedField,
  createEntity,
  createTextField,
  createTimestampField,
} from "../factories.ts";
import {
  booting,
  editScreen,
  listScreen,
  projectionList,
  rawBooting,
  ruleIdsOf,
  stubQuery,
  stubWrite,
  textEntity,
  translate,
} from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";

type ListRest = Partial<EntityListScreenDefinition>;

const BY_NAME = { defaultSort: { field: "name", dir: "asc" } } as const;
const sortableName = createTextField({ sortable: true, personal: false, reason: "test_fixture" });
const sortableItem = createEntity({ name: "item", table: "Items", fields: { name: sortableName } });
const TITLES = ["screen:item-list.title", "screen:item-edit.title", "demo:entity:item:field:name"];
const EDIT = { kind: "navigate", id: "edit", label: "Edit", screen: "item-edit" } as const;

describe("validateBoot — entityList screens", () => {
  const listing = (rest: ListRest, setup?: (r: FeatureRegistrar) => void) =>
    rawBooting("demo", (r) => {
      r.entity(sortableItem);
      r.screen(listScreen("item-list", "item", ["name"], rest));
      setup?.(r);
    });
  const withEdit = (rest: ListRest) =>
    listing({ ...BY_NAME, ...rest }, (r) => {
      r.screen(editScreen("item-edit", "item", ["name"]));
      translate(r, ...TITLES);
    });

  test.each<[RegExp, () => void]>([
    [/defaultSort required/, listing({})],
    [/searchable defaults to true/, listing({ searchable: false })],
    [/navigate rowAction/, withEdit({})],
    [
      /createScreen "ghost-edit" does not resolve/,
      withEdit({ createScreen: "ghost-edit", rowActions: [EDIT] }),
    ],
    [
      /\(entityList\) rowAction "send" action "Not Valid" is not a client action name/,
      listing({
        rowActions: [{ kind: "clientAction", id: "send", label: "a.send", action: "Not Valid" }],
      }),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });

  test("createScreen naming a screen of the same feature boots", () => {
    expect(withEdit({ createScreen: "item-edit", rowActions: [EDIT] })).not.toThrow();
  });

  test("allows searchable:false on the whitelisted download-attempt-list", () => {
    const boot = rawBooting("demo", (r) => {
      r.entity(textEntity("attempt", ["id"], "Attempts"));
      r.screen(listScreen("download-attempt-list", "attempt", ["id"], { searchable: false }));
      translate(r, "screen:download-attempt-list.title", "demo:entity:attempt:field:id");
    });
    expect(boot).not.toThrow();
  });
});

describe("validateBoot — entityList card roles and action intent", () => {
  const listing = (columns: readonly ListColumnSpec[], rest: ListRest = {}) =>
    booting("demo", (r) => {
      r.entity(textEntity("item", ["name", "note"], "Items"));
      r.screen(listScreen("item-list", "item", columns, rest));
    });
  const roles = (name: object, note: object = {}) =>
    listing([
      { field: "name", ...name },
      { field: "note", ...note },
    ]);
  const CLASH = /sets cardTime together with cardTitle, cardBadge, hint or emphasis/;
  const cardTime = true;
  const cardTitle = true;
  const hideOnNarrow = true;

  test.each<[RegExp, object, object]>([
    [/marks 2 columns cardTitle/, { cardTitle }, { cardTitle }],
    [/marks 2 columns cardTime/, { cardTime }, { cardTime }],
    [CLASH, { cardTime, cardTitle }, {}],
    [CLASH, { cardTime, cardBadge: true }, {}],
    [CLASH, { cardTime, emphasis: true }, {}],
    [/sets cardTitle together with hideOnNarrow/, { cardTitle, hideOnNarrow }, {}],
    [/sets cardTime together with hideOnNarrow/, { cardTime, hideOnNarrow }, {}],
  ])("%p: rejects %j next to %j", (message, name, note) => {
    expect(roles(name, note)).toThrow(message);
  });

  test("one title and one time column on different columns boot", () => {
    expect(roles({ cardTitle }, { cardTime })).not.toThrow();
  });

  test("an unknown intent on a row and on a toolbar action", () => {
    const action = { id: "send", label: "a.send", intent: "boom" as never };
    const message = /action "send" has intent "boom"/;
    const row = { ...action, kind: "clientAction", action: "send" } as const;
    expect(listing(["name"], { rowActions: [row] })).toThrow(message);
    const toolbar = { ...action, kind: "navigate", screen: "item-list" } as const;
    expect(listing(["name"], { toolbarActions: [toolbar] })).toThrow(message);
  });
});

describe("validateBoot — entityEdit options next to a list", () => {
  const editing = (rest: object) =>
    rawBooting("demo", (r) => {
      r.entity(sortableItem);
      r.screen(editScreen("item-edit", "item", ["name"], rest));
      translate(r, ...TITLES);
    });
  const layout = (section: object, rest: object = {}) => ({
    layout: { sections: [{ fields: ["name"], ...section }], ...rest },
  });

  test("recordTitleField naming an entity field boots", () => {
    expect(editing({ recordTitleField: "name" })).not.toThrow();
  });

  test.each<[RegExp, object]>([
    [/recordTitleField "title" is not a field of entity "item"/, { recordTitleField: "title" }],
    [/sets layout\.sectionStyle/, layout({}, { sectionStyle: "cards" })],
    [/sets width/, layout({ width: "half" })],
  ])("%p: rejects %j", (message, rest) => {
    expect(editing(rest)).toThrow(message);
  });
});

describe("validateBoot — list columns", () => {
  const projecting = (column: object) =>
    booting("shop", (r) => {
      r.queryHandler(stubQuery("products"));
      const columns = [{ field: "name", ...column }];
      r.screen(projectionList("product-list", "shop:query:products", columns));
    });

  test.each<[object]>([
    [{ pillField: "state", pillToneField: "tone" }],
    [{ display: "badge", badgeDetailField: "state" }],
    [{ iconField: "state", iconToneField: "tone" }],
  ])("accepts %j", (column) => {
    expect(projecting(column)).not.toThrow();
  });

  test.each<[string, object]>([
    ["list/pill-tone-without-pill", { pillToneField: "tone" }],
    ["list/pill-with-display", { pillField: "state", display: "badge" }],
    ["list/badge-detail-without-badge", { badgeDetailField: "state" }],
    ["list/icon-tone-without-icon", { iconToneField: "tone" }],
  ])("%s: rejects %j", (ruleId, column) => {
    expect(ruleIdsOf(projecting(column))).toEqual([ruleId]);
  });

  test("sortable on a column only applies to relatedList columns", () => {
    expect(projecting({ sortable: true })).toThrow(/column "name" sets sortable/);
    const entityList = booting("demo", (r) => {
      r.entity(sortableItem);
      r.screen(listScreen("item-list", "item", [{ field: "name", sortable: true }], BY_NAME));
    });
    expect(entityList).toThrow(/entity field instead/);
  });
});

test.each([
  [
    "sortNulls without sortable",
    { sortNulls: "last" },
    /receivedAt.*sortNulls without sortable: true/,
  ],
  ["sortNulls on a sortable field", { sortable: true, sortNulls: "last" }, undefined],
  ["a field without sortNulls", {}, undefined],
] as const)("validateSortNulls — %s", (_name, options, message) => {
  const feature = defineFeature("leads", (r) => {
    const fields = { receivedAt: createTimestampField(options) };
    r.entity(createEntity({ name: "lead", table: "leads", fields }));
  });
  const validated = expect(() => validateSortNulls(feature));
  return message ? validated.toThrow(message) : validated.not.toThrow();
});

describe("validateBoot — list emptyState action", () => {
  type EmptyState = NonNullable<EntityListScreenDefinition["emptyState"]>;
  type Action = NonNullable<EmptyState["action"]>;

  const hosting = (host: "entityList" | "relatedList", action: Action) =>
    booting("shop", (r) => {
      const emptyState = { title: "shop.empty.title", action };
      for (const name of ["order:detail", "order:payments"]) r.queryHandler(stubQuery(name));
      r.writeHandler(stubWrite("sync"));
      r.entity(textEntity("order", ["name"]));
      const hosts = {
        entityList: listScreen("order-list", "order", ["name"], { emptyState }),
        relatedList: {
          id: "order-detail",
          type: "projectionDetail",
          query: "shop:query:order:detail",
          layout: {
            sections: [
              {
                kind: "relatedList",
                title: "Payments",
                query: "shop:query:order:payments",
                columns: ["amount"],
                emptyState,
              },
            ],
          },
        },
      } as const;
      r.screen(hosts[host]);
    });
  const write = (handler: string, id = "create"): Action => ({
    kind: "writeHandler",
    id,
    label: "x",
    handler: `shop:write:${handler}`,
  });
  const navigate = (screen: string, rest: object = {}): Action => ({
    kind: "navigate",
    id: "create",
    label: "x",
    screen,
    ...rest,
  });

  test.each([
    ["without a resolvable icon (the button draws none)", "custom-thing"],
    ["whose id resolves a default icon", "create"],
  ])("boots with a registered handler %s", (_name, id) => {
    expect(hosting("entityList", write("sync", id))).not.toThrow();
  });

  test.each(["entityList", "relatedList"] as const)("rejects dead targets on %s", (host) => {
    expect(hosting(host, write("ghost"))).toThrow(
      /emptyState action "create" handler "shop:write:ghost" is not a registered write-handler/,
    );
    expect(hosting(host, navigate("ghost-screen"))).toThrow(
      /emptyState action "create" navigate-target "ghost-screen" does not resolve/,
    );
  });

  test("rejects navigate params", () => {
    const params = { pick: ["name"] };
    expect(hosting("entityList", navigate("order-list", { params }))).toThrow(
      /emptyState action "create" sets params/,
    );
  });
});

describe("validateBoot — entityList.expandableRow", () => {
  type Row = Partial<EntityListExpandableRow>;

  const markPosted = {
    kind: "writeHandler",
    id: "mark-posted",
    label: "Mark posted",
    handler: "campaigns:write:mark-posted",
  } as const;
  const expanding = (
    override: Row,
    screen: Partial<EntityListScreenDefinition> = { pagination: false },
  ) =>
    booting("campaigns", (r) => {
      const launched = createDerivedField({
        valueType: "boolean",
        derive: (row) => row["name"] !== "",
      });
      const fields = { name: plaintextText };
      r.entity(createEntity({ name: "campaign", fields, derivedFields: { launched } }));
      const outputSchema = z.object({
        rows: z.array(z.object({ id: z.string(), datum: z.string() })),
        nextCursor: z.string().nullable(),
      });
      r.queryHandler(stubQuery("post:list", { outputSchema }));
      r.writeHandler(stubWrite("mark-posted"));
      const expandableRow: EntityListExpandableRow = {
        kind: "relatedList",
        title: "Posts",
        query: "campaigns:query:post:list",
        parentParam: "campaign",
        columns: ["datum"],
        rowActions: [markPosted],
        ...override,
      };
      r.screen(listScreen("campaign-list", "campaign", ["name"], { ...screen, expandableRow }));
    });
  const toolbar = (field: string, eq: string | boolean): Row => ({
    toolbarActions: [{ ...markPosted, visible: { field, eq } }],
  });

  test.each<[string, Row]>([
    ["a valid expandableRow", {}],
    ["a toolbar condition on a derived field of the host entity", toolbar("launched", true)],
    ["an entity that resolves to a registered entity", { entity: "campaign" }],
    ["a registered arrange handler", { arrange: { handler: "campaigns:write:mark-posted" } }],
  ])("%s boots", (_name, override) => {
    expect(expanding(override)).not.toThrow();
  });

  test.each<[RegExp, Row]>([
    [
      /expandableRow "Posts" query "campaigns:query:post:ghost" is not a registered/,
      { query: "campaigns:query:post:ghost" },
    ],
    [
      /expandableRow "Posts" column "ghost-column" is not present in query "campaigns:query:post:list"'s outputSchema/,
      { columns: ["ghost-column"] },
    ],
    [
      /expandableRow "Posts" rowAction "mark-posted" handler "campaigns:write:ghost"/,
      { rowActions: [{ ...markPosted, handler: "campaigns:write:ghost" }] },
    ],
    // Sub-list rows are query rows, so an entity target needs an entityId.
    [
      /entityList expandableRow\) rowAction "open" navigate-target entity "campaign"/,
      { rowActions: [{ kind: "navigate", id: "open", label: "Open", entity: "campaign" }] },
    ],
    [
      /expandableRow "Posts": declares both parentFilter and parentParam/,
      { parentFilter: { field: "campaign" }, parentParam: "campaign" },
    ],
    [
      /column "datum" renderer is a function/,
      // kumiko-lint-ignore as-cast intentional type violation under test
      { columns: [{ field: "datum", renderer: ((v: unknown) => String(v)) as never }] },
    ],
    [/toolbarAction "mark-posted".*"ghost"/, toolbar("ghost", "x")],
    [/expandableRow "Posts" entity targets entity "ghost"/, { entity: "ghost" }],
    [
      /expandableRow\.arrange handler "campaigns:write:ghost" is not a registered write-handler/,
      { arrange: { handler: "campaigns:write:ghost" } },
    ],
  ])("%p", (message, override) => {
    expect(expanding(override)).toThrow(message);
  });

  test.each<[string, Partial<EntityListScreenDefinition>]>([
    ["unset", {}],
    ['"pages"', { pagination: "pages" }],
    ['"infinite"', { pagination: "infinite" }],
  ])("arrange with pagination %s throws", (_name, screen) => {
    const arranged = { arrange: { handler: "campaigns:write:mark-posted" } };
    expect(expanding(arranged, screen)).toThrow(/sets expandableRow\.arrange on a paged list/);
  });
});

describe.each(["projectionList", "entityList"] as const)(
  "validateBoot — %s toolbar action visibleWhen",
  (listType) => {
    const gated = (gate: Partial<DashboardPanelVisibility>, schema: z.ZodType = z.object({})) =>
      rawBooting("demo", (r) => {
        r.entity(sortableItem);
        r.queryHandler(stubQuery("item:rows"));
        r.queryHandler(stubQuery("item:gate", { schema }));
        r.writeHandler(stubWrite("item:sync"));
        const visibleWhen = {
          query: "demo:query:item:gate",
          field: "canCreate",
          eq: true,
          ...gate,
        };
        const handler = "demo:write:item:sync";
        const sync = { kind: "writeHandler", id: "sync", label: "demo:sync", handler } as const;
        const toolbarActions = [{ ...sync, visibleWhen }];
        r.screen(
          {
            projectionList: projectionList("item-list", "demo:query:item:rows", ["name"], {
              toolbarActions,
            }),
            entityList: listScreen("item-list", "item", ["name"], { ...BY_NAME, toolbarActions }),
          }[listType],
        );
        translate(r, "screen:item-list.title", "demo:sync", "demo:entity:item:field:name");
      });

    test("accepts a registered gate query", () => {
      expect(gated({})).not.toThrow();
    });

    test("rejects a dead query, an empty field and a query that requires input", () => {
      expect(gated({ query: "demo:query:item:ghost" })).toThrow(
        /toolbarAction "sync" visibleWhen query "demo:query:item:ghost" is not a registered/,
      );
      expect(gated({ field: "" })).toThrow(
        /toolbarAction "sync" visibleWhen needs a non-empty query and field/,
      );
      expect(gated({}, z.object({ id: z.string() }))).toThrow(
        /toolbarAction "sync" visibleWhen query "demo:query:item:gate" requires input/,
      );
    });
  },
);
