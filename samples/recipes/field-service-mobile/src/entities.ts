import {
  createDateField,
  createEntity,
  createImageField,
  createReferenceField,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  NOTE_MAX_LENGTH,
  NOTE_SOURCES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
} from "./constants.ts";

const OPEN_STATUSES = ["scheduled", "in-progress", "waiting-for-parts"];

const businessText = (reason: string) => ({ personal: false, reason }) as const;

export const workOrderEntity = createEntity({
  name: "work-order",
  table: "read_sample_field_service_work_orders",
  description:
    "A maintenance job for a customer site: what to do, where, on which asset, when, and how far it is.",
  fields: {
    number: createTextField({
      required: true,
      searchable: true,
      sortable: true,
      ...businessText("work_order_number_is_business_data"),
    }),
    title: createTextField({
      required: true,
      searchable: true,
      sortable: true,
      ...businessText("work_order_title_is_business_data"),
    }),
    customer: createTextField({
      required: true,
      searchable: true,
      sortable: true,
      ...businessText("customer_is_a_company_name"),
    }),
    address: createTextField({ ...businessText("site_address_is_a_company_address") }),
    asset: createTextField({ searchable: true, ...businessText("asset_is_equipment_data") }),
    scheduledDate: createDateField({ required: true, sortable: true, filterable: true }),
    status: createSelectField({
      options: WORK_ORDER_STATUSES,
      required: true,
      filterable: true,
      optionTones: {
        scheduled: "neutral",
        "in-progress": "accent",
        "waiting-for-parts": "warn",
        done: "ok",
      },
    }),
    priority: createSelectField({
      options: WORK_ORDER_PRIORITIES,
      required: true,
      filterable: true,
      optionTones: { low: "neutral", normal: "neutral", high: "bad" },
    }),
  },
  namedFilters: {
    open: { filters: () => [{ field: "status", op: "in", value: OPEN_STATUSES }] },
    overdue: {
      filters: ({ ctx }) => [
        { field: "status", op: "in", value: OPEN_STATUSES },
        { field: "scheduledDate", op: "lt", value: ctx.tz.today(ctx.tz.tenant).toString() },
      ],
    },
    today: {
      filters: ({ ctx }) => [
        { field: "status", op: "in", value: OPEN_STATUSES },
        { field: "scheduledDate", op: "eq", value: ctx.tz.today(ctx.tz.tenant).toString() },
      ],
    },
    waiting: { filters: () => [{ field: "status", op: "eq", value: "waiting-for-parts" }] },
  },
});

export const fieldNoteEntity = createEntity({
  name: "field-note",
  table: "read_sample_field_service_notes",
  description:
    "A note a technician leaves on the road: written, dictated or a photo, optionally tied to one work order.",
  fields: {
    text: createTextField({
      required: true,
      maxLength: NOTE_MAX_LENGTH,
      searchable: true,
      ...businessText("field_note_text_is_business_data"),
    }),
    photo: createImageField({ personal: false, reason: "is_business_data" }),
    workOrderId: createReferenceField({ entity: "work-order", filterable: true }),
    source: createSelectField({ options: NOTE_SOURCES, required: true, default: "write" }),
  },
});

export const partOrderEntity = createEntity({
  name: "part-order",
  table: "read_sample_field_service_part_orders",
  description:
    "A spare part ordered for one work order, written down by the technician or the assistant.",
  fields: {
    part: createTextField({
      required: true,
      searchable: true,
      ...businessText("part_description_is_business_data"),
    }),
    workOrderId: createReferenceField({ entity: "work-order", filterable: true }),
  },
});

export const customerNoticeEntity = createEntity({
  name: "customer-notice",
  table: "read_sample_field_service_customer_notices",
  description: "A short message to the customer of one work order, queued for the office to send.",
  fields: {
    message: createTextField({
      required: true,
      maxLength: NOTE_MAX_LENGTH,
      searchable: true,
      ...businessText("customer_message_is_business_data"),
    }),
    workOrderId: createReferenceField({ entity: "work-order", filterable: true }),
  },
});
