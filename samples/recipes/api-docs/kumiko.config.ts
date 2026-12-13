import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { defineAppConfig } from "@cosmicdrift/kumiko-framework/config";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { patFeature, ticketingFeature } from "./src/feature";

const PURGE_REASON =
  "Purging is an admin chore that stays in the app and is never offered to API clients.";

export default defineAppConfig({
  features: [
    createAuthFoundationFeature(),
    ticketingFeature,
    patFeature(),
    // One line makes the app an MCP server at POST /api/mcp; tokens of kind "mcp" reach the same
    // handlers as the API docs describe, cut down to low-risk queries and allowlisted proposals.
    // The server writes every token call to the access log and builds its tools from the agent catalog.
    createAgentToolsFeature(),
    createAuditFeature(),
    createMcpServerFeature(),
    localeDe(),
  ],
  includeBundled: true,
  client: { entries: ["src/client.tsx"] },
  ports: { dev: 4520, e2e: 4521, infra: { postgres: 15520 } },
  apiDocs: {
    appName: "Helpdesk",
    baseUrl: "https://ticketing.example.com",
    locales: ["en", "de"],
    planNote: {
      en: "API tokens are included in every Helpdesk plan.",
      de: "API-Tokens sind in jedem Helpdesk-Tarif enthalten.",
    },
    // The sample ships no webhook sender, so its text cannot promise signing or retries.
    webhookDelivery: {
      en: "Webhook deliveries come from the delivery service your Helpdesk operator runs. Ask the operator how deliveries are signed and how often a failed one is retried. Answer within a few seconds and treat repeated deliveries of the same event as one.",
      de: "Webhook-Zustellungen kommen vom Zustelldienst, den der Betreiber deines Helpdesks betreibt. Frag den Betreiber, wie Zustellungen signiert sind und wie oft eine fehlgeschlagene wiederholt wird. Antworte innerhalb weniger Sekunden und behandle wiederholte Zustellungen desselben Ereignisses als eine.",
    },
    uiOnlyWrites: [
      {
        pattern: "ticketing:write:ticket:purge",
        reason: PURGE_REASON,
      },
    ],
  },
});
