// AI-Agent Basic Sample
// Shows: what a domain feature has to say about itself before the in-app
// agent can use it. Agent exposure is fail-closed — a handler without a
// `description` stays invisible to the model no matter which roles the
// caller has — so every handler here carries one, and the two custom
// writes additionally declare how dangerous they are via `agent.risk`.

import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { FEATURE_NAME, writeAccess } from "./constants.ts";
import { ticketEntity } from "./entities.ts";
import { ticketCloseHandler } from "./handlers/ticket-close.write.ts";
import { ticketPurgeHandler } from "./handlers/ticket-purge.write.ts";
import { ticketReplyHandler } from "./handlers/ticket-reply.write.ts";
import { SERVICE_DESK_TRANSLATIONS } from "./i18n.ts";
import { ticketCloseFormScreen, ticketEditScreen, ticketListScreen } from "./screens.ts";
import { registerTicketMails } from "./ticket-mails.ts";

const readAccess = { roles: ["User", "Member", "Admin", "TenantAdmin"] } as const;

export const serviceDeskFeature = defineFeature(FEATURE_NAME, (r) => {
  r.translations({ keys: SERVICE_DESK_TRANSLATIONS });

  r.crud(ticketEntity, {
    write: { access: writeAccess },
    read: { access: readAccess },
    verbs: { create: true, update: true, delete: false, restore: false, list: true, detail: true },
    // Status moves only through close/purge, which enforce the transition guard and
    // the risk tiers; a generic update could otherwise purge or un-purge a ticket.
    // The reply goes to customerEmail, so the model must never be able to set it: not on
    // an existing ticket, and not through a ticket it creates itself.
    excludeFields: { update: ["status", "customerEmail"] },
    agents: { create: { expose: false } },
    // Per-verb descriptions are what turn generated CRUD into agent tools —
    // a verb without one reaches the model with no description of what it does.
    descriptions: {
      create: "Create a support ticket with a subject line and the customer's email address.",
      update: "Update a support ticket's subject.",
      list: "Search support tickets by subject and status.",
      detail: "Read one support ticket by id.",
    },
  });

  registerTicketMails(r);

  r.writeHandler(ticketCloseHandler);
  r.writeHandler(ticketPurgeHandler);
  r.writeHandler(ticketReplyHandler);

  r.screen(ticketCloseFormScreen);
  r.screen(ticketListScreen);
  r.screen(ticketEditScreen);
  r.nav({
    id: "tickets",
    label: "service-desk:nav.tickets",
    icon: "list",
    screen: "service-desk:screen:ticket-list",
    order: 10,
  });
  r.workspace({
    id: "main",
    label: "service-desk:workspace.main",
    icon: "briefcase",
    default: true,
    access: { roles: ["User", "Member", "Admin", "TenantAdmin"] },
    nav: [
      "service-desk:nav:tickets",
      "config:nav:audience-tenant",
      "document-designer:nav:templates",
      "ai-foundation:nav:connections",
      "ai-foundation:nav:standard-models",
      "ai-pipeline:nav:trial-form",
      "ai-pipeline:nav:trial-runs",
      "ai-provider-openai-compat:nav:model-profiles",
      "prompt-store:nav:prompt-admin",
    ],
  });
});
