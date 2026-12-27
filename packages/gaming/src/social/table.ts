import { defineUnmanagedTable } from "@cosmicdrift/kumiko-framework/db";

export const GAME_FRIENDSHIP_ENTITY_NAME = "game-friendship";
export const GAME_BLOCK_ENTITY_NAME = "game-block";

// Store tables on purpose: they change often and nobody needs their former values.

// One row per pair, user_a being the smaller id, so two requests can never become two friendships.
export const gameFriendshipTable = defineUnmanagedTable({
  tableName: "store_game_friendships",
  columns: [
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "user_a", pgType: "text", notNull: true },
    { name: "user_b", pgType: "text", notNull: true },
    { name: "requested_by", pgType: "text", notNull: true },
    { name: "request_id", pgType: "uuid", notNull: true },
    { name: "accepted", pgType: "boolean", notNull: true },
    // time of the request, or of the acceptance once accepted
    { name: "since", pgType: "timestamptz", notNull: true },
  ],
  compositePrimaryKey: {
    name: "store_game_friendships_pk",
    columns: ["tenant_id", "user_a", "user_b"],
  },
  indexes: [
    { name: "store_game_friendships_user_b_idx", columns: ["tenant_id", "user_b"] },
    { name: "store_game_friendships_request_idx", columns: ["tenant_id", "request_id"] },
  ],
});

export const gameBlockTable = defineUnmanagedTable({
  tableName: "store_game_blocks",
  columns: [
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "user_id", pgType: "text", notNull: true },
    { name: "blocked_user_id", pgType: "text", notNull: true },
    { name: "since", pgType: "timestamptz", notNull: true },
  ],
  compositePrimaryKey: {
    name: "store_game_blocks_pk",
    columns: ["tenant_id", "user_id", "blocked_user_id"],
  },
  indexes: [{ name: "store_game_blocks_blocked_idx", columns: ["tenant_id", "blocked_user_id"] }],
});
