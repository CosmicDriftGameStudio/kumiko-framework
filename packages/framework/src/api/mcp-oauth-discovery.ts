import type { Hono } from "hono";
import { Routes } from "./api-constants.ts";
import { EXT_MCP_HANDLER, isMcpHandlerPlugin, MCP_FEATURE_NAME } from "./mcp-route.ts";
import { publicOriginOf } from "./origin-middleware.ts";
import type { ServerWiring } from "./server-wiring.ts";

/** Lets MCP clients with an OAuth sign-in find the authorization server (RFC 9728, MCP Authorization spec). */
export type McpOAuthDiscovery = {
  /** Issuer URLs of the authorization servers that sign in users of this app. */
  readonly authorizationServers: readonly string[];
  readonly scopesSupported?: readonly string[];
  readonly resourceDocumentation?: string;
};

const METADATA_WELL_KNOWN = "/.well-known/oauth-protected-resource";
const METADATA_CACHE_CONTROL = "public, max-age=300";
const MCP_PATH = `/api${Routes.mcp}`;

function isHeaderSafe(value: string): boolean {
  return !/["\\\s]/.test(value);
}

function discoveryOf(wiring: Pick<ServerWiring, "options">): McpOAuthDiscovery | undefined {
  const { registry } = wiring.options;
  if (!registry.features.has(MCP_FEATURE_NAME)) return undefined;
  const [usage] = registry.getExtensionUsages(EXT_MCP_HANDLER);
  // mountMcpRoute rejects a missing or duplicate provider; only read what is there.
  return isMcpHandlerPlugin(usage?.options) ? usage.options.oauth : undefined;
}

export function mountMcpOAuthDiscovery(app: Hono, wiring: Pick<ServerWiring, "options">): void {
  const oauth = discoveryOf(wiring);
  if (oauth === undefined) return;
  const origin = wiring.options.auth?.publicOrigin
    ? publicOriginOf(wiring.options.auth.publicOrigin)
    : undefined;
  if (origin === undefined) {
    throw new Error(
      `feature "${MCP_FEATURE_NAME}" has \`oauth\` set, which needs the app's public URL: set \`auth.publicOrigin\` (e.g. https://app.example.com)`,
    );
  }
  if (oauth.authorizationServers.length === 0) {
    throw new Error(
      `feature "${MCP_FEATURE_NAME}" \`oauth.authorizationServers\` must not be empty`,
    );
  }
  const scopes = oauth.scopesSupported ?? [];
  if (!scopes.every(isHeaderSafe)) {
    throw new Error(
      `feature "${MCP_FEATURE_NAME}" \`oauth.scopesSupported\` entries must not contain quotes, backslashes or whitespace`,
    );
  }

  const metadata = {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: oauth.authorizationServers,
    ...(scopes.length > 0 && { scopes_supported: scopes }),
    bearer_methods_supported: ["header"],
    ...(oauth.resourceDocumentation !== undefined && {
      resource_documentation: oauth.resourceDocumentation,
    }),
  };
  const challenge = [
    `Bearer resource_metadata="${origin}${METADATA_WELL_KNOWN}"`,
    ...(scopes.length > 0 ? [`scope="${scopes.join(" ")}"`] : []),
  ].join(", ");

  for (const path of [METADATA_WELL_KNOWN, `${METADATA_WELL_KNOWN}${MCP_PATH}`]) {
    app.get(path, (c) => {
      c.header("cache-control", METADATA_CACHE_CONTROL);
      return c.json(metadata);
    });
  }

  // Registered ahead of the auth chain: the 401 for a missing, invalid or expired token is
  // produced there, before the MCP route runs.
  app.use(MCP_PATH, async (c, next) => {
    await next();
    if (c.res.status === 401) c.header("WWW-Authenticate", challenge);
  });
}
