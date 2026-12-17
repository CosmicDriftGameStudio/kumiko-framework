import * as z from "zod";

// Audit trail of the system API. pat-rekeyed carries the revoked event's shape on purpose: the
// access-invalidation consumer ends the open streams of the old secret on both.
export const PAT_ISSUED_EVENT_SHORT = "pat-issued" as const;
export const PAT_ISSUED_EVENT_QN = "personal-access-tokens:event:pat-issued" as const;
export const PAT_ISSUED_AGGREGATE_TYPE = "api-token-issuance" as const;
export const patIssuedSchema = z.object({
  userId: z.string().min(1),
  tokenId: z.uuid(),
  meta: z.string().optional(),
});

export const PAT_REKEYED_EVENT_SHORT = "pat-rekeyed" as const;
export const PAT_REKEYED_EVENT_QN = "personal-access-tokens:event:pat-rekeyed" as const;
export const PAT_REKEYED_AGGREGATE_TYPE = "api-token-rekey" as const;
export const patRekeyedSchema = z.object({
  userId: z.string().min(1),
  tokenIds: z.array(z.uuid()).min(1),
});
