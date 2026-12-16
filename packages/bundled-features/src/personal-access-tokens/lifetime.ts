import {
  DEFAULT_MCP_TOKEN_MAX_DAYS,
  MCP_TOKEN_MAX_DAYS_KEY,
  PAT_DEFAULT_EXPIRES_IN_DAYS,
  type PatKind,
} from "./web/constants.ts";

export type PatConfigReader =
  | ((key: typeof MCP_TOKEN_MAX_DAYS_KEY) => Promise<unknown>)
  | undefined;

export async function mcpMaxDays(config: PatConfigReader): Promise<number> {
  const configured = await config?.(MCP_TOKEN_MAX_DAYS_KEY);
  return typeof configured === "number" ? configured : DEFAULT_MCP_TOKEN_MAX_DAYS;
}

// The lifetime a token gets when the form sends none; the create form shows the same number.
export async function defaultLifetimeDays(kind: PatKind, config: PatConfigReader): Promise<number> {
  return kind === "mcp"
    ? Math.min(PAT_DEFAULT_EXPIRES_IN_DAYS, await mcpMaxDays(config))
    : PAT_DEFAULT_EXPIRES_IN_DAYS;
}
