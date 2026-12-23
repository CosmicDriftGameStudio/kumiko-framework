import { describe, expect, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  ProjectionDetailScreenDefinition,
  RecordHeaderSubtitlePart,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { definePagedQueryHandler, defineQueryHandler } from "../define-handler.ts";
import {
  booting,
  projectionDetail,
  projectionList,
  stubQuery,
  textEntity,
} from "./boot-fixtures.ts";

const rowSchema = z.object({ id: z.string(), name: z.string() });
const paged = <TRow extends z.ZodType>(row: TRow) =>
  z.object({ rows: z.array(row), nextCursor: z.string().nullable() });
const pagedSchema = paged(rowSchema);

// Handlers never run at boot, so only the declared outputSchema matters.
const query = (name: string, outputSchema: z.ZodType) => stubQuery(name, { outputSchema });

type ListColumn = string | { field: string; label: string; virtual?: boolean };

type ListQuery = ReturnType<typeof query> | ReturnType<typeof pagedHandler>;

const listBoot = (handler: ListQuery, column: ListColumn) =>
  booting("catalog", (r) => {
    r.queryHandler(handler);
    r.screen(projectionList("items", "catalog:query:items:list", [column]));
  });

const listQuery = query("items:list", pagedSchema);
const pagedHandler = (outputSchema: z.ZodType) =>
  definePagedQueryHandler({
    ...stubQuery("items:list"),
    handler: async () => ({ rows: [], nextCursor: null }),
    outputSchema,
  });
const tagsColumn = { field: "tags-chip", label: "catalog:screen:items.col.tags" };

type DetailScreen = Partial<ProjectionDetailScreenDefinition>;

const tenantDetail = (screen: DetailScreen) =>
  projectionDetail("tenant-detail", "app:query:tenant:detail", ["id"], screen);

const detailBoot = (shape: z.ZodRawShape, screen: DetailScreen) =>
  booting("app", (r) => {
    r.queryHandler(query("tenant:detail", z.object(shape)));
    r.screen(tenantDetail(screen));
  });

const idAndName = { id: z.string(), name: z.string() };

describe("validateBoot query output schema column refs", () => {
  test.each<[string, ListQuery, ListColumn, RegExp]>([
    [
      "column not in the paged query's row shape",
      listQuery,
      "ghost-field",
      /column "ghost-field" is not present in query "catalog:query:items:list"'s outputSchema/,
    ],
    [
      "a label alone does not exempt a column that is not in the row shape",
      listQuery,
      tagsColumn,
      /column "tags-chip" is not present/,
    ],
    [
      "definePagedQueryHandler threads outputSchema through",
      pagedHandler(pagedSchema),
      "ghost-field",
      /column "ghost-field" is not present in query "catalog:query:items:list"'s outputSchema/,
    ],
    [
      // The row schema passed directly would otherwise skip every column check.
      "paged handler's outputSchema missing the rows envelope",
      pagedHandler(rowSchema),
      "name",
      /paged handler.*outputSchema does not describe the paged envelope.*no "rows" field/,
    ],
    [
      "non-paged handler declaring the row shape, at the projectionList usage",
      query("items:list", rowSchema),
      "ghost-field",
      /Screen "items" \(projectionList\) uses query "catalog:query:items:list" as a list source.*no "rows" field/,
    ],
  ])("projectionList throws: %s", (_name, handler, column, error) => {
    expect(listBoot(handler, column)).toThrow(error);
  });

  test.each<[string, ListQuery, ListColumn]>([
    ["column present in the row shape", listQuery, "name"],
    ["column marked virtual", listQuery, { ...tagsColumn, virtual: true }],
    [
      "loose row schema (extra keys are legitimate)",
      query("items:list", paged(z.looseObject({ id: z.string() }))),
      "dynamic-key",
    ],
    ["no declared outputSchema", stubQuery("items:list"), "anything-goes"],
    [
      "outputSchema that isn't a ZodObject (union)",
      query("items:list", z.union([pagedSchema, z.null()])),
      "anything-goes",
    ],
    ["paged handler wrapped in the rows envelope", pagedHandler(pagedSchema), "name"],
  ])("projectionList boots: %s", (_name, handler, column) => {
    expect(listBoot(handler, column)).not.toThrow();
  });

  test("a row-shape outputSchema is fine when no list surface uses it", () => {
    const boot = booting("catalog", (r) => {
      r.queryHandler(query("items:get", rowSchema));
    });
    expect(boot).not.toThrow();
  });

  const relatedRows = (rowShape: z.ZodRawShape) => paged(z.object(rowShape));

  test("relatedList column not in the query's row shape throws", () => {
    const boot = booting("app", (r) => {
      r.queryHandler(query("rent:detail", z.object({ description: z.string() })));
      r.queryHandler(query("rent:payments", relatedRows({ amount: z.number() })));
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: {
          sections: [
            {
              kind: "relatedList",
              title: "Payments",
              query: "app:query:rent:payments",
              columns: ["ghost-amount"],
            },
          ],
        },
      });
    });
    expect(boot).toThrow(
      /relatedList section "Payments" column "ghost-amount" is not present in query "app:query:rent:payments"'s outputSchema/,
    );
  });

  // toolbarAction visible/params are resolved against the detail's own record, not the rows.
  const toolbarBoot = (detailShape: z.ZodRawShape, action: object) =>
    booting("app", (r) => {
      r.queryHandler(query("lease:detail", z.object(detailShape)));
      r.queryHandler(query("lease:positions", relatedRows({ id: z.string() })));
      r.screen({
        id: "lease-detail",
        type: "projectionDetail",
        query: "app:query:lease:detail",
        layout: {
          sections: [
            {
              kind: "relatedList",
              title: "Positions",
              query: "app:query:lease:positions",
              columns: ["id"],
              toolbarActions: [
                {
                  kind: "navigate",
                  id: "create",
                  label: "Add position",
                  screen: "position-create",
                  ...action,
                },
              ],
            },
          ],
        },
      });
    });

  test("relatedList toolbarAction visible.field not in the detail's outputSchema throws", () => {
    const boot = toolbarBoot(
      { id: z.string(), status: z.string() },
      { visible: { field: "ghost-status", eq: "active" } },
    );
    expect(boot).toThrow(
      /toolbarAction "create" visible\.field references unknown field "ghost-status"/,
    );
  });

  test("relatedList toolbarAction params source not in the detail's outputSchema throws", () => {
    const boot = toolbarBoot({ id: z.string() }, { params: { map: { leaseId: "ghost-id" } } });
    expect(boot).toThrow(/toolbarAction "create" params references unknown field "ghost-id"/);
  });

  test("relatedList toolbarAction visible/params present in the outputSchema boots", () => {
    const boot = toolbarBoot(
      { id: z.string(), status: z.string() },
      { visible: { field: "status", eq: "active" }, params: { map: { leaseId: "id" } } },
    );
    expect(boot).not.toThrow();
  });

  const balanceLabel = "app:screen:tenant-detail.metric.balance";
  const ghostLabel = "app:screen:tenant-detail.metric.ghost-metric";

  test.each<[string, z.ZodRawShape, DetailScreen, RegExp]>([
    [
      "header.title",
      idAndName,
      { header: { title: "ghost-title" } },
      /header\.title references field "ghost-title" which is not present in query "app:query:tenant:detail"'s outputSchema/,
    ],
    [
      "header.status",
      idAndName,
      { header: { title: "name", status: "ghost-status" } },
      /header\.status references field "ghost-status"/,
    ],
    [
      "metrics",
      { id: z.string(), balance: z.number() },
      {
        metrics: [
          { field: "balance", label: balanceLabel },
          { field: "ghost-metric", label: ghostLabel },
        ],
        fieldLabels: { balance: balanceLabel, "ghost-metric": ghostLabel },
      },
      /metrics references field "ghost-metric" which is not present in query "app:query:tenant:detail"'s outputSchema/,
    ],
  ])("projectionDetail %s referencing an unknown field throws", (_name, shape, screen, error) => {
    expect(detailBoot(shape, screen)).toThrow(error);
  });

  test("projectionDetail header + metrics present in the outputSchema boots", () => {
    const boot = detailBoot(
      { ...idAndName, balance: z.number() },
      {
        header: { title: "name" },
        metrics: [{ field: "balance", label: balanceLabel }],
        fieldLabels: { balance: balanceLabel },
      },
    );
    expect(boot).not.toThrow();
  });

  test("defineQueryHandler threads outputSchema through", () => {
    const boot = booting("catalog", (r) => {
      r.queryHandler(
        defineQueryHandler({
          ...stubQuery("items:detail"),
          schema: z.object({ id: z.string() }),
          outputSchema: z.object(idAndName),
          handler: async () => ({ id: "1", name: "x" }),
        }),
      );
      r.screen({
        id: "item-detail",
        type: "projectionDetail",
        query: "catalog:query:items:detail",
        layout: { sections: [{ fields: ["id"] }] },
        header: { title: "ghost-name" },
      });
    });
    expect(boot).toThrow(
      /header\.title references field "ghost-name" which is not present in query "catalog:query:items:detail"'s outputSchema/,
    );
  });

  describe("projectionDetail recordTitleField", () => {
    test("an unknown field throws", () => {
      expect(detailBoot(idAndName, { recordTitleField: "ghost" })).toThrow(
        /recordTitleField references field "ghost" which is not present in query "app:query:tenant:detail"'s outputSchema/,
      );
    });

    test("a field of the outputSchema passes", () => {
      expect(detailBoot(idAndName, { recordTitleField: "name" })).not.toThrow();
    });

    test("combined with header throws", () => {
      const screen = { recordTitleField: "name", header: { title: "name" } };
      expect(detailBoot(idAndName, screen)).toThrow(/sets both header and recordTitleField/);
    });
  });

  describe("projectionDetail header.subtitle parts", () => {
    type Subtitle = {
      readonly subtitle: string | readonly RecordHeaderSubtitlePart[];
      readonly subtitleHref?: string;
    };

    // "unit" has a detailFor screen, so a part may navigate to it.
    const subtitleBoot = (header: Subtitle) =>
      booting("app", (r) => {
        r.entity(textEntity("unit", ["name"]));
        r.queryHandler(stubQuery("unit:detail", { result: { id: "1" } }));
        r.screen(
          tenantDetail({ id: "unit-detail", detailFor: "unit", query: "app:query:unit:detail" }),
        );
        r.queryHandler(
          query(
            "tenant:detail",
            z.object({ ...idAndName, unitName: z.string(), unitId: z.string() }),
          ),
        );
        r.screen(tenantDetail({ header: { title: "name", ...header } }));
      });

    const unitPart = { field: "unitName", navigate: { entity: "unit", entityId: "unitId" } };

    test("parts with known fields and a resolvable entity target boot cleanly", () => {
      expect(subtitleBoot({ subtitle: ["name", unitPart] })).not.toThrow();
    });

    test.each<[string, Subtitle, RegExp]>([
      [
        "a part field missing from the outputSchema",
        { subtitle: [{ field: "ghost" }] },
        /header\.subtitle references field "ghost" which is not present/,
      ],
      [
        "a part navigate.entityId missing from the outputSchema",
        { subtitle: [{ field: "unitName", navigate: { entity: "unit", entityId: "ghostId" } }] },
        /header\.subtitle references field "ghostId" which is not present/,
      ],
      [
        "a subtitleHref field missing from the outputSchema",
        { subtitle: "unitName", subtitleHref: "ghostUrl" },
        /header\.subtitleHref references field "ghostUrl" which is not present/,
      ],
      [
        "subtitleHref together with a list",
        { subtitle: ["unitName"], subtitleHref: "unitId" },
        /subtitleHref only works with the string form/,
      ],
      [
        "the same field listed twice",
        { subtitle: ["unitName", unitPart] },
        /lists field "unitName" twice/,
      ],
      [
        "a tab-only navigate on a part",
        { subtitle: [{ field: "unitName", navigate: { tab: "overview" } }] },
        /tab-only navigate has no link target/,
      ],
      [
        "a part navigate to an entity without a detailFor screen",
        { subtitle: [{ field: "unitName", navigate: { entity: "garage", entityId: "unitId" } }] },
        /has no screen declaring detailFor: "garage"/,
      ],
    ])("%s throws", (_name, header, error) => {
      expect(subtitleBoot(header)).toThrow(error);
    });
  });

  describe("projectionDetail layout section fields", () => {
    const sectionBoot = (section: { fields: readonly string[]; countField?: string }) =>
      detailBoot(
        { ...idAndName, openCount: z.number() },
        { layout: { sections: [{ title: "Main", ...section }] } },
      );

    test("a section field missing from the outputSchema throws", () => {
      expect(sectionBoot({ fields: ["id", "ghost-field"] })).toThrow(
        /section "Main" references field "ghost-field" which is not present in query "app:query:tenant:detail"'s outputSchema/,
      );
    });

    test("section fields present in the outputSchema pass", () => {
      expect(sectionBoot({ fields: ["id", "name"] })).not.toThrow();
    });

    test("a section countField missing from the outputSchema throws", () => {
      expect(sectionBoot({ fields: ["id"], countField: "ghostCount" })).toThrow(
        /section "Main" countField references field "ghostCount" which is not present/,
      );
    });

    test("a section countField present in the outputSchema passes", () => {
      expect(sectionBoot({ fields: ["id"], countField: "openCount" })).not.toThrow();
    });

    const facetBoot = (optionTonesField: string) =>
      booting("app", (r) => {
        const detailSchema = z.object({
          id: z.string(),
          langTones: z.record(z.string(), z.string()),
        });
        r.queryHandler(query("tenant:detail", detailSchema));
        r.queryHandler({
          ...query("tenant:rows", relatedRows({ id: z.string(), lang: z.string() })),
          schema: z.object({ filters: z.unknown().optional() }),
        });
        r.screen({
          id: "tenant-detail",
          type: "projectionDetail",
          query: "app:query:tenant:detail",
          layout: {
            sections: [
              {
                kind: "relatedList",
                title: "Rows",
                query: "app:query:tenant:rows",
                columns: ["lang"],
                facets: [
                  {
                    field: "lang",
                    type: "select",
                    label: "Language",
                    display: "chips",
                    optionTonesField,
                    options: [{ value: "pt", label: "PT" }],
                  },
                ],
              },
            ],
          },
        } as never);
      });

    test("a relatedList facet optionTonesField missing from the detail outputSchema throws", () => {
      expect(facetBoot("ghostTones")).toThrow(
        /facet "lang" optionTonesField references field "ghostTones" which is not present/,
      );
    });

    test("a relatedList facet optionTonesField present in the detail outputSchema passes", () => {
      expect(facetBoot("langTones")).not.toThrow();
    });
  });
});

describe("validateBoot query output schema dashboard refs", () => {
  type Panel = DashboardScreenDefinition["panels"][number];

  const dashboardBoot = (queryName: string, outputSchema: z.ZodType, panel: Panel) =>
    booting("demo", (r) => {
      r.queryHandler(query(queryName, outputSchema));
      r.screen({ id: "overview", type: "dashboard", panels: [panel] });
    });

  const valueSchema = z.object({ value: z.string() });

  test("stat panel valueField referencing an unknown field throws", () => {
    const boot = dashboardBoot("open-count", valueSchema, {
      kind: "stat",
      id: "open",
      label: "demo:dashboard:panel:open",
      query: "demo:query:open-count",
      valueField: "ghost-value",
    });
    expect(boot).toThrow(
      /panel "open" valueField references field "ghost-value" which is not present in query "demo:query:open-count"'s outputSchema/,
    );
  });

  test("stat-group child deltaField referencing an unknown field throws", () => {
    const boot = dashboardBoot("net-worth", valueSchema, {
      kind: "stat-group",
      id: "net-worth",
      label: "demo:dashboard:group:net-worth",
      stats: [
        {
          kind: "stat",
          id: "assets",
          label: "demo:dashboard:panel:assets",
          query: "demo:query:net-worth",
          valueField: "value",
          deltaField: "ghost-delta",
        },
      ],
    });
    expect(boot).toThrow(
      /stat-group.*deltaField references field "ghost-delta"|panel "assets" deltaField references field "ghost-delta"/,
    );
  });

  test("list panel column not in the query's row shape throws", () => {
    const boot = dashboardBoot("next-events", paged(z.object({ title: z.string() })), {
      kind: "list",
      id: "events",
      label: "demo:dashboard:panel:events",
      query: "demo:query:next-events",
      columns: ["ghost-title"],
    });
    expect(boot).toThrow(
      /panel "events" column "ghost-title" is not present in query "demo:query:next-events"'s outputSchema/,
    );
  });

  const base = { id: "p", label: "demo:dashboard:panel:p", query: "demo:query:overview" } as const;
  const statsSchema = z.object({ stats: z.object({ open: z.number() }) });
  const statBoot = (valueField: string, resultField: string) =>
    dashboardBoot("overview", statsSchema, { ...base, kind: "stat", valueField, resultField });

  test("stat panel reads valueField from the schema of its resultField", () => {
    expect(statBoot("open", "stats")).not.toThrow();
  });

  test("resultField missing from the outputSchema throws", () => {
    expect(statBoot("open", "ghost")).toThrow(/resultField references field "ghost"/);
  });

  test("valueField missing from the schema of resultField throws", () => {
    expect(statBoot("closed", "stats")).toThrow(
      /valueField references field "closed" which is not present/,
    );
  });

  test("list panel checks columns against the paged schema of its resultField", () => {
    const listPanelBoot = (column: string) =>
      dashboardBoot("overview", z.object({ recent: pagedSchema }), {
        ...base,
        kind: "list",
        columns: [column],
        resultField: "recent",
      });
    expect(listPanelBoot("ghost-name")).toThrow(/column "ghost-name"/);
    expect(listPanelBoot("name")).not.toThrow();
  });
});
