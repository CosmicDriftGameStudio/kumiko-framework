import * as z from "zod";

export const MEMBER_SIGNED_OUT_EVENT_SHORT = "member-signed-out" as const;

// Own aggregate per sign-out: the membership stream's version belongs to the membership row, an
// extra event there would make the next role change or removal fail on a version conflict.
export const MEMBER_SIGNED_OUT_AGGREGATE_TYPE = "tenant-member-sign-out" as const;

export const memberSignedOutSchema = z.object({
  userId: z.string().min(1),
  tenantId: z.string().min(1),
});

export type MemberSignedOutPayload = z.infer<typeof memberSignedOutSchema>;
