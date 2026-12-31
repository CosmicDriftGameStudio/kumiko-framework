import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  createOauthServerFeature,
  createPatMcpTokenPort,
  type OauthServerOptions,
} from "@cosmicdrift/kumiko-oauth-server";

export const orderEntity = createEntity({
  name: "order",
  table: "read_mcp_sign_in_orders",
  description: "A customer order with a title and the phone number to call back.",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
    // Personal data: the MCP server never sends this field to a client.
    customerPhone: createTextField({ personal: { of: "id" }, find: "none" }),
  },
});

export const ordersFeature = defineFeature("orders", (r) => {
  const access = { roles: ["Admin", "User"] } as const;
  r.crud(orderEntity, {
    write: { access },
    read: { access },
    verbs: { update: false, delete: false },
  });
});

// #region sign-in
const READ_ORDERS = "orders:read";

type McpSignInOptions = Pick<OauthServerOptions, "issuer" | "clientResolver">;

// config, user, tenant and auth-email-password are missing on purpose: run{Dev,Prod}App adds them
// when the app sets `auth`.
export function mcpSignInFeatures({ issuer, clientResolver }: McpSignInOptions) {
  return [
    createAuthFoundationFeature(),
    createPersonalAccessTokensFeature({
      scopes: { orders: { label: "Orders", read: ["orders:query:order:*"] } },
      kinds: ["mcp"],
    }),
    createAgentToolsFeature(),
    createAuditFeature(),
    // `oauth` is how a client that got a 401 from /api/mcp finds the sign-in.
    createMcpServerFeature({
      oauth: { authorizationServers: [issuer], scopesSupported: [READ_ORDERS] },
    }),
    ordersFeature,
    createOauthServerFeature({
      issuer,
      scopes: [READ_ORDERS],
      mcpTokens: createPatMcpTokenPort(),
      ...(clientResolver && { clientResolver }),
    }),
  ];
}
// #endregion sign-in
