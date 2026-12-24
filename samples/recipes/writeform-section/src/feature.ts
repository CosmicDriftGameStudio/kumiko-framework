// WriteForm Section Sample
// Shows: a projectionDetail screen's `kind: "writeForm"` section — a
// self-persisting form embedded in a record detail page — rendered next to
// an established `entityEdit` form for the same fields. That side-by-side
// placement (see e2e/fixtures/client.tsx) is what makes a layout-parity
// comparison between the two form kinds possible.

import {
  createDateField,
  createSelectField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";
import { NOTE_DETAIL_FIELDS, PLAN_OPTIONS } from "./note-fixture";
import {
  approvePayloadSchema,
  commentPayloadSchema,
  NOTE_FIELDS,
  noteEntity,
  open,
} from "./schema/note";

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
      "note-desk:triage.suggest-review": { en: "Suggest a date" },
      "note-desk:triage.review-window": { en: "Review window (days)" },
      "note-desk:triage.review-opened": { en: "Opened on" },
      "note-desk:entity:__action-form__:field:reviewBy": { en: "Review by" },
      "note-desk:entity:note:field:title": { en: "Title" },
      "note-desk:entity:note:field:body": { en: "Body" },
      "note-desk:entity:note:field:category": { en: "Category" },
      "note-desk:entity:note:field:priority": { en: "Priority" },
      "note-desk:entity:__write-form-section__:field:title": { en: "Title" },
      "note-desk:entity:__write-form-section__:field:body": { en: "Body" },
      "note-desk:entity:__write-form-section__:field:category": { en: "Category" },
      "note-desk:entity:__write-form-section__:field:priority": { en: "Priority" },
      "note-desk:entity:__action-form__:field:plan": { en: "Plan" },
      "note-desk:entity:__action-form__:field:title": { en: "Title" },
      "note-desk:entity:__action-form__:field:body": { en: "Body" },
      "note-desk:entity:__action-form__:field:category": { en: "Category" },
      "note-desk:entity:__action-form__:field:priority": { en: "Priority" },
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
      if (chosen !== undefined && "disabled" in chosen)
        throw new UnprocessableError("plan_unavailable");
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
      // the cards come from `radioVariant`, not from the aside.
      plan: createSelectField({
        options: [],
        optionsQuery: "note-desk:query:note:plan-options",
        display: "radio",
        radioVariant: "card",
      }),
      reviewBy: createDateField(),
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
            // A date fillAction: the button shows only for a bug, the query reads the priority, and
            // `facts` list more of its answer under the field until the date is typed over.
            {
              field: "reviewBy",
              fillAction: {
                label: "note-desk:triage.suggest-review",
                query: "note-desk:query:note:suggest-review-date",
                field: "date",
                params: { pick: ["priority"] },
                visible: { field: "category", eq: "bug" },
                facts: [
                  { field: "windowDays", label: "note-desk:triage.review-window" },
                  { field: "openedOn", label: "note-desk:triage.review-opened", type: "date" },
                ],
              },
            },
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
          // On a phone the category stands under the title, and the note's own page starts with a
          // card that opens its detail screen.
          phoneRow: {
            summaryField: "category",
            link: { titleField: "title", screen: "note-detail", entityIdField: "id" },
          },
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
