import { defineQueryHandler, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
import { NOTE_CATEGORIES, open } from "../schema/note";

export const setCategoryHandler = defineWriteHandler({
  name: "note:set-category",
  schema: z.object({ id: z.string(), category: z.enum(NOTE_CATEGORIES) }),
  handler: async () => ({ isSuccess: true as const, data: null }),
  ...open,
});

export const suggestReviewDateHandler = defineQueryHandler({
  name: "note:suggest-review-date",
  schema: z.object({ priority: z.number().nullish() }),
  handler: async (query) => {
    const urgent = (query.payload.priority ?? 0) >= 3;
    return {
      date: urgent ? "2027-01-08" : "2027-01-22",
      windowDays: urgent ? 7 : 21,
      openedOn: "2026-12-31",
    };
  },
  ...open,
});
