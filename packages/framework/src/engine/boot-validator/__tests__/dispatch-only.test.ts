import { describe, expect, test } from "bun:test";
import { resolveAgentExposure } from "@cosmicdrift/kumiko-types/agent-exposure";
import type {
  QueryHandlerDefinition,
  WriteHandlerDefinition,
} from "@cosmicdrift/kumiko-types/define-handler";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { stubWrite } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createReferenceField, createSelectField } from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateHandlerAccess } from "../entity-handler.ts";
import { validateReferenceFields } from "../entity-reference-target.ts";
import { validateEntitySelectAvailabilityQuery } from "../entity-select.ts";
import { validateListSortAndSummary } from "../list-sort-summary.ts";
import { buildQueryHandlerMap } from "../projection-list-screens.ts";
import { validateQueryRefs } from "../query-refs.ts";

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const USER_ONLY = { roles: ["User"] };

type QueryOverrides = Partial<
  Pick<QueryHandlerDefinition, "access" | "agent" | "schema" | "dispatchOnly">
>;

function query(r: FeatureRegistrar, name: string, overrides: QueryOverrides = {}): void {
  r.queryHandler({
    name,
    schema: z.object({}),
    access: OPEN_TO_ALL,
    handler: async () => ({ rows: [], nextCursor: null }),
    ...overrides,
  });
}

function entity(r: FeatureRegistrar, name: string, fields = { name: plaintextText }): void {
  r.entity(createEntity({ name, table: `do_${name}s`, fields }));
}

type HandlerOverrides = Partial<
  Pick<
    WriteHandlerDefinition,
    "access" | "rateLimit" | "agent" | "tenantlessAnonymous" | "dispatchOnly" | "runsWhenFeatureOff"
  >
>;

function featureWith(overrides: HandlerOverrides) {
  return defineFeature("feature", (r) => {
    r.writeHandler({
      name: "name",
      schema: z.object({ topic: z.string() }),
      access: USER_ONLY,
      dispatchOnly: true,
      handler: async () => ({ isSuccess: true as const, data: {} }),
      ...overrides,
    });
  });
}

describe("validateHandlerAccess — dispatchOnly", () => {
  test.each<[string, HandlerOverrides]>([
    ["a dispatchOnly write with role access", {}],
    ["runsWhenFeatureOff together with dispatchOnly", { runsWhenFeatureOff: true }],
  ])("boots %s", (_name, overrides) => {
    expect(() => validateHandlerAccess(featureWith(overrides))).not.toThrow();
  });

  test.each<[string, HandlerOverrides, RegExp]>([
    [
      "dispatchOnly with agent.expose: true",
      { agent: { expose: true } },
      /dispatch-only-agent-exposed|feature:write:name/,
    ],
    [
      "dispatchOnly with tenantlessAnonymous",
      {
        access: { roles: ["anonymous"] },
        rateLimit: { per: "ip", limit: 5, windowSeconds: 60 },
        tenantlessAnonymous: true,
      },
      /dispatch-only-tenantless|feature:write:name/,
    ],
    [
      "runsWhenFeatureOff without dispatchOnly",
      { dispatchOnly: false, runsWhenFeatureOff: true },
      /runs-when-feature-off-needs-dispatch-only|runsWhenFeatureOff without dispatchOnly/,
    ],
  ])("rejects %s", (_name, overrides, message) => {
    expect(() => validateHandlerAccess(featureWith(overrides))).toThrow(message);
  });

  test("rejects a dispatchOnly query with agent.expose: true", () => {
    const feature = defineFeature("feature", (r) => {
      query(r, "lookup", { access: USER_ONLY, dispatchOnly: true, agent: { expose: true } });
    });
    expect(() => validateHandlerAccess(feature)).toThrow(/feature:query:lookup/);
  });
});

function featureWithScreenQuery(dispatchOnly: boolean) {
  return defineFeature("feature", (r) => {
    query(r, "rows", { access: USER_ONLY, dispatchOnly });
    r.screen({
      id: "row-list",
      type: "projectionList",
      query: "feature:query:rows",
      columns: ["title"],
    });
  });
}

describe("validateQueryRefs — dispatchOnly", () => {
  test("a screen loading a dispatchOnly query is rejected", () => {
    expect(() => validateQueryRefs([featureWithScreenQuery(true)])).toThrow(
      /\[Feature feature\] Screen "row-list" \(projectionList\) query "feature:query:rows" is dispatchOnly/,
    );
  });

  test("a screen loading a regular query boots", () => {
    expect(() => validateQueryRefs([featureWithScreenQuery(false)])).not.toThrow();
  });
});

test.each([
  ["a dispatchOnly handler is never exposed, even with a description", true, false],
  ["the same handler without dispatchOnly is exposed", undefined, true],
])("resolveAgentExposure: %s", (_name, dispatchOnly, expose) => {
  const handler = { description: "x", ...(dispatchOnly && { dispatchOnly }) };
  expect(resolveAgentExposure(handler, "write").expose).toBe(expose);
});

const customerOptions = () =>
  createReferenceField({
    entity: "customer",
    personal: false,
    reason: "test_fixture",
    optionsQuery: "shop:query:customer-options",
  });

type CustomerQueries = {
  readonly listDispatchOnly?: boolean;
  readonly optionsDispatchOnly?: boolean;
};

function customerQueries(r: FeatureRegistrar, queries: CustomerQueries): void {
  query(r, "customer:list", { dispatchOnly: queries.listDispatchOnly });
  query(r, "customer-options", { dispatchOnly: queries.optionsDispatchOnly });
}

function referenceFeature(queries: CustomerQueries) {
  return defineFeature("shop", (r) => {
    entity(r, "customer");
    r.entity(
      createEntity({
        name: "order",
        table: "do_orders",
        fields: { customerId: customerOptions() },
      }),
    );
    customerQueries(r, queries);
  });
}

function validateReferences(feature: FeatureDefinition): void {
  validateReferenceFields(
    feature,
    new Map([[feature.name, feature]]),
    buildQueryHandlerMap([feature]),
  );
}

describe("dispatchOnly query references the browser loads outside checkQueryRef", () => {
  test.each([
    [
      "a reference optionsQuery",
      { optionsDispatchOnly: true },
      /Reference field "customerId" on entity "order" optionsQuery query "shop:query:customer-options" is dispatchOnly/,
    ],
    [
      "a reference target list query",
      { listDispatchOnly: true },
      /target list query "shop:query:customer:list" is dispatchOnly/,
    ],
  ])("rejects %s that is dispatchOnly", (_name, queries, message) => {
    expect(() => validateReferences(referenceFeature(queries))).toThrow(message);
  });

  test("a reference with regular queries boots", () => {
    expect(() => validateReferences(referenceFeature({}))).not.toThrow();
  });

  test("an entity select optionsAvailabilityQuery that is dispatchOnly is rejected", () => {
    const feature = defineFeature("shop", (r) => {
      r.entity(
        createEntity({
          name: "order",
          table: "do_select_orders",
          fields: {
            size: createSelectField({
              options: ["small", "large"],
              optionsAvailabilityQuery: "shop:query:customer-options",
            }),
          },
        }),
      );
      customerQueries(r, { optionsDispatchOnly: true });
    });
    expect(() =>
      validateEntitySelectAvailabilityQuery(feature, buildQueryHandlerMap([feature])),
    ).toThrow(/select field "size" on entity "order" optionsAvailabilityQuery query/);
  });

  test("a table.summaryRow query that is dispatchOnly is rejected", () => {
    const feature = defineFeature("shop", (r) => {
      query(r, "order:list");
      query(r, "order:summary", { dispatchOnly: true });
      r.screen({
        id: "orders",
        type: "projectionList",
        query: "shop:query:order:list",
        columns: ["number"],
        table: { summaryRow: { query: "shop:query:order:summary" } },
      });
    });
    expect(() => validateListSortAndSummary([feature])).toThrow(
      /table\.summaryRow query "shop:query:order:summary" is dispatchOnly/,
    );
  });

  test("a reference field on an actionForm whose optionsQuery is dispatchOnly is rejected", () => {
    const feature = defineFeature("shop", (r) => {
      entity(r, "customer");
      customerQueries(r, { optionsDispatchOnly: true });
      r.writeHandler(stubWrite("assign", { schema: z.object({ customerId: z.string() }) }));
      r.screen({
        id: "assign",
        type: "actionForm",
        handler: "shop:write:assign",
        fields: { customerId: customerOptions() },
        layout: { sections: [{ fields: ["customerId"] }] },
      });
    });
    expect(() => validateQueryRefs([feature])).toThrow(
      /\(actionForm\) reference field "customerId" optionsQuery query "shop:query:customer-options" is dispatchOnly/,
    );
  });

  test("a reference facet whose target list query is dispatchOnly fails boot", () => {
    const feature = defineFeature("ledger", (r) => {
      entity(r, "tenant");
      query(r, "tenant:list", { dispatchOnly: true });
      query(r, "schedule:list", { schema: z.object({ filters: z.unknown().optional() }) });
      r.screen({
        id: "schedule-list",
        type: "projectionList",
        query: "ledger:query:schedule:list",
        columns: ["tenant"],
        facets: [{ field: "tenant", type: "reference", label: "Tenant", entity: "tenant" }],
      });
      r.translations({
        keys: {
          "screen:schedule-list.title": { de: "Liste", en: "List" },
          "ledger:entity:tenant:field:name": { de: "Name", en: "Name" },
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /is dispatchOnly, so the browser can never load it/,
    );
  });
});

test("an entityList whose implicit <entity>:list query is dispatchOnly is rejected", () => {
  const feature = defineFeature("shop", (r) => {
    entity(r, "order");
    query(r, "order:list", { dispatchOnly: true });
    r.screen({ id: "orders", type: "entityList", entity: "order", columns: ["name"] });
  });
  expect(() => validateQueryRefs([feature])).toThrow(
    /Screen "orders" \(entityList\) query "shop:query:order:list" is dispatchOnly/,
  );
});

describe("entityEdit screen and its implicit detail query", () => {
  function editFeature(dispatchOnly: boolean) {
    return defineFeature("shop", (r) => {
      entity(r, "order");
      query(r, "order:detail", { schema: z.object({ id: z.string() }), dispatchOnly });
      r.screen({
        id: "order-edit",
        type: "entityEdit",
        entity: "order",
        layout: { sections: [{ fields: ["name"] }] },
      });
    });
  }

  test("an entityEdit whose <entity>:detail query is dispatchOnly is rejected", () => {
    expect(() => validateQueryRefs([editFeature(true)])).toThrow(
      /Screen "order-edit" \(entityEdit\) query "shop:query:order:detail" is dispatchOnly/,
    );
  });

  test("an entityEdit with a regular detail query boots", () => {
    expect(() => validateQueryRefs([editFeature(false)])).not.toThrow();
  });
});
