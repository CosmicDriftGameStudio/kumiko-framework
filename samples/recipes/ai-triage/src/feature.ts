// AI-Triage Sample
// Shows: a ticket-triage inbox that consumes the `ai-triage` feature
// server-side through ctx.dispatch.query. The action catalogue is owned by THIS
// feature — ai-triage stays domain-agnostic and only proposes actions from
// the list it is handed. The triage decision is stored for review; executing
// an action stays a human decision.

import {
  AI_TRIAGE,
  type AvailableAction,
  aiTriageFeature,
} from "@cosmicdrift/kumiko-ai-tasks/triage";
import {
  createEntity,
  createEntityExecutor,
  createLongTextField,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineFeature,
  withResponseData,
} from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound, failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import { z } from "zod";

// The catalogue is the integration contract: ai-triage never invents action
// types, so adding a capability to this list is the whole wiring step.
export const TICKET_ACTIONS: readonly AvailableAction[] = [
  { type: "reset-password", description: "Send a self-service password-reset link." },
  { type: "create-incident", description: "Open an incident for the on-call engineer." },
  { type: "escalate-network-team", description: "Hand the request to the network team queue." },
  { type: "close-as-duplicate", description: "Close it; an open request already covers this." },
];

export const requestEntity = createEntity({
  name: "support-ticket",
  table: "read_sample_support_tickets",
  description:
    "An inbound support message and, once triaged, its category and the top suggested action.",
  fields: {
    subject: createTextField({ required: true, personal: "tenant", find: "none" }),
    from: createTextField({ required: true, personal: "tenant", find: "none" }),
    body: createLongTextField({
      required: true,
      maxLength: 10_000,
      personal: "tenant",
      find: "none",
    }),
    // Filled by triage-request: the category plus the single best suggestion.
    // The full ranked list goes back in the write response only — persist
    // what you query later, return what you render now.
    triagedCategory: createTextField({ personal: false, reason: "is_business_data" }),
    suggestedAction: createTextField({ personal: false, reason: "is_business_data" }),
    suggestedActionRationale: createLongTextField({
      maxLength: 10_000,
      personal: "tenant",
      find: "none",
    }),
  },
});

// ai-triage's query is gated to TenantAdmin/SystemAdmin, and ctx.dispatch.query runs
// as the CURRENT user — so every handler that bridges into it carries the
// same gate instead of silently escalating via queryAs.
const adminOnly = { access: { roles: ["TenantAdmin", "SystemAdmin"] } } as const;

export const ticketTriageFeature = defineFeature("ticket-triage", (r) => {
  r.requires({ features: [aiTriageFeature.name] });
  r.entity(requestEntity);

  const { executor } = createEntityExecutor(requestEntity);

  r.writeHandler(
    defineEntityCreateHandler("support-ticket", requestEntity, {
      ...adminOnly,
      description: "Create a support ticket from an inbound message's subject, sender and body.",
    }),
  );
  r.queryHandler(
    defineEntityListHandler("support-ticket", requestEntity, {
      ...adminOnly,
      description: "List support tickets (paged), newest first.",
    }),
  );
  r.queryHandler(
    defineEntityDetailHandler("support-ticket", requestEntity, {
      ...adminOnly,
      description: "Read one support ticket by id, including its triage result if any.",
    }),
  );

  // The point of this sample: classify a request against OUR catalogue and
  // store the model's pick for review.
  r.writeHandler({
    name: "triage-request",
    schema: z.object({ id: z.uuid() }),
    // The model call takes seconds, so it runs before the write transaction opens: a slow
    // provider must not keep a database connection busy.
    beforeTransaction: async (event, ctx) => {
      const request = await executor.detail({ id: event.payload.id }, event.user, ctx.db);
      if (!request) {
        return failNotFound("support-ticket", event.payload.id);
      }

      // Cross-feature bridge: runs ai-triage's queryHandler as the current user.
      const result = await ctx.dispatch.query(AI_TRIAGE, {
        message: {
          subject: request["subject"] as string,
          from: request["from"] as string,
          body: request["body"] as string,
        },
        availableActions: [...TICKET_ACTIONS],
      });

      switch (result.type) {
        case "triage":
          return {
            isSuccess: true,
            data: {
              // The version the model read: a ticket edited meanwhile fails the update.
              version: request["version"] as number,
              category: result.category,
              proposedActions: result.proposedActions,
            },
          };
        case "clarify":
          // The model needs input it cannot assume — hand the question back
          // to the caller; the request is left untouched.
          return failUnprocessable("triage_needs_clarification", {
            message: "triage needs clarification",
            question: result.question,
            causeNote: result.reason,
          });
        case "error":
          return failUnprocessable("triage_failed", { message: result.message });
      }
    },
    handler: async (event, ctx) => {
      const { version, category, proposedActions } = event.prepared;
      // The model may return zero suggestions (e.g. spam → category only);
      // keep the highest-confidence one when there is any.
      const top = [...proposedActions].sort((a, b) => b.confidence - a.confidence)[0];
      const updated = await executor.update(
        {
          id: event.payload.id,
          version,
          changes: {
            triagedCategory: category,
            suggestedAction: top?.actionType ?? null,
            suggestedActionRationale: top?.rationale ?? null,
          },
        },
        event.user,
        ctx.db,
      );
      // Response-only payload: callers render the ranked list once,
      // nobody queries it later.
      return withResponseData(updated, { id: event.payload.id, proposedActions });
    },
    ...adminOnly,
    description:
      "Classify a support ticket against the configured action catalogue via the LLM provider and store the category and top suggestion for review; consumes provider budget and executes nothing.",
    agent: { risk: "mid" },
  });

  // The handler has no entity and no form screen, so its title and field label come from here.
  r.translations({
    keys: {
      "ticket-triage:write:triage-request:title": { en: "Triage request", de: "Anfrage einordnen" },
      "ticket-triage:write:triage-request:field:id": { en: "Request", de: "Anfrage" },
    },
  });
});
