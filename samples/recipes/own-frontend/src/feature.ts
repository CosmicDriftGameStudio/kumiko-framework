import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

// In memory to keep the sample about the client; a real app stores an entity.
const notes: { tenantId: string; owner: string; text: string }[] = [];

export const notesFeature = defineFeature("notes", (r) => {
  r.writeHandler({
    name: "note:add",
    schema: z.object({ text: z.string().min(1) }),
    access: { roles: ["User"] },
    handler: async (event) => {
      notes.push({
        tenantId: event.user.tenantId,
        owner: event.user.id,
        text: event.payload.text,
      });
      return { isSuccess: true, data: { text: event.payload.text } };
    },
  });
  r.queryHandler({
    name: "note:list",
    schema: z.object({}),
    access: { roles: ["User"] },
    handler: async (query) =>
      notes.filter((note) => note.tenantId === query.user.tenantId && note.owner === query.user.id),
  });
});
