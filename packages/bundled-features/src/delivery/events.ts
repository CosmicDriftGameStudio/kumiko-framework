// Event-payload schema for the deliveryAttempt aggregate. Shared between
// delivery-feature.ts (registers it via r.defineEvent) and
// delivery-service.ts (validates payloads before the low-level append()
// — out-of-dispatcher writes otherwise skip schema enforcement).

import {
  DELIVERY_FAILURE_CODES,
  DELIVERY_SKIP_REASONS,
  HTTP_ERROR_CODE_PATTERN,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { DeliveryStatus } from "./constants.ts";

// Since 0.429 the schema only grew: optional fields (addressHash, collectedIntoAttemptId,
// onBehalfOfUserId, onBehalfAbsenceIds, targetScreenId, targetEntityId) and new `error` codes.
// Stored events fit. A further schema change needs its own decision: move `to` and add the old
// `to` to `from` (guarded by a test).
export const DELIVERY_ATTEMPT_COMPATIBLE_FINGERPRINTS = {
  from: [
    // 0.429.0 and earlier
    "a2667d7f6b2a22742bb089c2ae4edf37d38d70330dfef84e6fdb8e3b42687e54",
    // 0.430.0-next builds apps recorded in between
    "a110898fd11993f64fb633c6e08da5b3cc0a9fc0353dddd6909c7ed9137fa09d",
    "6a155f96b2f67159ff267b04626370097ddf2e97a30082a00c5b5c1792f5a713",
    "8e4ab4b771e06860d503e94b40e40d95f8921778c492814a6bdacf3d4ed81bde",
    "1cefd2c2b40dbe5b33b25024e5ca495111509c39959d33eb3ee03ecd2e5a67d9",
  ],
  to: "19242557d37e1587e52dff4141b57584b07d7c2bdfae8c3bf782cb3045d4be9a",
} as const;

export const deliveryAttemptSchema = z.object({
  notificationType: z.string(),
  channel: z.string(),
  recipientId: z.string().nullable(),
  recipientAddress: z.string().nullable(),
  status: z.enum([
    DeliveryStatus.queued,
    DeliveryStatus.sent,
    DeliveryStatus.failed,
    DeliveryStatus.skipped,
  ]),
  // Closed code set; z.custom would not serialize to JSON-Schema. Events written
  // before the code vocabulary may hold free text, they are not re-validated on replay.
  error: z
    .union([
      z.enum([...DELIVERY_FAILURE_CODES, ...DELIVERY_SKIP_REASONS]),
      z.string().regex(HTTP_ERROR_CODE_PATTERN),
    ])
    .nullable(),
  priority: z.enum(["critical", "normal", "low"]),
  // Provider accepted the request but does not confirm delivery (e.g. Teams 202).
  confirmed: z.literal(false).optional(),
  // The notify() idempotencyKey, so callers can find their attempts again; set on the first event of an attempt only.
  idempotencyKey: z.string().optional(),
  // Blind-index hash of the full address; stays when the person is forgotten, so the address search still finds the attempt.
  addressHash: z.string().optional(),
  // On the skipped event of a notification that went out inside a collected mail: that mail's attempt.
  collectedIntoAttemptId: z.string().uuid().optional(),
  // The absent person this copy went out for; set on the first event of an attempt only.
  onBehalfOfUserId: z.string().optional(),
  onBehalfAbsenceIds: z.string().optional(),
  // The page the notification is about (screen and record only, never text or filter); first event only.
  targetScreenId: z.string().optional(),
  targetEntityId: z.string().optional(),
});

export type DeliveryAttemptPayload = z.infer<typeof deliveryAttemptSchema>;

// No payload: the event only marks the attempt row's address as erased.
export const deliveryAttemptAddressErasedSchema = z.object({});

// What a mail provider reported about one attempt after it was accepted.
export const FEEDBACK_OUTCOMES = ["delivered", "undeliverable", "mailbox_full", "spam"] as const;
export type FeedbackOutcome = (typeof FEEDBACK_OUTCOMES)[number];

export const deliveryAttemptFeedbackSchema = z.object({
  outcome: z.enum(FEEDBACK_OUTCOMES),
  blocksAddress: z.boolean(),
  providerEventId: z.string().min(1).max(200),
});

// The address itself is never stored; who searched and when is in the event metadata.
export const addressLookedUpSchema = z.object({
  addressHash: z.string().min(1),
  reason: z.string().min(3).max(200),
});
