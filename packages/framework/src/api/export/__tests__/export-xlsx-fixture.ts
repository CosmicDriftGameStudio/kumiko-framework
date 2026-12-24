import * as z from "zod";
import { defineFeature } from "../../../engine/define-feature.ts";
import {
  createBooleanField,
  createDateField,
  createEntity,
  createMoneyField,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
} from "../../../engine/factories.ts";

const customerEntity = createEntity({
  name: "customer",
  table: "xl_customers",
  fields: {
    name: createTextField({ personal: false, reason: "test_fixture" }),
  },
});

const itemEntity = createEntity({
  name: "item",
  table: "xl_items",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", searchable: true }),
    qty: createNumberField(),
    amount: createMoneyField(),
    dueOn: createDateField(),
    placedAt: createTimestampField(),
    status: createSelectField({ options: ["open", "paid"] as const }),
    active: createBooleanField(),
    vaultKey: createTextField({ personal: false, reason: "test_fixture", sensitive: true }),
    customer: { type: "reference", entity: "customer", labelField: "name" },
    contacts: { type: "reference", entity: "customer", labelField: "name", multiple: true },
    adminNote: createTextField({
      personal: false,
      reason: "test_fixture",
      access: { read: { Admin: "all" } },
    }),
  },
});

const COLUMNS = [
  "title",
  "qty",
  "amount",
  "dueOn",
  "placedAt",
  "status",
  "active",
  "vaultKey",
  "adminNote",
  "customer",
  "contacts",
] as const;

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

export const exportFeature = defineFeature("xl", (r) => {
  r.entity(customerEntity);
  r.crud(customerEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: OPEN_TO_ALL },
  });
  r.entity(itemEntity);
  r.crud(itemEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: OPEN_TO_ALL },
  });
  r.queryHandler({
    name: "item:rows",
    schema: z.object({
      limit: z.number().optional(),
      offset: z.number().optional(),
      search: z.string().optional(),
    }),
    access: OPEN_TO_ALL,
    outputSchema: z.object({
      rows: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          score: z.number(),
          decision: z.string(),
          decidedAt: z.string(),
          decisions: z.array(z.string()),
          statuses: z.array(z.string()),
          decidedOn: z.string(),
          closedAt: z.string(),
        }),
      ),
      nextCursor: z.string().nullable(),
    }),
    handler: async ({ payload }) => {
      const decisions = ["approved", "rejected", "legacy-value"];
      const all = ["alpha", "beta", "gamma"].map((label, i) => ({
        id: `row-${i}`,
        label,
        score: i + 1,
        decision: decisions[i] ?? "approved",
        decidedAt: "2026-06-01T22:30:00.000Z",
        decisions: i === 0 ? ["approved", "legacy-value"] : ["rejected"],
        statuses: i === 0 ? ["open", "paid"] : ["paid"],
        decidedOn: "2026-06-01",
        closedAt: "2026-06-01T22:30:00.000Z",
      }));
      const offset = payload.offset ?? 0;
      return { rows: all.slice(offset, offset + (payload.limit ?? 200)), nextCursor: null };
    },
  });
  r.translations({
    keys: {
      "entity:item:field:title": { en: "Title", de: "Titel" },
      "entity:item:field:qty": { en: "Quantity", de: "Menge" },
      "entity:item:field:amount": { en: "Amount", de: "Betrag" },
      "entity:item:field:dueOn": { en: "Due on", de: "Fällig am" },
      "entity:item:field:placedAt": { en: "Placed at", de: "Aufgegeben am" },
      "entity:item:field:status": { en: "Status", de: "Status" },
      "entity:item:field:active": { en: "Active", de: "Aktiv" },
      "entity:item:field:vaultKey": { en: "Vault key", de: "Tresor" },
      "entity:item:field:adminNote": { en: "Admin note", de: "Admin-Notiz" },
      "entity:item:field:customer": { en: "Customer", de: "Kunde" },
      "entity:item:field:contacts": { en: "Contacts", de: "Kontakte" },
      "entity:item:field:status:option:open": { en: "Open", de: "Offen" },
      "entity:item:field:status:option:paid": { en: "Paid", de: "Bezahlt" },
      // Authored without the "xl:" prefix, the way an app writes projection labels.
      "xl.rows.col.decision": { en: "Decision", de: "Entscheidung" },
      "xl.rows.col.decidedAt": { en: "Decided at", de: "Entschieden am" },
      "xl.rows.decision.approved": { en: "Approved", de: "Genehmigt" },
      "xl.rows.decision.rejected": { en: "Rejected", de: "Abgelehnt" },
    },
  });
  r.screen({
    id: "item-list",
    type: "entityList",
    entity: "item",
    columns: [...COLUMNS],
    table: { export: { xlsx: true, maxRows: 5 } },
  });
  r.screen({
    id: "item-open",
    type: "entityList",
    entity: "item",
    columns: [...COLUMNS],
    filter: { field: "status", op: "eq", value: "open" },
    table: { export: { xlsx: true } },
  });
  r.screen({ id: "item-plain", type: "entityList", entity: "item", columns: [...COLUMNS] });
  r.screen({
    id: "item-admin",
    type: "entityList",
    entity: "item",
    columns: [...COLUMNS],
    access: { roles: ["Admin"] },
    table: { export: { xlsx: true } },
  });
  r.screen({
    id: "item-rows",
    type: "projectionList",
    query: "xl:query:item:rows",
    columns: [
      "label",
      { field: "score", valueType: "number" },
      {
        field: "decision",
        label: "xl.rows.col.decision",
        renderer: { format: "enumOption", keyPrefix: "xl.rows.decision." },
      },
      {
        field: "decidedAt",
        label: "xl.rows.col.decidedAt",
        renderer: { format: "timestamp", timeZone: "Asia/Tokyo" },
      },
      // Array values: each element is translated on its own, as the web list does.
      {
        field: "decisions",
        renderer: { format: "enumOption", keyPrefix: "xl.rows.decision." },
      },
      // The field-option convention: "xl:entity:item:field:status:option:<value>".
      { field: "statuses", renderer: { format: "enumOption", optionsOf: "xl:item.status" } },
      { field: "decidedOn", renderer: { format: "date" } },
      // An invalid zone falls back to the zone of the request.
      { field: "closedAt", renderer: { format: "timestamp", timeZone: "Not/AZone" } },
    ],
    table: { export: { xlsx: true } },
  });
});

// Boot validation would reject this screen; the check of the route is the second line of defence.
export const dispatchOnlyExportFeature = defineFeature("xd", (r) => {
  const row = z.object({ id: z.string() });
  r.queryHandler({
    name: "rows",
    schema: z.object({}),
    access: OPEN_TO_ALL,
    dispatchOnly: true,
    outputSchema: z.object({ rows: z.array(row), nextCursor: z.string().nullable() }),
    handler: async () => ({ rows: [{ id: "row-1" }], nextCursor: null }),
  });
  r.translations({ keys: {} });
  r.screen({
    id: "rows",
    type: "projectionList",
    query: "xd:query:rows",
    columns: ["id"],
    table: { export: { xlsx: true } },
  });
});

export const LIST_SCREEN = "xl:screen:item-list";
export const OPEN_SCREEN = "xl:screen:item-open";
export const PLAIN_SCREEN = "xl:screen:item-plain";
export const ADMIN_SCREEN = "xl:screen:item-admin";
export const ROWS_SCREEN = "xl:screen:item-rows";
export const CREATE_ITEM = "xl:write:item:create";
export const CREATE_CUSTOMER = "xl:write:customer:create";
