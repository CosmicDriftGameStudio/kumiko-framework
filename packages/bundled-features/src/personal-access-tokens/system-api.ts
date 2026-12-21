import { queryContract, writeContract } from "@cosmicdrift/kumiko-types/handler-contract";
import type * as z from "zod";
import type {
  patSystemCanIssuePayloadSchema,
  patSystemDeleteEndedPayloadSchema,
  patSystemFindByRawTokenPayloadSchema,
  patSystemIssuePayloadSchema,
  patSystemRekeyPayloadSchema,
  patSystemRevokePayloadSchema,
  patSystemUnrevokedIdsPayloadSchema,
} from "./system-schemas.ts";
import { type PatErrors, PatSystemHandlers, PatSystemQueries } from "./web/constants.ts";

export type PatSystemIssuePayload = z.infer<typeof patSystemIssuePayloadSchema>;
export type PatSystemIssueResult = {
  readonly tokenId: string;
  readonly rawToken: string;
  readonly expiresAt: string;
};
export type PatSystemRekeyPayload = z.infer<typeof patSystemRekeyPayloadSchema>;
export type PatSystemRekeyResult = {
  readonly rawToken: string;
  readonly expiresAt: string;
};
export type PatSystemRevokePayload = z.infer<typeof patSystemRevokePayloadSchema>;
export type PatSystemRevokeResult = { readonly revoked: boolean };
export type PatSystemUnrevokedIdsPayload = z.infer<typeof patSystemUnrevokedIdsPayloadSchema>;
export type PatSystemUnrevokedIdsResult = { readonly tokenIds: readonly string[] };
export type PatSystemDeleteEndedPayload = z.infer<typeof patSystemDeleteEndedPayloadSchema>;
export type PatSystemDeleteEndedResult = { readonly deleted: number };
export type PatSystemCanIssuePayload = z.infer<typeof patSystemCanIssuePayloadSchema>;
export type PatSystemCanIssueRefusal =
  | typeof PatErrors.kindNotAllowed
  | typeof PatErrors.mcpNotEnabled
  | typeof PatErrors.notAMember
  | typeof PatErrors.mcpTokenLimitReached;
export type PatSystemCanIssueResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: PatSystemCanIssueRefusal };
export type PatSystemFindByRawTokenPayload = z.infer<typeof patSystemFindByRawTokenPayloadSchema>;
export type PatSystemFindByRawTokenResult = {
  readonly tokenId: string;
  readonly userId: string;
} | null;

// The in-process API of the MCP tokens for another feature's server-side code (for example an
// authorization server). Every call runs as the tenant's system user, from an r.httpRoute that
// declares systemDispatch with these qualified names in allow:
// deps.dispatch.write(PatSystemApi.issue, payload, { as: "system", tenantId }).
// The handlers are dispatchOnly, so /api/write and /api/query answer 404 for them.
export const PatSystemApi = {
  issue: writeContract<PatSystemIssuePayload, PatSystemIssueResult>(PatSystemHandlers.issue),
  rekey: writeContract<PatSystemRekeyPayload, PatSystemRekeyResult>(PatSystemHandlers.rekey),
  revoke: writeContract<PatSystemRevokePayload, PatSystemRevokeResult>(PatSystemHandlers.revoke),
  deleteEnded: writeContract<PatSystemDeleteEndedPayload, PatSystemDeleteEndedResult>(
    PatSystemHandlers.deleteEnded,
  ),
  unrevokedIds: queryContract<PatSystemUnrevokedIdsPayload, PatSystemUnrevokedIdsResult>(
    PatSystemQueries.unrevokedIds,
  ),
  canIssue: queryContract<PatSystemCanIssuePayload, PatSystemCanIssueResult>(
    PatSystemQueries.canIssue,
  ),
  findByRawToken: queryContract<PatSystemFindByRawTokenPayload, PatSystemFindByRawTokenResult>(
    PatSystemQueries.findByRawToken,
  ),
} as const;
