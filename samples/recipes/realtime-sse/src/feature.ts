import { createPresenceFeature } from "@cosmicdrift/kumiko-bundled-features/presence";
import { insertOne, table, uuid } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityDeleteHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const messageEntity = createEntity({
  name: "message",
  table: "read_sample_messages",
  fields: {
    channel: createTextField({ personal: false, reason: "is_business_data", required: true }),
    text: createTextField({ personal: { of: "id" }, find: "none", required: true }),
    author: createTextField({ personal: { of: "id" }, find: "none" }),
  },
  softDelete: true,
});

const userWrite = { access: { roles: ["Admin", "User"] } } as const;
const userRead = { access: { roles: ["Admin", "User"] } } as const;
const adminWrite = { access: { roles: ["Admin"] } } as const;

export const chatFeature = defineFeature("chat", (r) => {
  r.crud(messageEntity, {
    write: userWrite,
    read: userRead,
    verbs: { detail: false, restore: false, delete: false },
  });
  r.writeHandler(defineEntityDeleteHandler("message", messageEntity, adminWrite));
});

// Who else has a message open. The heartbeat is an ordinary write; the others learn about a
// change through an SSE frame addressed to them (`presence:event:changed`, no names inside),
// then refetch with `usePresence` / `usePresenceList` on the client.
export const presenceFeature = createPresenceFeature({
  entities: ["message"],
  roles: ["Admin", "User"],
});

export const postedMessagesTable = table("read_sample_posted_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  messageId: uuid("message_id").notNull(),
});

// A public counter over a projection. The projection runs after the write, so a signal of the
// message itself would come too early: `liveSources` signals once the projection has committed.
export const chatActivityFeature = defineFeature("chat-activity", (r) => {
  r.requires({ features: ["chat"] });
  r.multiStreamProjection({
    name: "posted-messages",
    table: postedMessagesTable,
    apply: {
      "message.created": async (event, tx) => {
        await insertOne(tx, postedMessagesTable, {
          tenantId: event.tenantId,
          messageId: event.aggregateId,
        });
      },
    },
  });
  // Every visitor gets the same number, so the server computes it once per change and pushes it
  // to all connections of `/api/sse?answers=chat-activity:query:posted-count`.
  r.queryHandler({
    name: "posted-count",
    schema: z.object({}),
    access: { roles: ["anonymous", "Admin", "User"] },
    rateLimit: { per: "ip", limit: 60, windowSeconds: 60 },
    liveSources: ["chat-activity:projection:posted-messages"],
    sharedAnswer: true,
    handler: async (_query, ctx) => ({
      posted: (await ctx.db.selectMany(postedMessagesTable)).length,
    }),
  });
});
