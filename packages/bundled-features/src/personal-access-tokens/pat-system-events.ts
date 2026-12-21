import * as z from "zod";
import { PAT_KINDS } from "./web/constants.ts";

// Audit trail of the system API. pat-rekeyed carries the revoked event's shape on purpose: the
// access-invalidation consumer ends the open streams of the old secret on both.
// Issue and rekey events of one token share its stream (aggregate id = token id).
export const PAT_TOKEN_AGGREGATE_TYPE = "api-token-log" as const;

export const PAT_ISSUED_EVENT_SHORT = "pat-issued" as const;
export const PAT_ISSUED_EVENT_QN = "personal-access-tokens:event:pat-issued" as const;
export const patIssuedSchema = z.object({
  userId: z.string().min(1),
  tokenId: z.uuid(),
  kind: z.enum(PAT_KINDS),
  /** null on events recorded before version 2. */
  scopes: z.array(z.string()).nullable(),
  expiresAt: z.iso.datetime().nullable(),
});

export const PAT_REKEYED_EVENT_SHORT = "pat-rekeyed" as const;
export const PAT_REKEYED_EVENT_QN = "personal-access-tokens:event:pat-rekeyed" as const;
export const patRekeyedSchema = z.object({
  userId: z.string().min(1),
  tokenIds: z.array(z.uuid()).min(1),
});
