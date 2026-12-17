import { queryContract, writeContract } from "@cosmicdrift/kumiko-types/handler-contract";
import { PatSystemHandlers, PatSystemQueries } from "./web/constants.ts";

export type PatSystemIssuePayload = {
  readonly userId: string;
  /** Granted scopes as `<domain>:read` or `<domain>:write`, from the app's scope catalog. */
  readonly scopes: readonly string[];
  readonly ttlSeconds: number;
  /** Shown to the member as the token's name. */
  readonly label: string;
  /** Shown next to the name, for example the connecting client's name. */
  readonly meta?: string;
};
export type PatSystemIssueResult = {
  readonly tokenId: string;
  readonly rawToken: string;
  readonly expiresAt: string;
};
export type PatSystemRekeyPayload = { readonly tokenId: string; readonly ttlSeconds: number };
export type PatSystemRekeyResult = { readonly rawToken: string; readonly expiresAt: string };
export type PatSystemRevokePayload = { readonly tokenId: string };
export type PatSystemRevokeResult = { readonly revoked: boolean };
export type PatSystemIsActivePayload = { readonly tokenId: string };
export type PatSystemIsActiveResult = { readonly active: boolean };
export type PatSystemFindByRawTokenPayload = { readonly rawToken: string };
export type PatSystemFindByRawTokenResult = { readonly tokenId: string | null };

// The in-process API of the MCP tokens for another feature's server-side code (for example an
// authorization server). Every call runs as the tenant's system user, e.g. from an r.httpRoute:
// deps.dispatch.write(PatSystemApi.issue, payload, { as: "system", tenantId }).
// The handlers are dispatchOnly, so /api/write and /api/query answer 404 for them.
export const PatSystemApi = {
  issue: writeContract<PatSystemIssuePayload, PatSystemIssueResult>(PatSystemHandlers.issue),
  rekey: writeContract<PatSystemRekeyPayload, PatSystemRekeyResult>(PatSystemHandlers.rekey),
  revoke: writeContract<PatSystemRevokePayload, PatSystemRevokeResult>(PatSystemHandlers.revoke),
  isActive: queryContract<PatSystemIsActivePayload, PatSystemIsActiveResult>(
    PatSystemQueries.isActive,
  ),
  findByRawToken: queryContract<PatSystemFindByRawTokenPayload, PatSystemFindByRawTokenResult>(
    PatSystemQueries.findByRawToken,
  ),
} as const;
