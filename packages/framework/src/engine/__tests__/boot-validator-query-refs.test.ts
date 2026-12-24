import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type {
  ListColumnSpec,
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { definePagedQueryHandler, defineQueryHandler } from "../define-handler.ts";
import {
  booting,
  listScreen,
  projectionDetail,
  projectionList,
  stubQuery,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";

type Obj = Record<string, unknown>;
type ScreenFor = (name: string) => ScreenDefinition;
type Header = NonNullable<ProjectionDetailScreenDefinition["header"]>;

const DETAIL = "app:query:detail";
const ROWS = "app:query:rows";
const GHOST = "app:query:ghost";

const idAndName = { id: z.string(), name: z.string() };
const rowSchema = z.object(idAndName);
const paged = <TRow extends z.ZodType>(row: TRow) =>
  z.object({ rows: z.array(row), nextCursor: z.string().nullable() });
const pagedSchema = paged(rowSchema);
const detailSchema = rowSchema.extend({
  stats: z.object({ open: z.number() }),
  recent: pagedSchema,
});

// Handlers never run at boot, so only the declared outputSchema matters.
const query = <const TName extends string>(name: TName, outputSchema: z.ZodType) =>
  stubQuery(name, { outputSchema, schema: z.object({ filters: z.unknown().optional() }) });

/** Boots `screen` in a feature with a detail query, a paged query and the entity "unit". */
const shown = (screen: ScreenDefinition) =>
  booting("app", (r) => {
    r.queryHandler(query("detail", detailSchema));
    r.queryHandler(query("rows", pagedSchema));
    r.entity(textEntity("unit", ["name"], "Units"));
    r.screen(projectionDetail("unit-detail", DETAIL, ["id"], { detailFor: "unit" }));
    r.screen(screen);
  });

const detail = (rest: Partial<ProjectionDetailScreenDefinition>) =>
  projectionDetail("tenant-detail", DETAIL, ["id"], rest);
// One cast for all sections and panels, because many cases are deliberately invalid shapes.
const section = (fields: Obj) =>
  detail({
    layout: { sections: [fields] } as unknown as ProjectionDetailScreenDefinition["layout"],
  });
const related = (rest: Obj) =>
  section({ kind: "relatedList", title: "Payments", query: ROWS, columns: ["name"], ...rest });
const toolbar = (rest: Obj) =>
  related({
    toolbarActions: [
      { kind: "navigate", id: "create", label: "Add", screen: "unit-detail", ...rest },
    ],
  });
const panel = (kind: string, rest: Obj) =>
  ({
    id: "overview",
    type: "dashboard",
    panels: [{ kind, id: "open", label: "app:panel:open", ...rest }],
  }) as unknown as ScreenDefinition;
const stat = (rest: Obj) => panel("stat", { query: DETAIL, valueField: "name", ...rest });
const statGroup = (rest: Obj) => {
  const child = { kind: "stat", id: "assets", label: "app:panel:assets" };
  return panel("stat-group", { stats: [{ ...child, query: DETAIL, valueField: "name", ...rest }] });
};
const table = (columns: readonly ListColumnSpec[]) => projectionList("items", ROWS, columns);

describe("validateBoot query output schema refs", () => {
  test.each<[string, ScreenFor]>([
    ["header.title", (field) => detail({ header: { title: field } })],
    ["header.status", (field) => detail({ header: { title: "name", status: field } })],
    ["header.subtitle", (field) => detail({ header: { title: "name", subtitle: [{ field }] } })],
    [
      "header.subtitle",
      (entityId) =>
        detail({
          header: {
            title: "name",
            subtitle: ["id", { field: "name", navigate: { entity: "unit", entityId } }],
          },
        }),
    ],
    [
      "header.subtitleHref",
      (field) => detail({ header: { title: "name", subtitle: "name", subtitleHref: field } }),
    ],
    [
      "metrics",
      (field) =>
        detail({
          metrics: [
            { field: "id", label: "app:metric:id" },
            { field, label: "app:m" },
          ],
        }),
    ],
    ["recordTitleField", (field) => detail({ recordTitleField: field })],
    ['section "Main"', (field) => section({ title: "Main", fields: ["id", field] })],
    [
      'section "Main" countField',
      (field) => section({ title: "Main", fields: ["id"], countField: field }),
    ],
    [
      'facet "name" optionTonesField',
      (field) => {
        const options = [{ value: "pt", label: "PT" }];
        const facet = { field: "name", type: "select", label: "Language", display: "chips" };
        return related({ facets: [{ ...facet, options, optionTonesField: field }] });
      },
    ],
    ['panel "open" valueField', (field) => stat({ valueField: field })],
    ['panel "assets" deltaField', (field) => statGroup({ deltaField: field })],
  ])("%s must name a field of the outputSchema", (subject, screenFor) => {
    expect(shown(screenFor("ghost"))).toThrow(
      `${subject} references field "ghost" which is not present in query "${DETAIL}"'s outputSchema`,
    );
    expect(shown(screenFor("name"))).not.toThrow();
  });

  test.each<[string, string, ScreenFor]>([
    ["", ROWS, (field) => table([field])],
    ['relatedList section "Payments" ', ROWS, (field) => related({ columns: [field] })],
    ['panel "open" ', ROWS, (field) => panel("list", { query: ROWS, columns: [field] })],
    [
      'panel "open" ',
      DETAIL,
      (field) => panel("list", { query: DETAIL, columns: [field], resultField: "recent" }),
    ],
  ])("%scolumn must be in the row shape of %s", (where, source, screenFor) => {
    expect(shown(screenFor("ghost"))).toThrow(
      `${where}column "ghost" is not present in query "${source}"'s outputSchema`,
    );
    expect(shown(screenFor("name"))).not.toThrow();
  });

  test("a label alone does not exempt a column, virtual: true does", () => {
    const tags = { field: "tags-chip", label: "app:screen:items.col.tags" };
    expect(shown(table([tags]))).toThrow(/column "tags-chip" is not present/);
    expect(shown(table([{ ...tags, virtual: true }]))).not.toThrow();
  });

  // Both are resolved against the detail's own record, not the rows.
  test.each<[string, ScreenFor]>([
    ["visible.field", (field) => toolbar({ visible: { field, eq: "active" } })],
    ["params", (field) => toolbar({ params: { map: { leaseId: field } } })],
  ])("relatedList toolbarAction %s must name a field of the detail", (what, screenFor) => {
    expect(shown(screenFor("ghost"))).toThrow(
      `toolbarAction "create" ${what} references unknown field "ghost"`,
    );
    expect(shown(screenFor("name"))).not.toThrow();
  });

  test("a stat panel reads valueField from the schema of its resultField", () => {
    expect(shown(stat({ valueField: "open", resultField: "stats" }))).not.toThrow();
    expect(shown(stat({ valueField: "open", resultField: "ghost" }))).toThrow(
      /resultField references field "ghost"/,
    );
    expect(shown(stat({ valueField: "closed", resultField: "stats" }))).toThrow(
      /valueField references field "closed" which is not present/,
    );
  });

  test("recordTitleField cannot be combined with header", () => {
    expect(shown(detail({ recordTitleField: "name", header: { title: "name" } }))).toThrow(
      /sets both header and recordTitleField/,
    );
  });

  test.each<[RegExp, Omit<Header, "title">]>([
    [/subtitleHref only works with the string form/, { subtitle: ["name"], subtitleHref: "id" }],
    [/lists field "name" twice/, { subtitle: ["name", { field: "name" }] }],
    [
      /tab-only navigate has no link target/,
      { subtitle: [{ field: "name", navigate: { tab: "overview" } }] },
    ],
    [
      /has no screen declaring detailFor: "garage"/,
      { subtitle: [{ field: "name", navigate: { entity: "garage", entityId: "id" } }] },
    ],
  ])("%p: rejects %j", (message, header) => {
    expect(shown(detail({ header: { title: "name", ...header } }))).toThrow(message);
  });
});

describe("validateBoot query output schema of a handler", () => {
  type Handler = Parameters<FeatureRegistrar["queryHandler"]>[0];
  const listing = (handler: Handler, column = "ghost") =>
    booting("app", (r) => {
      r.queryHandler(handler);
      r.screen(table([column]));
    });
  const pagedHandler = (outputSchema: z.ZodType) =>
    definePagedQueryHandler({
      ...stubQuery("rows"),
      handler: async () => ({ rows: [], nextCursor: null }),
      outputSchema,
    });

  test("definePagedQueryHandler and defineQueryHandler thread outputSchema through", () => {
    expect(listing(pagedHandler(pagedSchema))).toThrow(
      /column "ghost" is not present in query "app:query:rows"'s outputSchema/,
    );
    expect(listing(pagedHandler(pagedSchema), "name")).not.toThrow();
    const plain = booting("app", (r) => {
      const handler = async () => ({ id: "1", name: "x" });
      r.queryHandler(defineQueryHandler({ ...query("detail", rowSchema), handler }));
      r.screen(detail({ header: { title: "ghost" } }));
    });
    expect(plain).toThrow(
      /header\.title references field "ghost" which is not present in query "app:query:detail"'s outputSchema/,
    );
  });

  test("a list source without the rows envelope is rejected", () => {
    // The row schema passed directly would otherwise skip every column check.
    expect(listing(pagedHandler(rowSchema), "name")).toThrow(
      /paged handler.*outputSchema does not describe the paged envelope.*no "rows" field/,
    );
    expect(listing(query("rows", rowSchema))).toThrow(
      /Screen "items" \(projectionList\) uses query "app:query:rows" as a list source.*no "rows" field/,
    );
  });

  test.each<[string, () => void]>([
    ["a loose row schema", listing(query("rows", paged(z.looseObject({ id: z.string() }))))],
    ["no declared outputSchema", listing(stubQuery("rows"))],
    ["an outputSchema that is a union", listing(query("rows", z.union([pagedSchema, z.null()])))],
    ["a row shape no list uses", booting("app", (r) => r.queryHandler(query("rows", rowSchema)))],
  ])("boots with %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });
});

describe("validateBoot query QN refs", () => {
  const filter = { id: "region", label: "app:filter:region", kind: "select", optionsQuery: GHOST };
  const filtered = { ...stat({}), filter } as unknown as ScreenDefinition;

  const replyWith = (option: "optionsQuery" | "optionsAvailabilityQuery") => {
    const tone = { type: "select", options: ["calm"], [option]: GHOST };
    const form = { kind: "writeForm", title: "Reply", handler: "app:write:reply" };
    return section({ ...form, fieldDefs: { tone }, fields: ["tone"] });
  };

  // projectionDetail, not entityEdit: screens.ts rejects relatedList there with its own error
  // before validateQueryRefs runs, so projectionDetail is the only type that reaches this check.
  test.each<[string, ScreenDefinition]>([
    ["query", projectionList("items", GHOST, ["name"])],
    ['relatedList section "Payments" query', related({ query: GHOST })],
    ['stat-group "open" child "assets" query', statGroup({ query: GHOST })],
    ['filter "region" query', filtered],
    ['writeForm section "Reply" select field "tone" optionsQuery query', replyWith("optionsQuery")],
    [
      'writeForm section "Reply" select field "tone" optionsAvailabilityQuery query',
      replyWith("optionsAvailabilityQuery"),
    ],
  ])("a dead %s throws", (where, screen) => {
    expect(shown(screen)).toThrow(`${where} "${GHOST}" is not a registered query-handler`);
  });

  test("a query registered by a different mounted feature does not throw", () => {
    const provider = defineFeature("app", (r) => r.queryHandler(stubQuery("rows")));
    const consumer = defineFeature("storefront", (r) => r.screen(table(["name"])));
    expect(() => validateBoot([provider, consumer])).not.toThrow();
  });
});

// A refEntity typo or an unmounted target feature would otherwise only break at render time.
describe("validateBoot refEntity targets", () => {
  const owner = (refEntity: string) => [{ field: "name", refEntity }];

  test.each<[string, ScreenFor]>([
    ["column", (target) => table(owner(target))],
    ['Screen "units" (entityList) column', (target) => listScreen("units", "unit", owner(target))],
    ['section "Payments" (relatedList) column', (target) => related({ columns: owner(target) })],
    ["field", (target) => section({ title: "Main", fields: owner(target) })],
    [
      'list-panel "open" column',
      (target) => panel("list", { query: ROWS, columns: owner(target) }),
    ],
  ])("%s refEntity must name a registered entity", (where, screenFor) => {
    expect(shown(screenFor("unti"))).toThrow(
      `${where} "name" (refEntity) targets entity "unti", which does not resolve to a registered entity. Known entities in feature "app": unit.`,
    );
    expect(shown(screenFor("unit"))).not.toThrow();
  });

  test("a cross-feature refEntity needs the feature mounted and an entity it has", () => {
    const owners = defineFeature("owners", (r) => {
      r.entity(textEntity("owner", ["name"], "Owners"));
    });
    const ledger = (refEntity: string) =>
      defineFeature("ledger", (r) => {
        r.queryHandler(stubQuery("rows"));
        r.screen(projectionList("items", "ledger:query:rows", owner(refEntity)));
      });
    expect(() => validateBoot([ledger("owners:owner"), owners])).not.toThrow();
    expect(() => validateBoot([ledger("owners:owner")])).toThrow(
      /column "name" \(refEntity\) targets entity "owners:owner", but feature "owners" is not mounted.*r\.requires\(\{ features: \["owners"\] \}\)/,
    );
    expect(() => validateBoot([ledger("owners:ownr"), owners])).toThrow(
      /targets entity "owners:ownr".*Known entities in feature "owners": owner\./,
    );
  });
});
