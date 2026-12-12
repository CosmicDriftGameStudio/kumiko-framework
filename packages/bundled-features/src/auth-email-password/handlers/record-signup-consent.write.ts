// The proof event belongs to the new user's own tenant stream and carries their identity as the
// author, so tenant deletion, the user's audit log and the forget path find it; signup-confirm
// itself runs anonymously and could only file it under the system tenant. dispatchOnly keeps it
// off HTTP: the identity comes from the session signup-confirm minted, never from a payload.

import { defineWriteHandler, type EventDef, emitEvent } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import {
  SIGNUP_CONSENT_AGGREGATE_TYPE,
  SIGNUP_CONSENT_SOURCES,
  type SignupConsentEventPayload,
} from "../signup-consent.ts";

export const RECORD_SIGNUP_CONSENT_HANDLER = "auth-email-password:write:record-signup-consent";

const schema = z.object({
  source: z.enum(SIGNUP_CONSENT_SOURCES),
  labelKey: z.string().min(1),
  locale: z.string().min(1),
  notificationTypes: z.array(z.string().min(1)),
});

export function createRecordSignupConsentHandler(event: EventDef<SignupConsentEventPayload>) {
  return defineWriteHandler({
    name: "record-signup-consent",
    schema,
    agent: { expose: false },
    dispatchOnly: true,
    access: {
      openToAll: {
        reason:
          "dispatchOnly: only signup-confirm reaches it, as the user it just created; the stored userId and tenantId are that session's",
      },
    },
    handler: async (call, ctx) => {
      await emitEvent(ctx, event, {
        aggregateId: generateId(),
        aggregateType: SIGNUP_CONSENT_AGGREGATE_TYPE,
        payload: { ...call.payload, userId: call.user.id, tenantId: call.user.tenantId },
        expectedVersion: 0,
      });
      return { isSuccess: true as const, data: {} };
    },
  });
}
