import {
  type AgentExposure,
  type AgentHandlerHints,
  type AgentScreenHints,
  ENTITY_CONVENTION_CROSS_TENANT_BRAND,
} from "./handlers.ts";

/** An agent tool call is refused for a convention handler with `escapeHatch` (it reaches across every
 *  tenant), so such a handler is never offered as a tool. */
export function isAgentRefusedCrossTenantHandler(def: object): boolean {
  return (
    ENTITY_CONVENTION_CROSS_TENANT_BRAND in def &&
    def[ENTITY_CONVENTION_CROSS_TENANT_BRAND] === true
  );
}

/** Fail-closed: a handler without a `description` stays invisible to the agent
 *  unless it opts in explicitly. `kind` is a parameter because write and query
 *  handler definitions are structurally indistinguishable at runtime. */
export function resolveAgentExposure(
  def: {
    readonly description?: string;
    readonly agent?: AgentHandlerHints;
    readonly dispatchOnly?: boolean;
    readonly [ENTITY_CONVENTION_CROSS_TENANT_BRAND]?: true;
  },
  kind: "query" | "write",
): AgentExposure {
  const effect = def.agent?.effect;
  return {
    // A dispatch-only handler is a sub-step of a server flow, never a tool on its own.
    expose:
      def.dispatchOnly === true || isAgentRefusedCrossTenantHandler(def)
        ? false
        : (def.agent?.expose ?? def.description !== undefined),
    risk: def.agent?.risk ?? (kind === "query" ? "low" : "mid"),
    ...(effect !== undefined && { effect }),
  };
}

/** Screens are the inverse of handlers: the manifest lists every role-visible
 *  screen regardless of `description`, so only an explicit opt-out hides one.
 *  Reusing `resolveAgentExposure`'s fail-closed default here would silently
 *  drop every screen without a description from the agent's view. */
export function isAgentVisibleScreen(screen: { readonly agent?: AgentScreenHints }): boolean {
  return screen.agent?.expose !== false;
}
