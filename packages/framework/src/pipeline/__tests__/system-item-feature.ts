import { table as pgTable, text, uuid } from "../../db/dialect.ts";
import { insertOne } from "../../db/query.ts";
import { createEntity, defineApply, defineFeature } from "../../engine/index.ts";
import { plainText } from "./pipeline-stage.ts";

const systemItemEntity = createEntity({
  name: "system-item",
  table: "read_inline_system_items",
  fields: { label: plainText },
});
export const systemItemLogTable = pgTable("read_inline_system_item_log", {
  itemId: uuid("item_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label").notNull(),
});

export const systemFeature = defineFeature("inline-system", (r) => {
  r.systemScope();
  const systemAccess = { access: { roles: ["SystemAdmin"] } };
  r.crud(systemItemEntity, { write: systemAccess, read: systemAccess });
  r.projection({
    name: "item-log",
    source: "system-item",
    table: systemItemLogTable,
    apply: {
      "system-item.created": defineApply<{ label: string }>(async (event, tx) => {
        const { aggregateId: itemId, tenantId, payload } = event;
        await insertOne(tx, systemItemLogTable, { itemId, tenantId, label: payload.label });
      }),
    },
  });
});
