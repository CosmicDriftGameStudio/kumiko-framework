import { MCP_FEATURE_NAME } from "@cosmicdrift/kumiko-framework/api";
import { AUDIT_FEATURE } from "./web/constants.ts";

// MCP never runs without its log: a tenant without audit is refused like one without mcp-server.
export const MCP_REQUIRED_FEATURES = [MCP_FEATURE_NAME, AUDIT_FEATURE] as const;

export async function isMcpEnabledFor(
  isEnabled: (feature: string) => Promise<boolean>,
): Promise<boolean> {
  for (const feature of MCP_REQUIRED_FEATURES) {
    if (!(await isEnabled(feature))) return false;
  }
  return true;
}
