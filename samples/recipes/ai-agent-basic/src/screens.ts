import {
  createNumberField,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";
import type {
  ActionFormScreenDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { TICKET_CLOSE_QN, writeAccess } from "./constants.ts";

export const ticketEditScreen: EntityEditScreenDefinition = {
  id: "ticket-edit",
  type: "entityEdit",
  entity: "ticket",
  layout: {
    sections: [
      {
        title: "service-desk:section.ticket",
        columns: 2,
        fields: [
          { field: "number", span: 2 },
          { field: "subject", span: 2 },
          // Set once on create; only a ticket that already exists has a status.
          {
            field: "customerEmail",
            span: 2,
            readOnly: { field: "status", in: ["open", "closed", "purged"] },
          },
        ],
      },
    ],
  },
};

export const ticketListScreen: EntityListScreenDefinition = {
  id: "ticket-list",
  type: "entityList",
  entity: "ticket",
  columns: ["subject", "status"],
  defaultSort: { field: "subject", dir: "asc" },
  createLabel: "service-desk:actions.new",
  rowActions: [
    { kind: "navigate", id: "edit", label: "service-desk:actions.edit", screen: "ticket-edit" },
  ],
};

export const ticketCloseFormScreen: ActionFormScreenDefinition = {
  id: "ticket-close-form",
  type: "actionForm",
  handler: TICKET_CLOSE_QN,
  fields: {
    id: createTextField({
      required: true,
      personal: false,
      reason: "technical_reference",
    }),
    version: createNumberField({
      required: true,
      integer: true,
      personal: false,
      reason: "technical_reference",
    }),
    status: createSelectField({
      options: ["closed"] as const,
      required: true,
      default: "closed",
      personal: false,
      reason: "support_ticket_status",
    }),
  },
  layout: {
    sections: [
      {
        fields: [{ field: "id", visible: false }, { field: "version", visible: false }, "status"],
      },
    ],
  },
  access: writeAccess,
  dormant: true,
  cancelTarget: false,
};
