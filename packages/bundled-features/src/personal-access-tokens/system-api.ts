import { queryContract, writeContract } from "@cosmicdrift/kumiko-types/handler-contract";
import type * as z from "zod";
import type {
  patSystemFindByRawTokenPayloadSchema,
  patSystemFindByRawTokenResultSchema,
  patSystemIsActivePayloadSchema,
  patSystemIsActiveResultSchema,
  patSystemIssuePayloadSchema,
  patSystemIssueResultSchema,
  patSystemRekeyPayloadSchema,
  patSystemRekeyResultSchema,
  patSystemRevokePayloadSchema,
  patSystemRevokeResultSchema,
} from "./system-schemas.ts";
import { PatSystemHandlers, PatSystemQueries } from "./web/constants.ts";

export type PatSystemIssuePayload = z.infer<typeof patSystemIssuePayloadSchema>;
export type PatSystemIssueResult = z.infer<typeof patSystemIssueResultSchema>;
export type PatSystemRekeyPayload = z.infer<typeof patSystemRekeyPayloadSchema>;
export type PatSystemRekeyResult = z.infer<typeof patSystemRekeyResultSchema>;
export type PatSystemRevokePayload = z.infer<typeof patSystemRevokePayloadSchema>;
export type PatSystemRevokeResult = z.infer<typeof patSystemRevokeResultSchema>;
export type PatSystemIsActivePayload = z.infer<typeof patSystemIsActivePayloadSchema>;
export type PatSystemIsActiveResult = z.infer<typeof patSystemIsActiveResultSchema>;
export type PatSystemFindByRawTokenPayload = z.infer<typeof patSystemFindByRawTokenPayloadSchema>;
export type PatSystemFindByRawTokenResult = z.infer<typeof patSystemFindByRawTokenResultSchema>;

// The in-process API of the MCP tokens for another feature's server-side code (for example an
// authorization server). Every call runs as the tenant's system user, from an r.httpRoute that
// declares systemDispatch with these qualified names in allow:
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
