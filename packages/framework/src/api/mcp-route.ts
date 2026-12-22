import type { Meter } from "@cosmicdrift/kumiko-types/observability";
import type { Context, Hono } from "hono";
import type { ConfigResolver } from "../engine/index.ts";
import type { EffectiveFeaturesResolver } from "../engine/tier-resolver-extension.ts";
import type { AppContext, Registry, SessionUser } from "../engine/types/index.ts";
import type { Dispatcher } from "../pipeline/dispatcher.ts";
import { Routes } from "./api-constants.ts";
import { getUser } from "./auth-middleware.ts";
import type { McpOAuthDiscovery } from "./mcp-oauth-discovery.ts";
import { patError } from "./mcp-route-errors.ts";
import { requestContext } from "./request-context.ts";
import type { ServerWiring } from "./server-wiring.ts";

export const MCP_FEATURE_NAME = "mcp-server";

export type McpRouteDeps = {
  readonly registry: Registry;
  readonly dispatcher: Dispatcher;
  readonly meter: Meter;
  readonly db: AppContext["db"];
  /** Absent when the app runs without Redis; the MCP handler needs it for audit throttling and refuses to boot without. */
  readonly redis: AppContext["redis"];
  readonly effectiveFeatures: EffectiveFeaturesResolver | undefined;
  /** The app's config resolver, so app overrides (env bridge, `appOverrides`) apply to the MCP budget and day boundary. */
  readonly configResolver: ConfigResolver | undefined;
  /** Runs `fn` with `signal` as the request's cancellation signal, so queries stop at the next
   *  query boundary when the call deadline passes. Write dispatch strips the signal by design. */
  readonly runWithSignal: <T>(signal: AbortSignal, fn: () => T) => T;
};

export type McpRouteHandler = (c: Context, user: SessionUser) => Promise<Response>;

/** Runs once at server build, so a broken MCP setup (tool name collision) fails boot, not the first call. */
export type McpRouteHandlerFactory = (deps: McpRouteDeps) => McpRouteHandler;

/**
 * `mcpHandler` — the mcp-server feature declares and fulfils it (self-extension, like
 * `principalStatus`); the server reads it from its own registry at mount, so several apps in one
 * process each get their own handler.
 */
export const EXT_MCP_HANDLER = "mcpHandler" as const;

export type McpHandlerPlugin = {
  readonly createHandler: McpRouteHandlerFactory;
  readonly oauth?: McpOAuthDiscovery;
};

// Extension-usage `options` is engine-payload (unknown), so validate structurally.
export function isMcpHandlerPlugin(v: unknown): v is McpHandlerPlugin {
  return (
    typeof v === "object" &&
    v !== null &&
    "createHandler" in v &&
    typeof v.createHandler === "function"
  );
}

declare module "@cosmicdrift/kumiko-framework/engine" {
  interface KumikoExtensionOptionsMap {
    [EXT_MCP_HANDLER]: McpHandlerPlugin;
  }
}

export function isMcpRouteMounted(registry: Registry): boolean {
  return registry.features.has(MCP_FEATURE_NAME);
}

export function mountMcpRoute(
  app: Hono,
  wiring: Pick<ServerWiring, "options" | "dispatcher" | "observability" | "context">,
): void {
  const { options, dispatcher, observability, context } = wiring;
  if (!isMcpRouteMounted(options.registry)) return;
  const usages = options.registry.getExtensionUsages(EXT_MCP_HANDLER);
  const [usage] = usages;
  if (usages.length !== 1 || usage === undefined || !isMcpHandlerPlugin(usage.options)) {
    throw new Error(
      `feature "${MCP_FEATURE_NAME}" needs exactly one "${EXT_MCP_HANDLER}" provider (got ${usages.length}); mount it with createMcpServerFeature()`,
    );
  }
  const factory = usage.options.createHandler;
  const deps: McpRouteDeps = {
    registry: options.registry,
    dispatcher,
    meter: observability.meter,
    db: context.db,
    redis: context.redis,
    effectiveFeatures: options.dispatcherOptions?.effectiveFeatures,
    configResolver: context.configResolver,
    runWithSignal: (signal, fn) => {
      const current = requestContext.get();
      return current === undefined ? fn() : requestContext.run({ ...current, signal }, fn);
    },
  };
  const handler = factory(deps);
  const path = `/api${Routes.mcp}`;
  // Streamable-HTTP clients probe GET for an SSE stream; this server has none.
  app.get(path, (c) => {
    c.header("Allow", "POST");
    return patError(c, 405, "method_not_allowed", "MCP is POST only (no SSE stream)");
  });
  app.post(path, async (c) => {
    const user = getUser(c);
    // Cookie and JWT sessions never reach MCP: a bearer personal access token is the only credential.
    if (!user?.pat) {
      return patError(c, 403, "access_denied", "MCP requires a personal access token");
    }
    return handler(c, user);
  });
}
