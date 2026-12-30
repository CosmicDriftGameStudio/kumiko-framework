import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";

export const mcpFeatures = [
  createPersonalAccessTokensFeature({
    scopes: { orders: { label: "Orders", read: ["orders:query:order:*"] } },
    kinds: ["mcp", "api"],
  }),
  createAgentToolsFeature(),
  createAuditFeature(),
  createMcpServerFeature(),
];
