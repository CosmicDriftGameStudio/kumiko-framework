import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type {
  DashboardScreenDefinition,
  RecordHeaderSubtitlePart,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { definePagedQueryHandler, defineQueryHandler } from "../define-handler.ts";
import { createEntity, createTextField } from "../factories.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

const rowSchema = z.object({ id: z.string(), name: z.string() });
const pagedSchema = z.object({ rows: z.array(rowSchema), nextCursor: z.string().nullable() });

// Query handlers can declare `outputSchema` — the Zod shape of
// their return value — so the boot-validator can catch a typo in a screen's
// column/field references against a query's result instead of that typo
// surfacing as a silently-empty field at runtime.
describe("validateBoot query output schema column refs", () => {
  test("projectionList column not in the paged query's row shape throws", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler({
        name: "items:list",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: pagedSchema,
      });
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["ghost-field"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).toThrow(
      /column "ghost-field" is not present in query "catalog:query:items:list"'s outputSchema/,
    );
  });

  test("projectionList column present in the row shape does not throw", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler({
        name: "items:list",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: pagedSchema,
      });
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["name"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  function featureWithColumn(column: { field: string; label: string; virtual?: boolean }) {
    return defineFeature("catalog", (r) => {
      r.queryHandler({
        name: "items:list",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: pagedSchema,
      });
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: [column],
      });
      r.translations({
        keys: {
          "screen:items.title": { de: "Artikel", en: "Items" },
          "catalog:screen:items.col.tags": { de: "Tags", en: "Tags" },
        },
      });
    });
  }

  test("projectionList column marked virtual is exempt from the row shape check", () => {
    const feature = featureWithColumn({
      field: "tags-chip",
      label: "catalog:screen:items.col.tags",
      virtual: true,
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("a label alone does not exempt a projectionList column that is not in the row shape", () => {
    const feature = featureWithColumn({
      field: "tags-chip",
      label: "catalog:screen:items.col.tags",
    });
    expect(() => validateBoot([feature])).toThrow(/column "tags-chip" is not present/);
  });

  test("projectionList over a loose row schema skips the column check (extra keys are legitimate)", () => {
    const looseRowPaged = z.object({
      rows: z.array(z.looseObject({ id: z.string() })),
      nextCursor: z.string().nullable(),
    });
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler({
        name: "items:list",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: looseRowPaged,
      });
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["dynamic-key"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("projectionList without a declared outputSchema skips the column check entirely", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler({
        name: "items:list",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["anything-goes"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("projectionList outputSchema that isn't a ZodObject (e.g. a union) skips the column check", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler({
        name: "items:list",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.union([pagedSchema, z.null()]),
      });
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["anything-goes"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("relatedList column not in the query's row shape throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "rent:detail",
        schema: z.object({}),
        handler: async () => ({ description: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ description: z.string() }),
      });
      r.queryHandler({
        name: "rent:payments",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({
          rows: z.array(z.object({ amount: z.number() })),
          nextCursor: z.string().nullable(),
        }),
      });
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
    expect(() => validateBoot([feature])).toThrow(
      /relatedList section "Payments" column "ghost-amount" is not present in query "app:query:rent:payments"'s outputSchema/,
    );
  });

  test("relatedList toolbarAction visible.field not in the projectionDetail's own outputSchema throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "lease:detail",
        schema: z.object({}),
        handler: async () => ({ id: "1", status: "active" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ id: z.string(), status: z.string() }),
      });
      r.queryHandler({
        name: "lease:positions",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({
          rows: z.array(z.object({ id: z.string() })),
          nextCursor: z.string().nullable(),
        }),
      });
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
                  visible: { field: "ghost-status", eq: "active" },
                },
              ],
            },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /toolbarAction "create" visible\.field references unknown field "ghost-status"/,
    );
  });

  test("relatedList toolbarAction navigate params source field not in the projectionDetail's own outputSchema throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "lease:detail",
        schema: z.object({}),
        handler: async () => ({ id: "1" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ id: z.string() }),
      });
      r.queryHandler({
        name: "lease:positions",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({
          rows: z.array(z.object({ id: z.string() })),
          nextCursor: z.string().nullable(),
        }),
      });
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
                  params: { map: { leaseId: "ghost-id" } },
                },
              ],
            },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /toolbarAction "create" params references unknown field "ghost-id"/,
    );
  });

  test("relatedList toolbarAction visible/params present in the projectionDetail's own outputSchema does not throw", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "lease:detail",
        schema: z.object({}),
        handler: async () => ({ id: "1", status: "active" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ id: z.string(), status: z.string() }),
      });
      r.queryHandler({
        name: "lease:positions",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({
          rows: z.array(z.object({ id: z.string() })),
          nextCursor: z.string().nullable(),
        }),
      });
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
                  visible: { field: "status", eq: "active" },
                  params: { map: { leaseId: "id" } },
                },
              ],
            },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("projectionDetail header.title referencing an unknown field throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "tenant:detail",
        schema: z.object({}),
        handler: async () => ({ id: "1", name: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ id: z.string(), name: z.string() }),
      });
      r.screen({
        id: "tenant-detail",
        type: "projectionDetail",
        query: "app:query:tenant:detail",
        layout: { sections: [{ fields: ["id"] }] },
        header: { title: "ghost-title" },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /header\.title references field "ghost-title" which is not present in query "app:query:tenant:detail"'s outputSchema/,
    );
  });

  describe("projectionDetail recordTitleField", () => {
    function featureWithRecordTitleField(recordTitleField: string, withHeader = false) {
      return defineFeature("app", (r) => {
        r.queryHandler({
          name: "tenant:detail",
          schema: z.object({}),
          handler: async () => ({ id: "1", name: "x" }),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: z.object({ id: z.string(), name: z.string() }),
        });
        r.screen({
          id: "tenant-detail",
          type: "projectionDetail",
          query: "app:query:tenant:detail",
          layout: { sections: [{ fields: ["id"] }] },
          recordTitleField,
          ...(withHeader && { header: { title: "name" } }),
        });
      });
    }

    test("an unknown field throws", () => {
      expect(() => validateBoot([featureWithRecordTitleField("ghost")])).toThrow(
        /recordTitleField references field "ghost" which is not present in query "app:query:tenant:detail"'s outputSchema/,
      );
    });

    test("a field of the outputSchema passes", () => {
      expect(() => validateBoot([featureWithRecordTitleField("name")])).not.toThrow();
    });

    test("combined with header throws", () => {
      expect(() => validateBoot([featureWithRecordTitleField("name", true)])).toThrow(
        /sets both header and recordTitleField/,
      );
    });
  });

  describe("projectionDetail header.subtitle parts", () => {
    function subtitleFeature(header: {
      readonly title: string;
      readonly subtitle: string | readonly RecordHeaderSubtitlePart[];
      readonly subtitleHref?: string;
    }) {
      return defineFeature("app", (r) => {
        r.entity(
          createEntity({
            name: "unit",
            fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
          }),
        );
        r.queryHandler({
          name: "unit:detail",
          schema: z.object({}),
          handler: async () => ({ id: "1" }),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        });
        r.screen({
          id: "unit-detail",
          type: "projectionDetail",
          detailFor: "unit",
          query: "app:query:unit:detail",
          layout: { sections: [{ fields: ["id"] }] },
        });
        r.queryHandler({
          name: "tenant:detail",
          schema: z.object({}),
          handler: async () => ({ id: "1", name: "x", unitName: "u", unitId: "2" }),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: z.object({
            id: z.string(),
            name: z.string(),
            unitName: z.string(),
            unitId: z.string(),
          }),
        });
        r.screen({
          id: "tenant-detail",
          type: "projectionDetail",
          query: "app:query:tenant:detail",
          layout: { sections: [{ fields: ["id"] }] },
          header,
        });
      });
    }

    test("parts with known fields and a resolvable entity target boot cleanly", () => {
      const feature = subtitleFeature({
        title: "name",
        subtitle: ["name", { field: "unitName", navigate: { entity: "unit", entityId: "unitId" } }],
      });
      expect(() => validateBoot([feature])).not.toThrow();
    });

    test("a part field missing from the outputSchema throws", () => {
      const feature = subtitleFeature({ title: "name", subtitle: [{ field: "ghost" }] });
      expect(() => validateBoot([feature])).toThrow(
        /header\.subtitle references field "ghost" which is not present/,
      );
    });

    test("a part navigate.entityId missing from the outputSchema throws", () => {
      const feature = subtitleFeature({
        title: "name",
        subtitle: [{ field: "unitName", navigate: { entity: "unit", entityId: "ghostId" } }],
      });
      expect(() => validateBoot([feature])).toThrow(
        /header\.subtitle references field "ghostId" which is not present/,
      );
    });

    test("a subtitleHref field missing from the outputSchema throws", () => {
      const feature = subtitleFeature({
        title: "name",
        subtitle: "unitName",
        subtitleHref: "ghostUrl",
      });
      expect(() => validateBoot([feature])).toThrow(
        /header\.subtitleHref references field "ghostUrl" which is not present/,
      );
    });

    test("subtitleHref together with a list throws", () => {
      const feature = subtitleFeature({
        title: "name",
        subtitle: ["unitName"],
        subtitleHref: "unitId",
      });
      expect(() => validateBoot([feature])).toThrow(/subtitleHref only works with the string form/);
    });

    test("the same field listed twice throws", () => {
      const feature = subtitleFeature({
        title: "name",
        subtitle: [
          "unitName",
          { field: "unitName", navigate: { entity: "unit", entityId: "unitId" } },
        ],
      });
      expect(() => validateBoot([feature])).toThrow(/lists field "unitName" twice/);
    });

    test("a tab-only navigate on a part throws", () => {
      const feature = subtitleFeature({
        title: "name",
        subtitle: [{ field: "unitName", navigate: { tab: "overview" } }],
      });
      expect(() => validateBoot([feature])).toThrow(/tab-only navigate has no link target/);
    });

    test("a part navigate to an entity without a detailFor screen throws", () => {
      const feature = subtitleFeature({
        title: "name",
        subtitle: [{ field: "unitName", navigate: { entity: "garage", entityId: "unitId" } }],
      });
      expect(() => validateBoot([feature])).toThrow(/has no screen declaring detailFor: "garage"/);
    });
  });

  test("projectionDetail header.status referencing an unknown field throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "tenant:detail",
        schema: z.object({}),
        handler: async () => ({ id: "1", name: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ id: z.string(), name: z.string() }),
      });
      r.screen({
        id: "tenant-detail",
        type: "projectionDetail",
        query: "app:query:tenant:detail",
        layout: { sections: [{ fields: ["id"] }] },
        header: { title: "name", status: "ghost-status" },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/header\.status references field "ghost-status"/);
  });

  test("projectionDetail metrics referencing an unknown field throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "tenant:detail",
        schema: z.object({}),
        handler: async () => ({ id: "1", balance: 0 }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ id: z.string(), balance: z.number() }),
      });
      r.screen({
        id: "tenant-detail",
        type: "projectionDetail",
        query: "app:query:tenant:detail",
        layout: { sections: [{ fields: ["id"] }] },
        metrics: [
          { field: "balance", label: "app:screen:tenant-detail.metric.balance" },
          { field: "ghost-metric", label: "app:screen:tenant-detail.metric.ghost-metric" },
        ],
        fieldLabels: {
          balance: "app:screen:tenant-detail.metric.balance",
          "ghost-metric": "app:screen:tenant-detail.metric.ghost-metric",
        },
      });
      r.translations({
        keys: {
          "app:screen:tenant-detail.metric.balance": { de: "Saldo", en: "Balance" },
          "app:screen:tenant-detail.metric.ghost-metric": { de: "Geist", en: "Ghost" },
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /metrics references field "ghost-metric" which is not present in query "app:query:tenant:detail"'s outputSchema/,
    );
  });

  test("projectionDetail header + metrics all present in the outputSchema does not throw", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "tenant:detail",
        schema: z.object({}),
        handler: async () => ({ id: "1", name: "x", balance: 0 }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({
          id: z.string(),
          name: z.string(),
          balance: z.number(),
        }),
      });
      r.screen({
        id: "tenant-detail",
        type: "projectionDetail",
        query: "app:query:tenant:detail",
        layout: { sections: [{ fields: ["id"] }] },
        header: { title: "name" },
        metrics: [{ field: "balance", label: "app:screen:tenant-detail.metric.balance" }],
        fieldLabels: { balance: "app:screen:tenant-detail.metric.balance" },
      });
      r.translations({
        keys: { "app:screen:tenant-detail.metric.balance": { de: "Saldo", en: "Balance" } },
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("dashboard stat panel valueField referencing an unknown field throws", () => {
    const feature = defineFeature("demo", (r) => {
      r.queryHandler({
        name: "open-count",
        schema: z.object({}),
        handler: async () => ({ value: "0" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ value: z.string() }),
      });
      r.screen({
        id: "overview",
        type: "dashboard",
        panels: [
          {
            kind: "stat",
            id: "open",
            label: "demo:dashboard:panel:open",
            query: "demo:query:open-count",
            valueField: "ghost-value",
          },
        ],
      });
      r.translations({
        keys: { "demo:dashboard:panel:open": { de: "Offen", en: "Open" } },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /panel "open" valueField references field "ghost-value" which is not present in query "demo:query:open-count"'s outputSchema/,
    );
  });

  describe("dashboard panel resultField", () => {
    function overviewFeature(
      outputSchema: z.ZodType,
      panel: DashboardScreenDefinition["panels"][number],
    ) {
      return defineFeature("demo", (r) => {
        r.queryHandler({
          name: "overview",
          schema: z.object({}),
          handler: async () => ({}),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema,
        });
        r.screen({
          id: "overview",
          type: "dashboard",
          panels: [panel],
        });
        r.translations({ keys: { "demo:dashboard:panel:p": { de: "P", en: "P" } } });
      });
    }

    const base = {
      id: "p",
      label: "demo:dashboard:panel:p",
      query: "demo:query:overview",
    } as const;
    const statsSchema = z.object({ stats: z.object({ open: z.number() }) });

    test("stat panel reads valueField from the schema of its resultField", () => {
      const feature = overviewFeature(statsSchema, {
        ...base,
        kind: "stat",
        valueField: "open",
        resultField: "stats",
      });
      expect(() => validateBoot([feature])).not.toThrow();
    });

    test("resultField missing from the outputSchema throws", () => {
      const feature = overviewFeature(statsSchema, {
        ...base,
        kind: "stat",
        valueField: "open",
        resultField: "ghost",
      });
      expect(() => validateBoot([feature])).toThrow(/resultField references field "ghost"/);
    });

    test("valueField missing from the schema of resultField throws", () => {
      const feature = overviewFeature(statsSchema, {
        ...base,
        kind: "stat",
        valueField: "closed",
        resultField: "stats",
      });
      expect(() => validateBoot([feature])).toThrow(
        /valueField references field "closed" which is not present/,
      );
    });

    test("list panel checks columns against the paged schema of its resultField", () => {
      const schema = z.object({ recent: pagedSchema });
      const broken = overviewFeature(schema, {
        ...base,
        kind: "list",
        columns: ["ghost-name"],
        resultField: "recent",
      });
      expect(() => validateBoot([broken])).toThrow(/column "ghost-name"/);
      const valid = overviewFeature(schema, {
        ...base,
        kind: "list",
        columns: ["name"],
        resultField: "recent",
      });
      expect(() => validateBoot([valid])).not.toThrow();
    });
  });

  test("dashboard stat-group child deltaField referencing an unknown field throws", () => {
    const feature = defineFeature("demo", (r) => {
      r.queryHandler({
        name: "net-worth",
        schema: z.object({}),
        handler: async () => ({ value: "0" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({ value: z.string() }),
      });
      r.screen({
        id: "overview",
        type: "dashboard",
        panels: [
          {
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
          },
        ],
      });
      r.translations({
        keys: {
          "demo:dashboard:group:net-worth": { de: "Net Worth", en: "Net Worth" },
          "demo:dashboard:panel:assets": { de: "Assets", en: "Assets" },
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /stat-group.*deltaField references field "ghost-delta"|panel "assets" deltaField references field "ghost-delta"/,
    );
  });

  test("dashboard list panel column not in the query's row shape throws", () => {
    const feature = defineFeature("demo", (r) => {
      r.queryHandler({
        name: "next-events",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: z.object({
          rows: z.array(z.object({ title: z.string() })),
          nextCursor: z.string().nullable(),
        }),
      });
      r.screen({
        id: "overview",
        type: "dashboard",
        panels: [
          {
            kind: "list",
            id: "events",
            label: "demo:dashboard:panel:events",
            query: "demo:query:next-events",
            columns: ["ghost-title"],
          },
        ],
      });
      r.translations({
        keys: { "demo:dashboard:panel:events": { de: "Termine", en: "Events" } },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /panel "events" column "ghost-title" is not present in query "demo:query:next-events"'s outputSchema/,
    );
  });

  test("object-form r.queryHandler(defineQueryHandler(...)) threads outputSchema through", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler(
        defineQueryHandler({
          name: "items:detail",
          schema: z.object({ id: z.string() }),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: z.object({ id: z.string(), name: z.string() }),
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
    expect(() => validateBoot([feature])).toThrow(
      /header\.title references field "ghost-name" which is not present in query "catalog:query:items:detail"'s outputSchema/,
    );
  });

  test("object-form r.queryHandler(definePagedQueryHandler(...)) threads outputSchema through", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler(
        definePagedQueryHandler({
          name: "items:list",
          schema: z.object({}),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: pagedSchema,
          handler: async () => ({ rows: [], nextCursor: null }),
        }),
      );
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["ghost-field"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).toThrow(
      /column "ghost-field" is not present in query "catalog:query:items:list"'s outputSchema/,
    );
  });

  test("paged handler's outputSchema missing the rows envelope throws", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler(
        definePagedQueryHandler({
          name: "items:list",
          schema: z.object({}),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          // Row schema passed directly instead of wrapping it in
          // { rows: [...], nextCursor } — the follow-up check
          // catches this instead of silently skipping every column check.
          outputSchema: rowSchema,
          handler: async () => ({ rows: [], nextCursor: null }),
        }),
      );
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["name"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).toThrow(
      /paged handler.*outputSchema does not describe the paged envelope.*no "rows" field/,
    );
  });

  test("paged handler's outputSchema correctly wrapped in the rows envelope does not throw", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler(
        definePagedQueryHandler({
          name: "items:list",
          schema: z.object({}),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: pagedSchema,
          handler: async () => ({ rows: [], nextCursor: null }),
        }),
      );
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["name"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("plain (non-paged) query handler declaring the row shape instead of the envelope throws at the projectionList usage", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler({
        name: "items:list",
        schema: z.object({}),
        handler: async () => ({ rows: [], nextCursor: null }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: rowSchema,
      });
      r.screen({
        id: "items",
        type: "projectionList",
        query: "catalog:query:items:list",
        columns: ["ghost-field"],
      });
      r.translations({ keys: { "screen:items.title": { de: "Artikel", en: "Items" } } });
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "items" \(projectionList\) uses query "catalog:query:items:list" as a list source.*no "rows" field/,
    );
  });

  test("plain query handler with a row-shape outputSchema is fine when no list surface uses it", () => {
    const feature = defineFeature("catalog", (r) => {
      r.queryHandler({
        name: "items:get",
        schema: z.object({}),
        handler: async () => ({ id: "1", name: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        outputSchema: rowSchema,
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  describe("projectionDetail layout section fields", () => {
    function featureWithSectionFields(fields: readonly string[]) {
      return defineFeature("app", (r) => {
        r.queryHandler({
          name: "tenant:detail",
          schema: z.object({}),
          handler: async () => ({ id: "1", name: "x" }),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: z.object({ id: z.string(), name: z.string() }),
        });
        r.screen({
          id: "tenant-detail",
          type: "projectionDetail",
          query: "app:query:tenant:detail",
          layout: { sections: [{ title: "Main", fields }] },
        });
      });
    }

    test("a section field missing from the outputSchema throws", () => {
      expect(() => validateBoot([featureWithSectionFields(["id", "ghost-field"])])).toThrow(
        /section "Main" references field "ghost-field" which is not present in query "app:query:tenant:detail"'s outputSchema/,
      );
    });

    test("section fields present in the outputSchema pass", () => {
      expect(() => validateBoot([featureWithSectionFields(["id", "name"])])).not.toThrow();
    });

    function featureWithCountField(countField: string) {
      return defineFeature("app", (r) => {
        r.queryHandler({
          name: "tenant:detail",
          schema: z.object({}),
          handler: async () => ({ id: "1", openCount: 2 }),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: z.object({ id: z.string(), openCount: z.number() }),
        });
        r.screen({
          id: "tenant-detail",
          type: "projectionDetail",
          query: "app:query:tenant:detail",
          layout: { sections: [{ title: "Main", fields: ["id"], countField }] },
        });
      });
    }

    test("a section countField missing from the outputSchema throws", () => {
      expect(() => validateBoot([featureWithCountField("ghostCount")])).toThrow(
        /section "Main" countField references field "ghostCount" which is not present/,
      );
    });

    test("a section countField present in the outputSchema passes", () => {
      expect(() => validateBoot([featureWithCountField("openCount")])).not.toThrow();
    });

    function featureWithOptionTonesField(optionTonesField: string) {
      return defineFeature("app", (r) => {
        r.queryHandler({
          name: "tenant:detail",
          schema: z.object({}),
          handler: async () => ({ id: "1", langTones: {} }),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: z.object({ id: z.string(), langTones: z.record(z.string(), z.string()) }),
        });
        r.queryHandler({
          name: "tenant:rows",
          schema: z.object({ filters: z.unknown().optional() }),
          handler: async () => ({ rows: [], nextCursor: null }),
          access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
          outputSchema: z.object({
            rows: z.array(z.object({ id: z.string(), lang: z.string() })),
            nextCursor: z.string().nullable(),
          }),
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
    }

    test("a relatedList facet optionTonesField missing from the detail outputSchema throws", () => {
      expect(() => validateBoot([featureWithOptionTonesField("ghostTones")])).toThrow(
        /facet "lang" optionTonesField references field "ghostTones" which is not present/,
      );
    });

    test("a relatedList facet optionTonesField present in the detail outputSchema passes", () => {
      expect(() => validateBoot([featureWithOptionTonesField("langTones")])).not.toThrow();
    });
  });
});
