import { describe, expect, test } from "bun:test";
import type { EditRelatedListSection } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import {
  createEntity,
  createNumberField,
  createReferenceField,
  createTextField,
} from "../factories.ts";
import { ANY_USER } from "./_schema-fixtures.ts";
import {
  listScreen,
  projectionDetail,
  schemaOf,
  screenOf,
  stubQuery,
  textEntity,
} from "./boot-fixtures.ts";

const NOT_PII = { personal: false, reason: "test_fixture" } as const;
type Setup = Parameters<typeof schemaOf>[1];
type RelatedList = Pick<EditRelatedListSection, "query" | "columns" | "entity">;

const bookings = createEntity({
  name: "booking",
  table: "bookings",
  fields: {
    amount: createNumberField(),
    memo: createTextField({ ...NOT_PII, access: { read: { Admin: "all" } } }),
    accountId: createReferenceField({ entity: "account", ...NOT_PII }),
  },
});
const sortable = (...fields: string[]) => fields.map((field) => ({ field, sortable: true }));
const sortBy =
  (sort: z.ZodType): Setup =>
  (r) =>
    r.queryHandler(stubQuery("booking:all", { schema: z.object({ sort }) }));

/** The related list once as section of a detail screen, once as expandable row of a list. */
function serverSortFieldsOf(setup: Setup, list: RelatedList) {
  const relatedList = { kind: "relatedList", title: "Bookings", ...list } as const;
  const { feature } = schemaOf("ledger", (r) => {
    r.entity(textEntity("account", ["name"], "accounts"));
    r.queryHandler(stubQuery("account:detail", { schema: z.object({ id: z.string() }) }));
    setup(r);
    r.screen(
      projectionDetail("detail", "ledger:query:account:detail", [], {
        layout: { sections: [relatedList] },
      }),
    );
    r.screen(listScreen("list", "account", ["id"], { expandableRow: relatedList }));
  });
  const [section] = screenOf(feature.screens, "detail", "projectionDetail").layout.sections;
  return [
    section?.kind === "relatedList" ? section.serverSortFields : "no related list",
    screenOf(feature.screens, "list", "entityList").expandableRow?.serverSortFields,
  ];
}

describe("relatedList serverSortFields, in a detail section and in an expandableRow", () => {
  const all = "ledger:query:booking:all";
  const openSort = sortBy(z.string().optional());

  test.each<[string, Setup, RelatedList, string[] | undefined]>([
    [
      "a hand-written query with an enum sort sorts only the columns it names",
      sortBy(z.enum(["bookedOn", "createdAt"]).optional()),
      { query: all, columns: [...sortable("bookedOn", "amount"), "memo"] },
      ["bookedOn"],
    ],
    [
      "a query with an open sort is trusted for its sortable columns, not for insertedAt",
      openSort,
      { query: all, columns: [...sortable("bookedOn", "amount"), "memo"] },
      ["bookedOn", "amount"],
    ],
    [
      "a query without a sort param leaves the sort to the client",
      (r) => r.queryHandler(stubQuery("booking:all")),
      { query: all, columns: sortable("bookedOn") },
      undefined,
    ],
    [
      "a field with its own read rule stays client-sorted, the server may drop its sort",
      (r) =>
        r.crud(bookings, {
          write: { access: { roles: ["Admin"] } },
          read: { access: ANY_USER },
        }),
      { query: "ledger:query:booking:list", columns: sortable("amount", "memo") },
      ["amount", "insertedAt"],
    ],
    [
      "an open sort is not trusted for a reference column the entity cannot sort by label",
      (r) => {
        r.entity(bookings);
        openSort(r);
      },
      { query: all, entity: "booking", columns: sortable("amount", "accountId") },
      ["amount"],
    ],
  ])("%s", (_name, setup, list, expected) => {
    expect(serverSortFieldsOf(setup, list)).toStrictEqual([expected, expected]);
  });
});
