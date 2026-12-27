import { defineUnmanagedTable } from "@cosmicdrift/kumiko-framework/db";

export const GAME_SANCTION_DAY_ENTITY_NAME = "game-sanction-day";

// One row per player and UTC day. A store table on purpose: it is written with every move and
// nobody needs its former values.
export const gameSanctionDayTable = defineUnmanagedTable({
  tableName: "store_game_sanction_days",
  columns: [
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "user_id", pgType: "text", notNull: true },
    { name: "day", pgType: "text", notNull: true },
    { name: "counters", pgType: "jsonb", notNull: true },
    { name: "exceeded", pgType: "jsonb", notNull: true },
    { name: "marked", pgType: "boolean", notNull: true },
    { name: "app_version", pgType: "text", notNull: false },
  ],
  compositePrimaryKey: {
    name: "store_game_sanction_days_pk",
    columns: ["tenant_id", "user_id", "day"],
  },
  indexes: [
    {
      name: "store_game_sanction_days_marked_idx",
      columns: ["tenant_id", "marked", "day", "user_id"],
    },
    { name: "store_game_sanction_days_day_idx", columns: ["tenant_id", "day", "user_id"] },
  ],
});
