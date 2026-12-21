import {
  DELIVERY_SKIP_REASONS,
  type DeliverySkipReason,
} from "@cosmicdrift/kumiko-framework/engine";
import { DeliveryStatus, isProviderFeedbackFailure } from "../delivery/index.ts";

// What a skipped mail attempt means for the person.
// - final: the mail will not come and the person has nothing to catch up (own choice or no way to reach them)
// - still-missing: nothing was decided about the person, the mail only did not go out yet
// - expired: the mail came too late to be sent
// - withdrawn: a stop dropped it
export type SkipMeaning = "final" | "still-missing" | "expired" | "withdrawn";

// Record over the whole vocabulary: a new skip reason in the delivery fails the type check here.
const SKIP_MEANING: Record<DeliverySkipReason, SkipMeaning> = {
  channel_disabled: "still-missing",
  rate_limited: "still-missing",
  held: "still-missing",
  quiet_hours: "still-missing",
  expired: "expired",
  withdrawn: "withdrawn",
  preference_disabled: "final",
  unsubscribed: "final",
  no_address: "final",
  address_blocked: "final",
  blocked_address_daily_limit: "final",
  not_a_member: "final",
  recipient_deleted: "final",
  already_read: "final",
  channel_not_allowed: "final",
  duplicate_idempotency_key: "final",
  collected: "final",
  collected_into: "final",
};

function isSkipReason(error: string): error is DeliverySkipReason {
  return DELIVERY_SKIP_REASONS.some((reason) => reason === error);
}

// A code the vocabulary does not know (a row older than the vocabulary) counts as final, as before.
export function skipMeaningOf(error: string | null): SkipMeaning {
  return error !== null && isSkipReason(error) ? SKIP_MEANING[error] : "final";
}

// Only the provider's own feedback means the mail came back. Any other failure (provider down,
// timeout) says nothing about the person: the mail is still owed: the broadcast is stopped instead of done, and a resume hands it over again.
export function isReturnedMail(status: string, error: string | null): boolean {
  return status === DeliveryStatus.failed && isProviderFeedbackFailure(error);
}

// The skips notify() reports on the spot that the same person can be handed over again after:
// the limit and the stopped channel hold for the whole tenant, not for this person.
export function isTenantWideHold(error: string | null): boolean {
  return error === "rate_limited" || error === "channel_disabled";
}
