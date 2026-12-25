import {
  createEntity,
  createNumberField,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const NOTE_CATEGORIES = ["question", "bug", "idea"] as const;

const BODY_NOT_PERSONAL = {
  personal: false,
  reason: "is_business_data",
} as const;

// Shared by the entityEdit form and the writeForm section so the parity
// comparison can't drift through one-sided edits.
export const NOTE_FIELDS = {
  title: createTextField({ personal: false, reason: "is_business_data", required: true }),
  body: createTextField(BODY_NOT_PERSONAL),
  category: createSelectField({ options: NOTE_CATEGORIES, default: "question" }),
  priority: createNumberField(),
};

export const noteEntity = createEntity({
  name: "note",
  table: "read_sample_writeform_notes",
  fields: NOTE_FIELDS,
});

export const open = {
  access: {
    openToAll: {
      reason:
        "demo recipe: any signed-in user manages every note; there is no per-user ownership in this sample",
    },
  },
} as const;

export const commentPayloadSchema = z.object({
  title: z.string().optional(),
  body: z.string().optional(),
  category: z.enum(NOTE_CATEGORIES).optional(),
  priority: z.number().optional(),
  plan: z.string().optional(),
  reviewBy: z.string().optional(),
  followUpOn: z.string().optional(),
  remark: z.string().optional(),
});

export const approvePayloadSchema = z.object({
  noteId: z.string(),
  title: z.string().optional(),
  body: z.string().optional(),
});
