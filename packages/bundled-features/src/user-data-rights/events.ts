import * as z from "zod";

// Audit trail for a deletion an admin armed on behalf of a member. The user.updated event that
// flips the status is written as the system identity, so it cannot name the actor; this event is
// appended with the admin's session (createdBy = requestedBy) on its own aggregate, like
// tenant-handover's claim event. Only pseudonymous ids and the timestamp, no personal data.
export const DELETION_REQUESTED_FOR_USER_EVENT_SHORT = "deletion-requested-for-user" as const;
export const DELETION_REQUESTED_FOR_USER_EVENT_QN =
  "user-data-rights:event:deletion-requested-for-user" as const;
export const DELETION_REQUEST_AGGREGATE_TYPE = "user-deletion-request" as const;

export const deletionRequestedForUserSchema = z.object({
  userId: z.string().min(1),
  requestedBy: z.string().min(1),
  tenantId: z.string().min(1),
  gracePeriodEnd: z.string().min(1),
});

export type DeletionRequestedForUserPayload = z.infer<typeof deletionRequestedForUserSchema>;
