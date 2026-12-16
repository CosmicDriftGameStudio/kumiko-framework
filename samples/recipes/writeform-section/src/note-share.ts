// A secretMint screen whose form explains itself: help under each field, start values from a
// query and a text per checkbox.

import {
  createMultiSelectField,
  createNumberField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
import { open } from "./schema/note";

const SHARE_PARTS = ["body", "comments"] as const;
const DEFAULT_SHARE_DAYS = 30;

export const noteShareFeature = defineFeature("note-share", (r) => {
  r.translations({
    keys: {
      "screen:note-share.title": { en: "Share note" },
      "note-share:share.days.help": { en: "After that the link stops working." },
      "note-share:share.part.comments": { en: "Everybody with the link reads them." },
      "note-share:share.link": { en: "Link" },
      "note-share:share.link.help": { en: "Anyone with this link can read the note." },
      "note-share:share.until": { en: "Valid until" },
      "note-share:entity:__action-form__:field:parts": { en: "What is shared?" },
      "note-share:entity:__action-form__:field:parts:option:body": { en: "Text" },
      "note-share:entity:__action-form__:field:parts:option:comments": { en: "Comments" },
      "note-share:entity:__action-form__:field:days": { en: "Valid for (days)" },
    },
  });

  r.queryHandler({
    name: "note:share-form",
    schema: z.object({}),
    handler: async () => ({ days: DEFAULT_SHARE_DAYS }),
    ...open,
  });

  r.writeHandler({
    name: "note:share",
    schema: z.object({
      parts: z.array(z.enum(SHARE_PARTS)).min(1),
      days: z.number().int().positive(),
    }),
    handler: async (event, ctx) => {
      const { days } = event.payload;
      return {
        isSuccess: true as const,
        data: {
          path: "/shared/demo-secret",
          validUntil: ctx.tz
            .now()
            .add({ hours: 24 * days })
            .toString(),
        },
      };
    },
    ...open,
  });

  r.screen({
    id: "note-share",
    type: "secretMint",
    dormant: true,
    handler: "note-share:write:note:share",
    load: { query: "note-share:query:note:share-form" },
    fieldDescriptions: { days: "note-share:share.days.help" },
    fields: {
      parts: createMultiSelectField({
        options: SHARE_PARTS,
        display: "checkboxes",
        required: true,
      }),
      days: createNumberField({ required: true }),
    },
    layout: {
      sections: [
        {
          columns: 1,
          fields: [
            {
              field: "parts",
              optionDescriptions: { comments: "note-share:share.part.comments" },
            },
            "days",
          ],
        },
      ],
    },
    reveal: {
      fields: [
        {
          field: "path",
          label: "note-share:share.link",
          description: "note-share:share.link.help",
          display: "appUrl",
        },
        {
          field: "validUntil",
          label: "note-share:share.until",
          display: "date",
          copyable: false,
        },
      ],
    },
    access: open.access,
  });
});
