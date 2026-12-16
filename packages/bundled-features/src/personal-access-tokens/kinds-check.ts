import { MCP_FEATURE_NAME } from "@cosmicdrift/kumiko-framework/api";
import { bootRuleError, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { PERSONAL_ACCESS_TOKENS_BOOT_RULES } from "./boot-rules.ts";
import { PAT_FEATURE, type PatKind } from "./web/constants.ts";

// The form is built before the app is composed, so it cannot look for mcp-server itself.
export function validateMcpKindMatchesServer(
  kinds: readonly PatKind[],
  features: readonly FeatureDefinition[],
): void {
  const offersMcp = kinds.includes("mcp");
  const hasMcpServer = features.some((feature) => feature.name === MCP_FEATURE_NAME);
  if (offersMcp && !hasMcpServer) {
    throw bootRuleError(PERSONAL_ACCESS_TOKENS_BOOT_RULES.mcpKindWithoutServer, {
      message: `[${PAT_FEATURE}] kinds offers "mcp" but "${MCP_FEATURE_NAME}" is not mounted, so such a token would work nowhere.`,
    });
  }
  if (hasMcpServer && !offersMcp) {
    throw bootRuleError(PERSONAL_ACCESS_TOKENS_BOOT_RULES.mcpServerWithoutKind, {
      message: `[${PAT_FEATURE}] "${MCP_FEATURE_NAME}" is mounted but kinds does not offer "mcp", so nobody could create a token for it.`,
    });
  }
}
