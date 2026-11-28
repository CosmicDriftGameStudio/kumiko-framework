// WriteForm Section Sample
// Shows: a projectionDetail screen's `kind: "writeForm"` section — a
// self-persisting form embedded in a record detail page — rendered next to
// an established `entityEdit` form for the same fields. That side-by-side
// placement (see e2e/fixtures/client.tsx) is what makes a layout-parity
// comparison between the two form kinds possible.

import {
  createEntity,
  createNumberField,
  createSelectField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { NOTE_DETAIL_FIELDS } from "./note-fixture";

const NOTE_CATEGORIES = ["question", "bug", "idea"] as const;

const BODY_NOT_PERSONAL = {
  personal: false,
  reason: "is_business_data",
} as const;

// Shared by the entityEdit form and the writeForm section so the parity
// comparison can't drift through one-sided edits.
const NOTE_FIELDS = {
  title: createTextField({ personal: false, reason: "is_business_data", required: true }),
  body: createTextField(BODY_NOT_PERSONAL),
  category: createSelectField({ options: NOTE_CATEGORIES, default: "question" }),
  priority: createNumberField(),
};

const noteEntity = createEntity({
  name: "note",
  table: "read_sample_writeform_notes",
  fields: NOTE_FIELDS,
});

const open = {
  access: {
    openToAll: {
      reason:
        "demo recipe: any signed-in user manages every note; there is no per-user ownership in this sample",
    },
  },
} as const;

const commentPayloadSchema = z.object({
  title: z.string().optional(),
  body: z.string().optional(),
  category: z.enum(NOTE_CATEGORIES).optional(),
  priority: z.number().optional(),
  plan: z.string().optional(),
});

// The same rows feed the plan options query and the write guard below, so the renderer's
// disabled radio and the server's refusal cannot drift apart.
const PLAN_OPTIONS = [
  { value: "free", label: "Free", aside: "0 €/month" },
  { value: "pro", label: "Pro", aside: "12 €/month" },
  {
    value: "enterprise",
    label: "Enterprise",
    aside: "Price on request",
    disabled: true,
    hint: "Needs a signed contract first",
  },
] as const;

const approvePayloadSchema = z.object({
  noteId: z.string(),
  title: z.string().optional(),
  body: z.string().optional(),
});

export const noteDeskFeature = defineFeature("note-desk", (r) => {
  r.translations({
    keys: {
      "screen:note-edit.title": { en: "Edit note" },
      "screen:note-detail.title": { en: "Note" },
      "screen:note-triage.title": { en: "Triage note" },
      "screen:note-board.title": { en: "Note board" },
      "note-desk:triage.info-band": { en: "Check the category, then send the note on." },
      "note-desk:triage.badge-review": { en: "Needs review" },
      "note-desk:triage.priority-suffix": { en: "pts" },
      "note-desk:entity:note:field:title": { en: "Title" },
      "note-desk:entity:note:field:body": { en: "Body" },
      "note-desk:entity:note:field:category": { en: "Category" },
      "note-desk:entity:note:field:priority": { en: "Priority" },
      "note-desk:entity:__write-form-section__:field:title": { en: "Title" },
      "note-desk:entity:__write-form-section__:field:body": { en: "Body" },
      "note-desk:entity:__write-form-section__:field:category": { en: "Category" },
      "note-desk:entity:__write-form-section__:field:priority": { en: "Priority" },
    },
  });

  r.crud(noteEntity, { write: open, read: open });

  r.screen({
    id: "note-edit",
    type: "entityEdit",
    entity: "note",
    layout: {
      sections: [
        {
          title: "Note",
          columns: 2,
          fields: [{ field: "title", span: 2 }, "category", "priority", { field: "body", span: 2 }],
        },
      ],
    },
    access: open.access,
  });

  r.queryHandler({
    name: "note:summary",
    schema: z.object({ id: z.string() }),
    handler: async (query) => ({ id: query.payload.id, ...NOTE_DETAIL_FIELDS }),
    ...open,
  });

  r.writeHandler({
    name: "note:comment",
    schema: commentPayloadSchema,
    handler: async (event) => {
      // The renderer only greys a disabled option out; the write path has to refuse it too.
      const chosen = PLAN_OPTIONS.find((option) => option.value === event.payload.plan);
      if (chosen?.disabled === true) throw new UnprocessableError("plan_unavailable");
      return { isSuccess: true as const, data: null };
    },
    ...open,
  });

  r.queryHandler({
    name: "note:plan-options",
    schema: z.object({}),
    handler: async () => ({ rows: PLAN_OPTIONS }),
    ...open,
  });

  r.screen({
    id: "note-detail",
    type: "projectionDetail",
    query: "note-desk:query:note:summary",
    layout: {
      sections: [
        {
          // Same field set as note-edit's section — that's what makes the
          // two forms comparable in the e2e layout-parity spec.
          kind: "writeForm",
          title: "Add comment",
          columns: 2,
          fieldDefs: NOTE_FIELDS,
          fields: [{ field: "title", span: 2 }, "category", "priority", { field: "body", span: 2 }],
          handler: "note-desk:write:note:comment",
        },
      ],
    },
    access: open.access,
  });

  // An actionForm reaches the "assist" banner through `infoBand`; the layout field options
  // `badge`, `hintField` and `suffix` work on any form layout.
  r.screen({
    id: "note-triage",
    type: "actionForm",
    handler: "note-desk:write:note:comment",
    dormant: true,
    infoBand: "note-desk:triage.info-band",
    fields: {
      title: NOTE_FIELDS.title,
      body: NOTE_FIELDS.body,
      category: NOTE_FIELDS.category,
      priority: NOTE_FIELDS.priority,
      // Rows may carry `disabled`, `hint` (the reason) and `aside` (right-aligned in the card);
      // rows with an aside render the radio group as cards.
      plan: createSelectField({
        options: [],
        optionsQuery: "note-desk:query:note:plan-options",
        display: "radio",
      }),
    },
    layout: {
      sections: [
        {
          columns: 1,
          fields: [
            { field: "plan" },
            { field: "title", badge: { label: "note-desk:triage.badge-review", tone: "warn" } },
            { field: "category" },
            { field: "body", hintField: "category" },
            { field: "priority", suffix: "note-desk:triage.priority-suffix" },
          ],
        },
      ],
    },
    access: open.access,
  });

  r.writeHandler({
    name: "note:approve",
    schema: approvePayloadSchema,
    handler: async () => ({ isSuccess: true as const, data: null }),
    ...open,
  });

  // The footer action "approve" submits the form: one write with its own payload (noteId)
  // plus the form values, after form validation. The tab strip is phone-free; the "Review"
  // section stands above the "History" section there.
  r.screen({
    id: "note-approval",
    type: "projectionDetail",
    query: "note-desk:query:note:summary",
    layout: {
      mode: "tabs",
      narrowTabs: false,
      sections: [
        {
          id: "review",
          tabLabel: "Review",
          kind: "writeForm",
          title: "Decision",
          description: "Confirm the note and leave a reason.",
          descriptionNarrow: "Leave a reason.",
          columns: 1,
          fieldDefs: {
            title: NOTE_FIELDS.title,
            body: NOTE_FIELDS.body,
          },
          fields: ["title", { field: "body", hideOnNarrow: true }],
          handler: "note-desk:write:note:approve",
          submitWith: "approve",
        },
        {
          id: "history",
          tabLabel: "History",
          title: "History",
          titleOnNarrow: false,
          fields: ["category", "priority"],
        },
      ],
    },
    actions: [
      {
        id: "approve",
        label: "Approve",
        handler: "note-desk:write:note:approve",
        payload: { map: { noteId: "id" } },
        // Tabs layout: only the tab that mounts the form may show the action.
        showOnTabs: ["review"],
      },
    ],
    footerActions: ["approve"],
    access: open.access,
  });
  r.queryHandler({
    name: "note:rows",
    schema: z.object({ id: z.string() }),
    handler: async () => ({ rows: [], nextCursor: null }),
    ...open,
  });

  // Footer writeForm: the form sits under the body on every tab and its action "send" writes its
  // own payload (noteId) plus the form values in one call. The category column is a select the
  // user changes in place, only while the row is still open.
  r.screen({
    id: "note-board",
    type: "projectionDetail",
    query: "note-desk:query:note:summary",
    layout: {
      sections: [
        {
          kind: "relatedList",
          title: "Notes",
          query: "note-desk:query:note:rows",
          entity: "note",
          columns: [
            "title",
            {
              // The priority cell turns into the category dropdown while the note is still weighted.
              field: "priority",
              edit: {
                field: "category",
                handler: "note-desk:write:note:update",
                when: { field: "priority", ne: 0 },
                required: true,
              },
            },
          ],
        },
        {
          kind: "writeForm",
          placement: "footer",
          title: "Reply",
          fieldDefs: { body: NOTE_FIELDS.body },
          fields: ["body"],
          actions: [
            {
              id: "send",
              label: "Send",
              handler: "note-desk:write:note:approve",
              payload: { map: { noteId: "id" } },
            },
          ],
        },
      ],
    },
    access: open.access,
  });
});
