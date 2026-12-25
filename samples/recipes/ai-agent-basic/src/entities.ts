import {
  createEntity,
  createEntityExecutor,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";

// The entity needs a description too: once a described handler makes it
// reachable, the agent has to be able to explain the schema it is filling.
export const ticketEntity = createEntity({
  name: "ticket",
  table: "read_sample_service_desk_tickets",
  description:
    "A customer support ticket: a subject line, the customer's email address and its lifecycle status.",
  fields: {
    number: createTextField({
      required: true,
      searchable: true,
      personal: false,
      reason: "support_ticket_number_is_business_data",
    }),
    subject: createTextField({
      required: true,
      searchable: true,
      filterable: true,
      sortable: true,
      personal: false,
      reason: "support_ticket_subject_is_business_data",
    }),
    customerEmail: createTextField({
      required: true,
      format: "email",
      maxLength: 320,
      personal: { of: "id" },
      find: "none",
    }),
    status: createSelectField({
      options: ["open", "closed", "purged"] as const,
      required: true,
      default: "open",
      filterable: true,
    }),
  },
});

export const { table: ticketTable, executor: ticketExecutor } = createEntityExecutor(ticketEntity);
