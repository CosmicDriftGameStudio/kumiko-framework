import { EXT_MCP_HANDLER } from "@cosmicdrift/kumiko-framework/api";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { AGENT_TOOLS_FEATURE_NAME } from "../agent-tools/index.ts";
import { MCP_SERVER_FEATURE_NAME } from "./constants.ts";
import { createMcpRouteHandler } from "./handler.ts";
import type { McpServerOptions } from "./options.ts";

// The CLI reads the options back to compute the tool-name snapshot without booting a server.
const optionsByFeature = new WeakMap<FeatureDefinition, McpServerOptions>();

export function mcpServerOptionsOf(feature: FeatureDefinition): McpServerOptions | undefined {
  return optionsByFeature.get(feature);
}

export function createMcpServerFeature(options: McpServerOptions = {}): FeatureDefinition {
  const feature = defineFeature(MCP_SERVER_FEATURE_NAME, (r) => {
    r.describe(
      "Serves the app's handlers as MCP tools at POST /api/mcp for external agents (Claude, Claude Code, n8n) that authenticate with an MCP personal access token. Only low-risk queries and allowlisted proposal writes are exposed, cut by the token's scopes; fields marked pii never leave.",
    );
    r.uiHints({ displayLabel: "MCP server", category: "ai", recommended: false });
    r.toggleable({ default: true });
    r.requires({ features: ["personal-access-tokens", AGENT_TOOLS_FEATURE_NAME, "audit"] });
    // The framework mounts /api/mcp but cannot import this package; it reads the handler from its
    // own app's registry, so several apps in one process never share a handler.
    r.extendsRegistrar(EXT_MCP_HANDLER, {});
    r.applyExtension({
      name: EXT_MCP_HANDLER,
      entity: MCP_SERVER_FEATURE_NAME,
      createHandler: (deps) => createMcpRouteHandler(deps, options),
      ...(options.oauth !== undefined && { oauth: options.oauth }),
    });
  });
  optionsByFeature.set(feature, options);
  return feature;
}
