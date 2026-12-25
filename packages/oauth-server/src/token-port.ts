import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext, Registry } from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { ConnectionRefusal } from "./constants.ts";

export type McpTokenGrant = {
  readonly userId: string;
  readonly tenantId: string;
  readonly scopes: readonly string[];
  readonly ttlSeconds: number;
  readonly label: string;
};

// Identifies one connection's token. Every field comes from a stored grant record, never from a request.
export type McpTokenRef = {
  readonly tenantId: string;
  readonly userId: string;
  readonly tokenId: string;
};

export type UnrevokedQuery = {
  readonly tenantId: string;
  readonly userId: string;
  readonly tokenIds: readonly string[];
};

export type IssuedMcpToken = {
  readonly tokenId: string;
  readonly rawToken: string;
  readonly expiresAt: Temporal.Instant;
};

export type RekeyedMcpToken = {
  readonly rawToken: string;
  readonly expiresAt: Temporal.Instant;
};

export type EndedTokens = {
  readonly tenantId: string;
  readonly userId: string;
  readonly tokenIds: readonly string[];
};

// The cleanup job has no handler context, only a dispatcher.
export type PortDispatch = Pick<HandlerContext["dispatch"], "writeAs">;

export type MemberRef = { readonly tenantId: string; readonly userId: string };

export type FoundMcpToken = { readonly tokenId: string; readonly userId: string };

// One OAuth connection is one personal access token of kind `mcp`. `createPatMcpTokenPort` backs
// this with the system API of the personal-access-tokens feature; tests use the in-memory port.
// Every call runs inside the calling handler's transaction.
export type McpTokenPort = {
  // Asked before consent, so a member is not sent back to the client with a code that cannot be
  // redeemed. Null when a token could be issued now; `issue` checks again.
  readonly canIssue: (ctx: HandlerContext, member: MemberRef) => Promise<ConnectionRefusal | null>;
  // Null when the token feature refuses (user not in the tenant, MCP off, token cap, unknown scope).
  readonly issue: (ctx: HandlerContext, grant: McpTokenGrant) => Promise<IssuedMcpToken | null>;
  // Gives the same row a new secret and expiry; the previous raw token stops working at once.
  // Keeps one row per connection, so the per-user token cap does not grow with each refresh.
  // Null when the token is revoked, unknown, of another user or the member left the tenant.
  // Any other refusal or failure throws, so the refresh is rolled back and can be retried.
  readonly rekey: (
    ctx: HandlerContext,
    ref: McpTokenRef,
    ttlSeconds: number,
  ) => Promise<RekeyedMcpToken | null>;
  // Idempotent: an unknown or already revoked id is not an error.
  readonly revoke: (ctx: HandlerContext, ref: McpTokenRef) => Promise<void>;
  // Revokes every live token of the user in all tenants, on the caller's transaction. For password
  // and MFA changes, which run without a handler context.
  readonly revokeAllForUser: (
    registry: Registry,
    runner: DbRunner,
    userId: string,
  ) => Promise<number>;
  // The subset of `tokenIds` that still exists as a not revoked token of this user, whether or not
  // its access token has expired: the "connected apps" list asks it for connections, which with a refresh
  // token outlive their daily access token.
  readonly unrevokedIds: (
    ctx: HandlerContext,
    query: UnrevokedQuery,
  ) => Promise<ReadonlySet<string>>;
  // Resolves a raw `kmcp_` string within one tenant. Fallback of RFC 7009 revocation for an access
  // token that no stored grant record knows.
  readonly findByRawToken: (
    ctx: HandlerContext,
    tenantId: string,
    rawToken: string,
  ) => Promise<FoundMcpToken | null>;
  // Deletes those of the ids that are MCP tokens of this user and revoked or expired, so no token
  // of the connection outlives its refresh records. Never touches other tokens.
  readonly deleteEnded: (dispatch: PortDispatch, ended: EndedTokens) => Promise<number>;
};
