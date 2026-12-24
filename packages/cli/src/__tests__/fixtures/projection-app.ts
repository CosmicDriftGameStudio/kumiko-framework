import { table, uuid } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";

const itemEntity = createEntity({
  name: "clistate-item",
  table: "read_clistate_items",
  fields: { name: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});

export default {
  features: [
    defineFeature("clistatetest", (r) => {
      r.entity(itemEntity);
      r.projection({
        name: "items-per-group",
        source: "clistate-item",
        table: table("read_clistate_counts", { id: uuid("id").primaryKey() }),
        apply: {},
      });
    }),
  ],
};
