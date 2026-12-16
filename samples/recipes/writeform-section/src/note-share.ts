// A secretMint screen whose form explains itself: help under each field, start values from a
// query, a text per checkbox and a "send code" button.

import {
  createMultiSelectField,
  createNumberField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { open } from "./schema/note";

const SHARE_PARTS = ["body", "comments"] as const;
const DEFAULT_SHARE_DAYS = 30;
// Stands in for a code a real app would generate, mail and store with an expiry.
export const DEMO_CODE = "123456";
export const DEMO_REQUEST_ID = "demo-request";

export const noteShareFeature = defineFeature("note-share", (r) => {
  r.translations({
    keys: {
      "screen:note-share.title": { en: "Share note" },
      "note-share:share.days.help": { en: "After that the link stops working." },
      "note-share:share.part.comments": { en: "Everybody with the link reads them." },
      "note-share:share.code.send": { en: "Send code" },
      "note-share:share.code.sent": { en: "We sent you a code." },
      "note-share:share.link": { en: "Link" },
      "note-share:share.until": { en: "Valid until" },
      "note-share:entity:__action-form__:field:parts": { en: "What is shared?" },
      "note-share:entity:__action-form__:field:parts:option:body": { en: "Text" },
      "note-share:entity:__action-form__:field:parts:option:comments": { en: "Comments" },
      "note-share:entity:__action-form__:field:days": { en: "Valid for (days)" },
      "note-share:entity:__action-form__:field:code": { en: "Code" },
      "note-share:entity:__action-form__:field:codeRequestId": { en: "Code request" },
    },
  });

  r.queryHandler({
    name: "note:share-form",
    schema: z.object({}),
    handler: async () => ({ days: DEFAULT_SHARE_DAYS }),
    ...open,
  });

  r.writeHandler({
    name: "note:request-share-code",
    schema: z.object({}),
    handler: async () => ({ isSuccess: true as const, data: { requestId: DEMO_REQUEST_ID } }),
    ...open,
  });

  r.writeHandler({
    name: "note:share",
    schema: z.object({
      parts: z.array(z.enum(SHARE_PARTS)).min(1),
      days: z.number().int().positive(),
      code: z.string(),
      codeRequestId: z.string(),
    }),
    handler: async (event, ctx) => {
      const { code, codeRequestId, days } = event.payload;
      if (code !== DEMO_CODE || codeRequestId !== DEMO_REQUEST_ID) {
        throw new UnprocessableError("code_invalid");
      }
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
      code: createTextField({
        required: true,
        personal: false,
        reason: "one_time_code",
      }),
      codeRequestId: createTextField({ personal: false, reason: "code_request_id" }),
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
            {
              field: "code",
              codeRequest: {
                handler: "note-share:write:note:request-share-code",
                label: "note-share:share.code.send",
                sentText: "note-share:share.code.sent",
                resultField: "requestId",
                targetField: "codeRequestId",
              },
            },
            { field: "codeRequestId", visible: false },
          ],
        },
      ],
    },
    reveal: {
      fields: [
        { field: "path", label: "note-share:share.link", display: "appUrl" },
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
