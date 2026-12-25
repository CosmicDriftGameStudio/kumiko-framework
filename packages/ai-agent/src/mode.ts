import { AGENT_MODES, type AgentMode } from "./types.ts";

const MODE_RANK: Readonly<Record<AgentMode, number>> = { "read-only": 0, approval: 1, edit: 2 };

export function isAgentMode(value: unknown): value is AgentMode {
  return typeof value === "string" && (AGENT_MODES as readonly string[]).includes(value);
}

/**
 * Server-side clamp: the effective mode is the STRICTER of the tenant's
 * configured mode and the client's request. A client can only narrow its
 * own permissions, never widen them — an unknown or wider request is
 * silently reduced to `configured`.
 *
 * The `edit` branch is unreachable via the configKey today (the select
 * options only offer read-only|approval, until `ai-agent-edit` is mounted) —
 * the path already exists here and the add-on only switches it on.
 */
export function clampAgentMode(configured: AgentMode, requested?: unknown): AgentMode {
  if (!isAgentMode(requested)) return configured;
  return MODE_RANK[requested] < MODE_RANK[configured] ? requested : configured;
}
