import { expect, test } from "bun:test";
import { resolveAgentExposure } from "@cosmicdrift/kumiko-types/agent-exposure";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import {
  editScreen,
  listScreen,
  projectionList,
  stubQuery,
  stubWrite,
  textEntity,
  translate,
} from "../../__tests__/boot-fixtures.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createReferenceField, createSelectField } from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateReferenceFields } from "../entity-reference-target.ts";
import { validateEntitySelectAvailabilityQuery } from "../entity-select.ts";
import { validateListSortAndSummary } from "../list-sort-summary.ts";
import { buildQueryHandlerMap } from "../projection-list-screens.ts";
import { validateQueryRefs } from "../query-refs.ts";

function query(r: FeatureRegistrar, name: string, dispatchOnly = false, schema = z.object({})) {
  r.queryHandler({ ...stubQuery(name, { schema }), dispatchOnly });
}

const customerId = createReferenceField({
  entity: "customer",
  personal: false,
  reason: "test_fixture",
  optionsQuery: "shop:query:customer-options",
});

type DispatchOnlyQueries = { readonly list?: boolean; readonly options?: boolean };

function customers(r: FeatureRegistrar, dispatchOnly: DispatchOnlyQueries): void {
  r.entity(textEntity("customer", ["name"]));
  query(r, "customer:list", dispatchOnly.list);
  query(r, "customer-options", dispatchOnly.options);
}

const ordersOfCustomers = (dispatchOnly: DispatchOnlyQueries) =>
  defineFeature("shop", (r) => {
    customers(r, dispatchOnly);
    r.entity(createEntity({ name: "order", fields: { customerId } }));
  });

function validateReferences(feature: FeatureDefinition): void {
  const features = new Map([[feature.name, feature]]);
  validateReferenceFields(feature, features, buildQueryHandlerMap([feature]));
}

type Setup = (r: FeatureRegistrar<"shop">, dispatchOnly: boolean) => void;
const queryRefsOf = (setup: Setup) => (dispatchOnly: boolean) =>
  validateQueryRefs([defineFeature("shop", (r) => setup(r, dispatchOnly))]);

// The browser loads each of these queries, and a dispatchOnly query is out of its reach.
test.each<[string, (dispatchOnly: boolean) => void, RegExp]>([
  [
    "the query of a projectionList",
    queryRefsOf((r, dispatchOnly) => {
      query(r, "rows", dispatchOnly);
      r.screen(projectionList("row-list", "shop:query:rows", ["title"]));
    }),
    /\[Feature shop\] Screen "row-list" \(projectionList\) query "shop:query:rows" is dispatchOnly/,
  ],
  [
    "the implicit list query of an entityList",
    queryRefsOf((r, dispatchOnly) => {
      r.entity(textEntity("order", ["name"]));
      query(r, "order:list", dispatchOnly);
      r.screen(listScreen("orders", "order", ["name"]));
    }),
    /Screen "orders" \(entityList\) query "shop:query:order:list" is dispatchOnly/,
  ],
  [
    "the implicit detail query of an entityEdit",
    queryRefsOf((r, dispatchOnly) => {
      r.entity(textEntity("order", ["name"]));
      query(r, "order:detail", dispatchOnly, z.object({ id: z.string() }));
      r.screen(editScreen("order-edit", "order", ["name"]));
    }),
    /Screen "order-edit" \(entityEdit\) query "shop:query:order:detail" is dispatchOnly/,
  ],
  [
    "the optionsQuery of a reference field on an actionForm",
    queryRefsOf((r, dispatchOnly) => {
      customers(r, { options: dispatchOnly });
      r.writeHandler(stubWrite("assign", { schema: z.object({ customerId: z.string() }) }));
      r.screen({
        id: "assign",
        type: "actionForm",
        handler: "shop:write:assign",
        fields: { customerId },
        layout: { sections: [{ fields: ["customerId"] }] },
      });
    }),
    /\(actionForm\) reference field "customerId" optionsQuery query "shop:query:customer-options" is dispatchOnly/,
  ],
  [
    "the optionsQuery of an entity's reference field",
    (options) => validateReferences(ordersOfCustomers({ options })),
    /Reference field "customerId" on entity "order" optionsQuery query "shop:query:customer-options" is dispatchOnly/,
  ],
  [
    "the target list query of an entity's reference field",
    (list) => validateReferences(ordersOfCustomers({ list })),
    /target list query "shop:query:customer:list" is dispatchOnly/,
  ],
  [
    "the optionsAvailabilityQuery of an entity's select field",
    (options) => {
      const size = createSelectField({
        options: ["small", "large"],
        optionsAvailabilityQuery: "shop:query:customer-options",
      });
      const feature = defineFeature("shop", (r) => {
        r.entity(createEntity({ name: "order", fields: { size } }));
        customers(r, { options });
      });
      validateEntitySelectAvailabilityQuery(feature, buildQueryHandlerMap([feature]));
    },
    /select field "size" on entity "order" optionsAvailabilityQuery query/,
  ],
  [
    "the query of table.summaryRow",
    (dispatchOnly) => {
      const table = { summaryRow: { query: "shop:query:order:summary" } };
      const feature = defineFeature("shop", (r) => {
        query(r, "order:list");
        query(r, "order:summary", dispatchOnly);
        r.screen(projectionList("orders", "shop:query:order:list", ["number"], { table }));
      });
      validateListSortAndSummary([feature]);
    },
    /table\.summaryRow query "shop:query:order:summary" is dispatchOnly/,
  ],
  [
    "the target list query of a reference facet",
    (dispatchOnly) => {
      const feature = defineFeature("ledger", (r) => {
        r.entity(textEntity("tenant", ["name"]));
        query(r, "tenant:list", dispatchOnly);
        r.queryHandler(
          stubQuery("schedule:list", { schema: z.object({ filters: z.unknown().optional() }) }),
        );
        r.screen(
          projectionList("schedule-list", "ledger:query:schedule:list", ["tenant"], {
            facets: [{ field: "tenant", type: "reference", label: "Tenant", entity: "tenant" }],
          }),
        );
        translate(r, "screen:schedule-list.title", "ledger:entity:tenant:field:name");
      });
      validateBoot([feature]);
    },
    /is dispatchOnly, so the browser can never load it/,
  ],
])("%s must not be dispatchOnly", (_name, boot, message) => {
  expect(() => boot(true)).toThrow(message);
  expect(() => boot(false)).not.toThrow();
});

test("an agent never sees a dispatchOnly handler, even with a description", () => {
  const handler = { description: "x" };
  expect(resolveAgentExposure({ ...handler, dispatchOnly: true }, "write").expose).toBe(false);
  expect(resolveAgentExposure(handler, "write").expose).toBe(true);
});
