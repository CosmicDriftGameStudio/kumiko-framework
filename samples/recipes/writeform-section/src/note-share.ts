// A secretMint screen whose form explains itself: help under each field, start values from a
// query, a text per checkbox and a "send code" button.

import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import {
  createMultiSelectField,
  createNumberField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { open } from "./schema/note";

const SHARE_PARTS = ["body", "comments"] as const;
const DEFAULT_SHARE_DAYS = 30;
// Stands in for a code a real app would generate, mail and store with an expiry.
export const DEMO_CODE = "123456";
export const DEMO_REQUEST_ID = "demo-request";

export const NOTE_SHARE_TRANSLATIONS = {
  "screen:note-share.title": { en: "Share note" },
  "note-desk:share.days.help": { en: "After that the link stops working." },
  "note-desk:share.part.comments": { en: "Everybody with the link reads them." },
  "note-desk:share.code.send": { en: "Send code" },
  "note-desk:share.code.sent": { en: "We sent you a code." },
  "note-desk:share.link": { en: "Link" },
  "note-desk:share.until": { en: "Valid until" },
  "note-desk:entity:__action-form__:field:parts": { en: "What is shared?" },
  "note-desk:entity:__action-form__:field:parts:option:body": { en: "Text" },
  "note-desk:entity:__action-form__:field:parts:option:comments": { en: "Comments" },
  "note-desk:entity:__action-form__:field:days": { en: "Valid for (days)" },
  "note-desk:entity:__action-form__:field:code": { en: "Code" },
  "note-desk:entity:__action-form__:field:codeRequestId": { en: "Code request" },
} as const;

export function registerNoteShare(r: FeatureRegistrar): void {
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
    handler: "note-desk:write:note:share",
    load: { query: "note-desk:query:note:share-form" },
    fieldDescriptions: { days: "note-desk:share.days.help" },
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
              optionDescriptions: { comments: "note-desk:share.part.comments" },
            },
            "days",
            {
              field: "code",
              codeRequest: {
                handler: "note-desk:write:note:request-share-code",
                label: "note-desk:share.code.send",
                sentText: "note-desk:share.code.sent",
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
        { field: "path", label: "note-desk:share.link", display: "appUrl" },
        {
          field: "validUntil",
          label: "note-desk:share.until",
          display: "date",
          copyable: false,
        },
      ],
    },
    access: open.access,
  });
}
