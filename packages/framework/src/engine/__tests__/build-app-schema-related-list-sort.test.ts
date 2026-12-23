import { describe, expect, test } from "bun:test";
import type { EditRelatedListSection } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import {
  createEntity,
  createNumberField,
  createReferenceField,
  createTextField,
} from "../factories.ts";
import { createRegistry } from "../registry.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { listScreen, projectionDetail, stubQuery, textEntity } from "./boot-fixtures.ts";

const openToAll = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const NOT_PII = { personal: false, reason: "test_fixture" } as const;

function served(setup: Parameters<typeof defineFeature>[1], id: string) {
  const feature = defineFeature("ledger", setup);
  return buildAppSchema(createRegistry([feature])).features[0]?.screens.find(
    (s: ScreenDefinition) => s.id === id,
  );
}

const accountDetail = (query: string, columns: EditRelatedListSection["columns"]) =>
  projectionDetail("account-detail", "ledger:query:account:detail", [], {
    layout: { sections: [{ kind: "relatedList", title: "Bookings", query, columns }] },
  });

function servedSection(screen: ScreenDefinition | undefined) {
  const section = screen?.type === "projectionDetail" ? screen.layout.sections[0] : undefined;
  return section?.kind === "relatedList" ? section : undefined;
}

function sectionForQuerySchema(querySchema: z.ZodType) {
  const screen = served((r) => {
    r.queryHandler(stubQuery("booking:list", { schema: querySchema, access: openToAll }));
    r.queryHandler(
      stubQuery("account:detail", {
        schema: z.object({ id: z.string() }),
        access: openToAll,
        result: {},
      }),
    );
    r.screen(
      accountDetail("ledger:query:booking:list", [
        { field: "bookedOn", sortable: true },
        { field: "amount", sortable: true },
        "memo",
      ]),
    );
  }, "account-detail");
  return servedSection(screen);
}

function expandableRowSortFields(setup: Parameters<typeof defineFeature>[1]) {
  const screen = served(setup, "account-list");
  return screen?.type === "entityList" ? screen.expandableRow?.serverSortFields : undefined;
}

describe("relatedList serverSortFields", () => {
  test("a hand-written query with an enum sort sorts only the columns it names", () => {
    const section = sectionForQuerySchema(
      z.object({
        sort: z.enum(["bookedOn", "createdAt"]).optional(),
        sortDirection: z.enum(["asc", "desc"]).optional(),
      }),
    );
    expect(section?.serverSortFields).toEqual(["bookedOn"]);
  });

  test("a query with an open sort is trusted for its sortable columns, not for insertedAt", () => {
    const section = sectionForQuerySchema(
      z.object({ sort: z.string().optional(), sortDirection: z.string().optional() }),
    );
    expect(section?.serverSortFields).toEqual(["bookedOn", "amount"]);
  });

  test("a query without a sort param leaves the sort to the client", () => {
    expect(sectionForQuerySchema(z.object({}))?.serverSortFields).toBeUndefined();
  });

  test("a field with its own read rule stays client-sorted, the server may drop its sort", () => {
    const screen = served((r) => {
      r.crud(
        createEntity({
          name: "booking",
          table: "bookings",
          fields: {
            amount: createNumberField(),
            memo: createTextField({ ...NOT_PII, access: { read: { Admin: "all" } } }),
          },
        }),
        { write: { access: { roles: ["Admin"] } }, read: { access: openToAll } },
      );
      r.queryHandler({
        name: "account:detail",
        schema: z.object({ id: z.string() }),
        handler: async () => ({}),
        access: openToAll,
        unfilteredResult: { reason: "test fixture returns no entity rows" },
      });
      r.screen(
        accountDetail("ledger:query:booking:list", [
          { field: "amount", sortable: true },
          { field: "memo", sortable: true },
        ]),
      );
    }, "account-detail");
    expect(servedSection(screen)?.serverSortFields).toEqual(["amount", "insertedAt"]);
  });

  test("an open sort is not trusted for a reference column the entity cannot sort by label", () => {
    const sortFields = expandableRowSortFields((r) => {
      r.entity(textEntity("account", ["name"], "accounts"));
      r.entity(
        createEntity({
          name: "booking",
          table: "bookings",
          fields: {
            amount: createNumberField(),
            accountId: createReferenceField({ entity: "account", ...NOT_PII }),
          },
        }),
      );
      r.queryHandler(
        stubQuery("booking:by-account", {
          schema: z.object({ sort: z.string().optional() }),
          access: openToAll,
        }),
      );
      r.screen(
        listScreen("account-list", "account", ["id"], {
          expandableRow: {
            kind: "relatedList",
            title: "Bookings",
            query: "ledger:query:booking:by-account",
            entity: "booking",
            columns: [
              { field: "amount", sortable: true },
              { field: "accountId", sortable: true },
            ],
          },
        }),
      );
    });
    expect(sortFields).toEqual(["amount"]);
  });

  test("an entityList expandableRow gets the same derivation", () => {
    const sortFields = expandableRowSortFields((r) => {
      r.entity(textEntity("account", ["name"], "accounts"));
      r.queryHandler(
        stubQuery("booking:list", {
          schema: z.object({ sort: z.string().optional() }),
          access: openToAll,
        }),
      );
      r.screen(
        listScreen("account-list", "account", ["id"], {
          expandableRow: {
            kind: "relatedList",
            title: "Bookings",
            query: "ledger:query:booking:list",
            columns: [{ field: "amount", sortable: true }],
          },
        }),
      );
    });
    expect(sortFields).toEqual(["amount"]);
  });
});
