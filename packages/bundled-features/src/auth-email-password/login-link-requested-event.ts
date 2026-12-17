import { LOGIN_LINK_SOURCE_PATTERN } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";

export const LOGIN_LINK_REQUESTED_EVENT_SHORT = "login-link-requested" as const;
export const LOGIN_LINK_REQUESTED_EVENT_QN =
  "auth-email-password:event:login-link-requested" as const;

// Own stream per request: the user's entity stream belongs to the user row, an extra event there
// would break its next version-checked write.
export const LOGIN_LINK_REQUESTED_AGGREGATE_TYPE = "login-link-request" as const;

export const loginLinkRequestedSchema = z.object({
  userId: z.uuid(),
  source: z.string().regex(LOGIN_LINK_SOURCE_PATTERN).optional(),
});

export type LoginLinkRequestedPayload = z.infer<typeof loginLinkRequestedSchema>;
